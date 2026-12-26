import { getEmployersForUser } from '../services/userPreferences.service';
import { getSendSummary, SendSummaryError } from '../services/sendSummary.service';
import { employerLoanLedger, LoanRecoveryError } from '../services/employerLoanLedger.service';
import { maybeAutoCategorizePersonalById } from '../services/personalRequisitionClassifier.service';
import { Response } from 'express';
import { waitUntil } from '../lib/background';
import { AuthRequest } from '../middleware/auth';
import { supabase } from '../lib/supabase';
import { getOutstandingRequisitions } from '../services/accountability.service';
import { memoryService } from '../services/ai/memory.service';
import { cashbookService } from '../services/cashbook.service';
import { ledgerService } from '../services/ledger.service';
import { emailService } from '../services/email.service';
import { pushService } from '../services/push.service';
import { QuickBooksService } from '../services/quickbooks.service';
import { ocrService } from '../services/ai/ocr.service';
import { LencoService } from '../services/lenco.service';
import { handleCollectionSuccessful } from './lenco.webhook.controller';
import { ensureWalletTransferConfirmed } from './disbursement.controller';
import { RequisitionMessageService } from '../services/requisition_message.service';
import { aiService } from '../services/ai/ai.service';
import { resolveStaffFromFreeText } from '../lib/staffUserMatching';
import { decisionRouter } from '../services/ai/decision.router';
import { AuditService } from '../services/audit.service';
import {
    scanInvoice,
    loadScannedInvoice,
    pickInvoiceLines,
    invoiceColumns,
    signedInvoiceUrl,
    ScannedInvoice,
    InvoiceError,
} from '../services/requisitionInvoice.service';

/**
 * POST /requisitions/mark-all-read: clears the "new" flag on everything in the person's inbox in one go.
 * Same rule as opening each one: your own requests, and (for finance and admin roles) any request in your organization.
 * Only requests that are actually flagged are touched, and the answer says how many.
 */
export const markAllRequisitionsRead = async (req: any, res: any): Promise<any> => {
    try {
        const user_id = (req as any).user.id;
        const organization_id = (req as any).user.organization_id;
        const userRole = (req as any).user.role;
        if (!organization_id) return res.status(400).json({ error: 'Organization context missing.' });
        const isPrivileged = ['ADMIN', 'ACCOUNTANT', 'MANAGER', 'CASHIER'].includes(userRole);

        let q = supabase
            .from('requisitions')
            .update({ has_unread_updates: false }, { count: 'exact' })
            .eq('organization_id', organization_id)
            .eq('has_unread_updates', true);
        if (!isPrivileged) q = q.eq('requestor_id', user_id);
        const { error, count } = await q;
        if (error) throw error;

        res.json({ message: 'All marked as read', updated: count ?? 0 });
    } catch (error: any) {
        console.error('Error marking all requisitions as read:', error);
        res.status(500).json({ error: 'Failed to mark all as read', details: error.message });
    }
};

export const markRequisitionRead = async (req: any, res: any): Promise<any> => {
    try {
        const { id } = req.params;
        const user_id = (req as any).user.id;

        // Ensure the requisition belongs to the requestor
        const { data: requisition, error: reqError } = await supabase
            .from('requisitions')
            .select('requestor_id')
            .eq('id', id)
            .single();

        if (reqError || !requisition) {
            return res.status(404).json({ error: 'Requisition not found' });
        }

        const userRole = (req as any).user.role;
        const isPrivileged = ['ADMIN', 'ACCOUNTANT', 'MANAGER', 'CASHIER'].includes(userRole);

        if (requisition.requestor_id !== user_id && !isPrivileged) {
            return res.status(403).json({ error: 'Unauthorized to mark this requisition as read' });
        }

        const { error: updateError } = await supabase
            .from('requisitions')
            .update({ has_unread_updates: false })
            .eq('id', id);

        if (updateError) throw updateError;

        res.json({ message: 'Requisition marked as read' });
    } catch (error: any) {
        console.error('Error marking requisition as read:', error);
        res.status(500).json({ error: 'Failed to mark requisition as read', details: error.message });
    }
};

/** The current user's unreconciled requisitions — drives the safeguard notice. */
export const getMyAccountability = async (req: any, res: any): Promise<any> => {
    try {
        const { id, organization_id } = req.user;
        if (!organization_id) return res.json({ outstanding: [] });
        res.json({ outstanding: await getOutstandingRequisitions(id, organization_id) });
    } catch (error: any) {
        console.error('[Accountability] Status lookup failed:', error);
        res.status(500).json({ error: 'Failed to load accountability status' });
    }
};

export const createRequisition = async (req: any, res: any): Promise<any> => {
    try {
        const {
            description,
            estimated_total,
            items,
            department,
            type = 'EXPENSE',
            staff_name,
            employee_id,
            loan_amount,
            repayment_period,
            interest_rate,
            monthly_deduction,
            payment_method,
            recipient_account,
            recipient_bank_code,
            recipient_name,
            wallet_id,
            walletId,
            target_organization_id,
            invoice_path,
            invoice_lines_keep,
        } = req.body;
        const requestor_id = (req as any).user.id;
        let organization_id = (req as any).user.organization_id;

        if (!organization_id) {
            return res.status(400).json({ error: 'Organization context missing. Please contact support.' });
        }

        // A personal account asking its EMPLOYER for a salary advance / staff loan: the request is filed in the employer's
        // organization (so their admins see and approve it there), and once approved it is paid straight into the person's own
        // MoneyWise personal account. Everything about where it goes is decided here, from the database — never from the form.
        let personalPayout: { orgId: string; name: string; employeeId: string | null } | null = null;
        if (target_organization_id && target_organization_id !== organization_id) {
            if (type !== 'LOAN' && type !== 'ADVANCE') {
                return res.status(400).json({ error: 'Only a salary advance or staff loan can be requested from an employer.' });
            }
            const { data: own } = await supabase.from('organizations').select('is_personal, lenco_subaccount_id').eq('id', organization_id).single();
            if (own?.is_personal !== true) {
                return res.status(403).json({ error: 'Switch to your personal account to request from your employer.' });
            }
            if (!own.lenco_subaccount_id) {
                return res.status(400).json({ error: 'Your personal account needs an active MoneyWise wallet to receive the money. Finish setting it up first.' });
            }
            // Only an organization the person actually works for (on its payroll, or a non-admin member) can be asked.
            const employer = (await getEmployersForUser(requestor_id)).find((e) => e.id === target_organization_id);
            if (!employer) {
                return res.status(403).json({ error: 'You can only request a salary advance or loan from an organization you work for.' });
            }
            const { data: me } = await supabase.from('users').select('name').eq('id', requestor_id).maybeSingle();
            personalPayout = { orgId: organization_id, name: (me as any)?.name || 'Employee', employeeId: employer.employee_id };
            organization_id = target_organization_id;
        }

        // Accountability Safeguard is enforced at disbursal (disbursement.controller),
        // not here: a requestor with an outstanding cycle may still raise drafts.

        const { data: orgData } = await supabase
            .from('organizations')
            .select('is_personal')
            .eq('id', organization_id)
            .single();

        // Personal accounts auto-approve their own requisitions since there is
        // no one else to approve them. (They are created AUTHORISED: there is no 'APPROVED'
        // requisition status, and inserting one is rejected by requisitions_status_check.) This used to be inferred from the org's
        // display name, which any business could accidentally (or deliberately)
        // match — is_personal is a real column, set only by ensurePersonalWorkspace.
        const isPersonalOrg = orgData?.is_personal === true;

        // If an invoice was scanned, load the verified data from storage
        let scannedInvoice: ScannedInvoice | null = null;
        let invoiceLineItems: any[] | null = null;
        if (invoice_path) {
            if (type !== 'EXPENSE') {
                return res.status(400).json({ error: 'An invoice can only be imported into an expense request.' });
            }
            try {
                scannedInvoice = await loadScannedInvoice(organization_id, requestor_id, invoice_path);
                const picked = pickInvoiceLines(scannedInvoice, invoice_lines_keep);
                invoiceLineItems = picked.map((line) => ({
                    description: line.description,
                    quantity: line.quantity,
                    unit_price: line.unit_price,
                    estimated_amount: line.amount,
                    price_locked: true,
                }));
            } catch (invErr: any) {
                return res.status(invErr.httpStatus || 400).json({ error: invErr.message || 'Failed to attach invoice' });
            }
        }

        const calculatedTotal = invoiceLineItems
            ? Math.round(invoiceLineItems.reduce((s: number, it: any) => s + (Number(it.estimated_amount) || 0), 0) * 100) / 100
            : estimated_total;

        // 1. Insert Requisition
        const insertData: any = {
            requestor_id,
            organization_id,
            description: description || (scannedInvoice ? `Invoice ${scannedInvoice.invoice_number || ''}${scannedInvoice.supplier ? ` — ${scannedInvoice.supplier}` : ''}`.trim() : ''),
            estimated_total: calculatedTotal,
            status: isPersonalOrg ? 'AUTHORISED' : 'DRAFT',
            interest_rate,
            monthly_deduction,
            type: type || 'EXPENSE',
            department: department || null, // Ensure empty strings are handled as null
            wallet_id: personalPayout ? null : (wallet_id || walletId || null)
        };

        if (scannedInvoice) {
            Object.assign(insertData, invoiceColumns(scannedInvoice));
        }

        // LOAN/ADVANCE requests are filed by an accountant on the employee's
        // behalf — the requestor is the filer, not the employee, so staff_name/
        // employee_id/loan_amount are the only signal of who it's actually for.
        // These were being accepted from the form and silently dropped before
        // insert, which meant payroll's recovery ledger could never find them.
        if (type === 'LOAN' || type === 'ADVANCE') {
            insertData.staff_name = staff_name || personalPayout?.name || null;
            insertData.employee_id = employee_id || personalPayout?.employeeId || null;
            insertData.loan_amount = loan_amount ?? null;
            if (type === 'LOAN') insertData.repayment_period = Number(repayment_period) || null;

            try {
                insertData.payroll_staff_id = await resolveStaffFromFreeText(organization_id, {
                    employeeId: employee_id || personalPayout?.employeeId || undefined,
                    staffName: staff_name || personalPayout?.name || undefined,
                });
            } catch (matchErr) {
                console.error('[createRequisition] payroll_staff auto-match failed:', matchErr);
            }
        }

        // Feature detection: Check if payment columns exist in the database schema
        // This prevents 500 errors if the migration hasn't been applied yet.
        const { error: schemaError } = await supabase
            .from('requisitions')
            .select('payment_method')
            .limit(1);

        if (!schemaError) {
            // Columns exist, add them to the insert
            if (personalPayout) {
                // Paid into the requester's own personal account (a Lenco on-us transfer once approved).
                insertData.payment_method = 'MONEYWISE_PAY';
                insertData.recipient_account = personalPayout.orgId;
                insertData.recipient_bank_code = 'MONEYWISE';
                insertData.recipient_name = personalPayout.name;
            } else {
                insertData.payment_method = payment_method;
                insertData.recipient_account = recipient_account;
                insertData.recipient_bank_code = recipient_bank_code;
                insertData.recipient_name = recipient_name;
            }
        } else if (schemaError.code !== 'PGRST204') {
            // Log other errors, but PGRST204 is 'Column not found' which we handle
            console.error('[Schema Check] Unexpected error:', schemaError);
        }

        const { data: requisition, error: reqError } = await supabase
            .from('requisitions')
            .insert(insertData)
            .select()
            .single();

        if (reqError) {
            console.error('[Create Requisition] Supabase Error:', JSON.stringify(reqError, null, 2));
            console.error('[Create Requisition] Payload Attempted:', JSON.stringify(insertData, null, 2));
            return res.status(500).json({ 
                error: 'Failed to create requisition header', 
                details: reqError.message,
                hint: reqError.hint,
                code: reqError.code
            });
        }

        // 2. Insert Line Items
        let lineItemsToInsert = invoiceLineItems || items || [];
        
        if (type === 'LOAN' || type === 'ADVANCE') {
            const principalDesc = type === 'LOAN' ? 'Staff Loan Principal' : 'Salary Advance Principal';
            const hasPrincipal = lineItemsToInsert.some((item: any) => item.description.includes('Principal') || item.description.includes(type));
            
            if (!hasPrincipal) {
                lineItemsToInsert = [
                    {
                        description: principalDesc,
                        quantity: 1,
                        unit_price: estimated_total,
                        estimated_amount: estimated_total
                    },
                    ...lineItemsToInsert
                ];
            }
        } else if (lineItemsToInsert.length === 0) {
            lineItemsToInsert = [{
                description: description || 'General Expense',
                quantity: 1,
                unit_price: estimated_total,
                estimated_amount: estimated_total
            }];
        }

        // Parallel Lenco Verification for Payroll Line Items
        if (type === 'PAYROLL' && lineItemsToInsert.length > 0) {
            const { data: orgData } = await supabase
                .from('organizations')
                .select('lenco_secret_key, payment_test_mode')
                .eq('id', organization_id)
                .single();

            const secretKey = orgData?.lenco_secret_key || undefined;
            const testMode = orgData?.payment_test_mode || false;

            const resolutionPromises = lineItemsToInsert.map(async (item: any) => {
                if (item.payment_method === 'MOBILE_MONEY' || item.payment_method === 'BANK') {
                    if (testMode) {
                        item.verified_name = `Test Verified: ${item.employee_name || 'Employee'}`;
                        item.is_valid = true;
                        item.error_message = null;
                    } else if (!secretKey) {
                        item.verified_name = null;
                        item.is_valid = false;
                        item.error_message = 'Lenco API key not configured for organization';
                    } else {
                        try {
                            if (item.payment_method === 'MOBILE_MONEY') {
                                const normPhone = LencoService.normalizePhoneNumber(item.recipient_account || '');
                                const operator = LencoService.resolveMobileOperator(normPhone);
                                if (!operator) {
                                    item.verified_name = null;
                                    item.is_valid = false;
                                    item.error_message = 'Invalid mobile money number or operator';
                                } else {
                                    item.recipient_account = normPhone;
                                    const resolution = await LencoService.resolveMobileMoney(normPhone, operator.toUpperCase(), secretKey);
                                    item.verified_name = resolution.accountName;
                                    item.is_valid = true;
                                    item.error_message = null;
                                }
                            } else {
                                const bankId = await LencoService.findBankId(item.recipient_bank_code || '', secretKey);
                                const resolution = await LencoService.resolveBankAccount(item.recipient_account || '', bankId, secretKey);
                                item.verified_name = resolution.accountName;
                                item.is_valid = true;
                                item.error_message = null;
                            }
                        } catch (err: any) {
                            item.verified_name = null;
                            item.is_valid = false;
                            item.error_message = err.message || 'Verification failed';
                        }
                    }
                } else {
                    item.verified_name = null;
                    item.is_valid = false;
                    item.error_message = 'Unsupported payment method';
                }
            });

            await Promise.all(resolutionPromises);
        }

        const lineItemsData = lineItemsToInsert.map((item: any) => ({
            requisition_id: requisition.id,
            description: item.description || (item.employee_name ? `Payroll for ${item.employee_name}` : description) || 'General Expense',
            quantity: item.quantity !== undefined ? item.quantity : 1,
            unit_price: item.unit_price !== undefined ? item.unit_price : item.estimated_amount,
            estimated_amount: item.estimated_amount,
            account_id: item.account_id || null,
            employee_id: item.employee_id || null,
            employee_name: item.employee_name || null,
            payment_method: item.payment_method || null,
            recipient_account: item.recipient_account || null,
            recipient_bank_code: item.recipient_bank_code || null,
            verified_name: item.verified_name || null,
            is_valid: item.is_valid !== undefined ? item.is_valid : true,
            error_message: item.error_message || null,
            price_locked: item.price_locked === true
        }));

        const { error: itemsError } = await supabase
            .from('line_items')
            .insert(lineItemsData);

        if (itemsError) {
            console.error('Error creating line items:', itemsError);
            // Compensating Transaction: Delete the header if items fail
            await supabase.from('requisitions').delete().eq('id', requisition.id);
            return res.status(500).json({ error: 'Failed to create line items', details: itemsError.message });
        }

        // An AUTHORISED requisition always carries its reference number (the approval path assigns it).
        if (isPersonalOrg && !requisition.reference_number) {
            const { data: newRef } = await supabase.rpc('generate_sequential_reference', {
                p_org_id: organization_id, p_entity_type: 'REQUISITION', p_prefix: 'REQ',
            });
            if (newRef) {
                await supabase.from('requisitions').update({ reference_number: newRef }).eq('id', requisition.id);
                requisition.reference_number = newRef;
            }
        }

        res.status(201).json(requisition);

        // Post-response side effects must never reach the outer catch — the
        // response headers are already sent, so a second res.send() there would
        // throw ERR_HTTP_HEADERS_SENT and crash the process (taking the next
        // request down with a "Failed to fetch"). Isolate them here instead.
        try {
            // 3. Trigger initial system message
            await RequisitionMessageService.createMessage({
                requisitionId: requisition.id,
                userId: requestor_id,
                content: isPersonalOrg ? 'How would you like to disburse these funds?' : 'Requisition submitted for approval',
                type: 'SYSTEM',
                metadata: isPersonalOrg ? { status: 'AUTHORISED', stage: 'DISBURSAL' } : { stage: 'APPROVAL' }
            });
        } catch (msgErr) {
            console.error('[Create Requisition] Failed to create initial system message:', msgErr);
        }

        // 4. Trigger notification
        emailService.notifyRequisitionEvent(requisition.id, 'NEW_REQUISITION').catch(err =>
            console.error('[Notification Error] Failed to send NEW_REQUISITION email:', err)
        );
        pushService.notifyRequisitionEvent(requisition.id, 'NEW_REQUISITION').catch(err =>
            console.error('[Notification Error] Failed to send NEW_REQUISITION push:', err)
        );
    } catch (error: any) {
        console.error('Error creating requisition:', error);
        res.status(500).json({ error: 'Internal server error', details: error.message });
    }
};

export const getRequisitions = async (req: any, res: any): Promise<any> => {
    try {
        const userId = (req as any).user.id;
        const role = (req as any).user.role || 'REQUESTOR';
        const organizationId = (req as any).user.organization_id;

        console.log(`[Requisition] Fetching for user ${userId}, role: ${role}, org: ${organizationId}`);

        if (!organizationId) {
            console.warn(`[Requisition] No organization ID found for user ${userId}`);
            return res.status(400).json({ error: 'Organization context missing. Please ensure you are assigned to an organization.' });
        }

        let query = supabase
            .from('requisitions')
            .select(`
                *,
                requestor:users!requestor_id(name)
            `)
            .eq('organization_id', organizationId)
            .order('created_at', { ascending: false });

        // 2. Filter based on role (Accountants/Admins/Cashiers see all within org)
        if (role === 'REQUESTOR' && userId !== 'service-role-admin') {
            query = query.eq('requestor_id', userId);
        }

        console.log(`[Requisition] Fetching for user ${userId}, role: ${role}, org: ${(req as any).user.organization_id}`);

        const { data, error } = await query;

        if (error) {
            console.error('[Requisition] Query error:', error);
            throw error;
        }

        console.log(`[Requisition] Found ${data?.length || 0} records`);

        // Flatten requestor name for frontend convenience
        const formatted = data.map((r: any) => ({
            ...r,
            requestor_name: r.requestor?.name
        }));

        res.json(formatted);
    } catch (error: any) {
        console.error('Error fetching requisitions:', error);
        res.status(500).json({
            error: 'Failed to fetch requisitions',
            details: error.message,
            code: error.code,
            hint: error.hint
        });
    }
};

export const getRequisitionById = async (req: any, res: any): Promise<any> => {
    try {
        const { id } = req.params;
        const organization_id = (req as any).user.organization_id;

        // Personal accounts: a paid requisition that hasn't been categorised yet (AI was slow, the transfer
        // confirmed later, or it predates this) is categorised now, so what you open is already in the reports.
        try {
            const { data: pre } = await supabase.from('requisitions')
                .select('status, organization_id, line_items(account_id)').eq('id', id).maybeSingle();
            const uncategorised = ((pre as any)?.line_items || []).some((l: any) => !l.account_id);
            if (pre && (pre as any).organization_id === organization_id
                && (['DISBURSED', 'RECEIVED', 'EXPENSED', 'CATEGORIZING'].includes((pre as any).status) || ((pre as any).status === 'COMPLETED' && uncategorised))) {
                await Promise.race([maybeAutoCategorizePersonalById(id), new Promise(r => setTimeout(r, 20_000))]);
            }
        } catch { /* never block opening a requisition */ }

        // Fetch requisition with line items and account details
        const { data, error } = await supabase
            .from('requisitions')
            .select('*, organization:organizations(id, name, lenco_subaccount_id, lenco_public_key, payment_test_mode), line_items(*, accounts(code, name)), disbursements(*, cashier:users!disbursements_cashier_id_fkey(name)), receipts(*)')
            .eq('id', id)
            .single();


        if (error) {
            if (error.code === 'PGRST116') { // JSON code for no rows returned
                return res.status(404).json({ error: 'Requisition not found' });
            }
            throw error;
        }

        // Transform response to match previous API format (items array instead of nested)
        // AND map disbursement fields for the document viewer
        const responseData = {
            ...data,
            items: data.line_items,
            receipts: data.receipts || [],
            disbursements: data.disbursements?.map((d: any) => ({
                ...d,
                amount: d.total_prepared,
                method: d.payment_method,
                recipient_provider: d.recipient_bank_code,
                recipient_value: d.recipient_account,
                recipient_name: d.recipient_account_name || null,
                // lenco_transaction_id is the numeric ref assigned by Lenco (visible on
                // the recipient's bank/mobile-money statement). external_reference is our
                // stable ref used to query Lenco's API — not shown to end-users.
                lenco_transaction_id: d.lenco_transaction_id || null,
                processed_by_name: d.cashier?.name || 'System Admin'
            }))
        };
        delete (responseData as any).line_items;

        res.json(responseData);
    } catch (error: any) {
        console.error('Error fetching requisition:', error);
        res.status(500).json({ error: 'Failed to fetch requisition', details: error.message });
    }
};

export const updateRequisition = async (req: any, res: any): Promise<any> => {
    try {
        const { id } = req.params;
        const { description, estimated_total, wallet_id, walletId } = req.body;

        // A request built from an invoice is for exactly the invoice's lines, so its total cannot be changed here.
        const { data: existing } = await supabase.from('requisitions').select('invoice_url, estimated_total').eq('id', id).maybeSingle();
        const fromInvoice = !!(existing as any)?.invoice_url;

        const updateData: any = {
            description,
            estimated_total: fromInvoice ? (existing as any).estimated_total : estimated_total,
            updated_at: new Date().toISOString()
        };

        const bodyWalletId = wallet_id || walletId;
        if (bodyWalletId !== undefined) {
            updateData.wallet_id = bodyWalletId;
        }

        const { data, error } = await supabase
            .from('requisitions')
            .update(updateData)
            .eq('id', id)
            .eq('requestor_id', (req as any).user.id)
            .eq('status', 'DRAFT')
            .select()
            .single();

        if (error || !data) {
            return res.status(404).json({ error: 'Requisition not found or not editable' });
        }

        res.json(data);
    } catch (error: any) {
        console.error('Error updating requisition:', error);
        res.status(500).json({ error: 'Failed to update requisition', details: error.message });
    }
};

export const getAllRequisitionsAdmin = async (req: any, res: any): Promise<any> => {
    try {
        // Check if user is accountant/admin
        // Note: We use the SERVICE ROLE key in the backend client, so we must manually check the role.
        const userRole = (req as any).user.role;
        const organizationId = (req as any).user.organization_id;

        if (!organizationId) {
            console.warn(`[Requisition] No organization ID found for Admin/Accountant fetch (User ${req.user.id})`);
            return res.status(400).json({ error: 'Organization context missing' });
        }

        if (userRole !== 'ACCOUNTANT' && userRole !== 'ADMIN' && userRole !== 'CASHIER') {
            return res.status(403).json({
                error: 'Unauthorized: Accountant or Cashier access required',
                debug: {
                    userId: req.user.id,
                    foundRole: userRole,
                    expected: ['ACCOUNTANT', 'CASHIER']
                }
            });
        }

        // Fetch all requisitions with requester name
        // Fetch all requisitions with requester name
        // users!requestor_id refers to the foreign key relationship
        const { data, error } = await supabase
            .from('requisitions')
            .select('*, requestor:users!requestor_id(name)')
            .eq('organization_id', organizationId)
            .order('created_at', { ascending: false });

        console.log(`[Requisition] getAllRequisitionsAdmin: Found ${data?.length || 0} records for user ${req.user?.id} (Role: ${userRole})`);

        if (error) {
            console.error('[Requisition] getAllRequisitionsAdmin error:', error);
            throw error;
        }

        // Transform to flatten the requestor name
        const flattened = data.map((req: any) => ({
            ...req,
            requestor_name: req.requestor?.name || 'Unknown'
        }));

        res.json(flattened);
    } catch (error: any) {
        console.error('Error fetching all requisitions:', error);
        res.status(500).json({
            error: 'Failed to fetch requisitions',
            details: error.message
        });
    }
};

export const updateRequisitionStatus = async (req: any, res: any): Promise<any> => {
    try {
        const { id } = req.params;
        const { status } = req.body;

        const user_id = (req as any).user.id;
        const userRole = (req as any).user.role;
        const org_id = (req as any).user.organization_id;

        const allowedStatuses = ['AUTHORISED', 'REJECTED', 'DISBURSED', 'EXPENSED', 'CHANGE_SUBMITTED'];
        if (!allowedStatuses.includes(status)) {
            return res.status(400).json({ error: 'Invalid status' });
        }

        // Permission check
        if (userRole !== 'ACCOUNTANT' && userRole !== 'ADMIN' && userRole !== 'MANAGER') {
            // Allow requestors to update to CHANGE_SUBMITTED if they own it
            if (userRole === 'REQUESTOR' && status === 'CHANGE_SUBMITTED') {
                const { data: requisition } = await supabase
                    .from('requisitions')
                    .select('requestor_id')
                    .eq('id', id)
                    .single();
                
                if (!requisition || requisition.requestor_id !== user_id) {
                    return res.status(403).json({ error: 'Unauthorized: You can only update your own requisitions' });
                }
            } else {
                return res.status(403).json({ error: 'Unauthorized: Accountant, Admin or Manager access required' });
            }
        }

        // Fetch existing requisition first for idempotency & org verification
        const { data: currentReq, error: fetchError } = await supabase
            .from('requisitions')
            .select('*')
            .eq('id', id)
            .maybeSingle();

        if (fetchError || !currentReq) {
            return res.status(404).json({ error: 'Requisition not found' });
        }

        // Must be the caller's organization, whatever their role
        if (user_id !== 'service-role-admin' && currentReq.organization_id !== org_id) {
            return res.status(403).json({ error: 'Unauthorized: Requisition belongs to another organization' });
        }

        let data = currentReq;

        // The owner's approval rule (set in onboarding's team step): above the amount, only an admin may authorise.
        if (status === 'AUTHORISED' && currentReq.status !== 'AUTHORISED' && userRole !== 'ADMIN') {
            const { data: rule, error: ruleErr } = await supabase.from('organizations').select('owner_approval_above').eq('id', currentReq.organization_id).maybeSingle();
            const limit = !ruleErr && rule?.owner_approval_above != null ? Number(rule.owner_approval_above) : null;
            if (limit !== null && Number(currentReq.estimated_total ?? 0) > limit) {
                return res.status(403).json({ error: `Requests over K${limit.toLocaleString()} need the owner’s approval.`, code: 'OWNER_APPROVAL_REQUIRED' });
            }
        }

        // Perform update only if status is changing
        if (currentReq.status !== status) {
            let refNum = null;
            if (status === 'AUTHORISED' && !currentReq.reference_number) {
                const { data: newRef, error: refError } = await supabase
                    .rpc('generate_sequential_reference', {
                        p_org_id: currentReq.organization_id,
                        p_entity_type: 'REQUISITION',
                        p_prefix: 'REQ'
                    });

                if (!refError) {
                    refNum = newRef;
                } else {
                    console.error('Error generating reference number during approval:', refError);
                }
            }

            const updateData: any = {
                status,
                updated_at: new Date().toISOString()
            };

            if (refNum) {
                updateData.reference_number = refNum;
            }

            const { data: updatedReq, error: updateError } = await supabase
                .from('requisitions')
                .update(updateData)
                .eq('id', id)
                .select()
                .single();

            if (updateError) throw updateError;
            data = updatedReq;
        }

        // Determine if we need a system message and its stage
        const stageToCreate = status === 'AUTHORISED' ? 'DISBURSAL' : 
                              status === 'DISBURSED' ? 'EXPENSE_TRACKING' : 
                              undefined;

        // Idempotency Check: Prevent duplicate system messages if this stage was already logged
        let shouldCreateMessage = true;
        if (stageToCreate) {
            const { data: existingMsg } = await supabase
                .from('requisition_messages')
                .select('id')
                .eq('requisition_id', id)
                .contains('metadata', { stage: stageToCreate })
                .limit(1)
                .maybeSingle();
            
            if (existingMsg) {
                shouldCreateMessage = false;
            }
        }

        if (shouldCreateMessage) {
            try {
                // Trigger system message
                await RequisitionMessageService.createMessage({
                    requisitionId: id,
                    userId: (req as any).user.id,
                    content: status === 'AUTHORISED' ? 'How would you like to disburse these funds?' : 
                             status === 'DISBURSED' ? 'Transaction needs to be expensed' : 
                             `Status updated to ${status}`,
                    type: 'SYSTEM',
                    metadata: { 
                        status,
                        stage: stageToCreate
                    }
                });
            } catch (msgError: any) {
                console.error('[updateRequisitionStatus] Warning: Failed to create system message:', msgError);
            }
        }

        // NOTE: AI memory learning is intentionally NOT triggered here. At AUTHORISED
        // the expense has not been categorized yet (line_items.account_id is still
        // null), so there is nothing to learn. Learning happens when the user
        // confirms/corrects categorization (approveCategorization / updateLineItemAccount)
        // and when a voucher is posted (postVoucher) — see those handlers.

        // Trigger notifications
        if (status === 'AUTHORISED') {
            emailService.notifyRequisitionEvent(id, 'REQUISITION_APPROVED').catch(err =>
                console.error('[Notification Error] Failed to send REQUISITION_APPROVED email:', err)
            );
            pushService.notifyRequisitionEvent(id, 'REQUISITION_APPROVED').catch(err =>
                console.error('[Notification Error] Failed to send REQUISITION_APPROVED push:', err)
            );
        } else if (status === 'REJECTED') {
            emailService.notifyRequisitionEvent(id, 'REQUISITION_REJECTED').catch(err =>
                console.error('[Notification Error] Failed to send REQUISITION_REJECTED email:', err)
            );
            pushService.notifyRequisitionEvent(id, 'REQUISITION_REJECTED').catch(err =>
                console.error('[Notification Error] Failed to send REQUISITION_REJECTED push:', err)
            );
        } else if (status === 'DISBURSED') {
            emailService.notifyRequisitionEvent(id, 'CASH_DISBURSED').catch(err =>
                console.error('[Notification Error] Failed to send CASH_DISBURSED email:', err)
            );
            pushService.notifyRequisitionEvent(id, 'CASH_DISBURSED').catch(err =>
                console.error('[Notification Error] Failed to send CASH_DISBURSED push:', err)
            );

            // Fire-and-forget: pre-classify line items in the background so the
            // AI_REVIEW card appears instantly when the user later submits change.
            const orgId = (req as any).user?.organization_id || data?.organization_id;
            if (orgId) {
                triggerEarlyClassification(id, orgId).catch(err =>
                    console.error('[Early Classification] Background trigger failed:', err.message)
                );
            }
        }

        res.json(data);
    } catch (error: any) {
        console.error('Error updating requisition status:', error);
        res.status(500).json({ error: 'Failed to update requisition status', details: error.message });
    }
};

export const updateRequisitionExpenses = async (req: any, res: any): Promise<any> => {
    try {
        const { id } = req.params;
        const { items } = req.body; // Array of { id, actual_amount, receipt_url }

        // 1. Verify Requisition exists and is in correct status (RECEIVED)
        const { data: requisition, error: reqError } = await supabase
            .from('requisitions')
            .select('status, requestor_id, estimated_total')
            .eq('id', id)
            .single();

        if (reqError || !requisition) {
            return res.status(404).json({ error: 'Requisition not found' });
        }

        const userId = (req as any).user.id;
        const userRole = (req as any).user.role;
        const isPrivileged = userRole === 'ADMIN' || userRole === 'ACCOUNTANT' || userRole === 'MANAGER';

        if (requisition.requestor_id !== userId && !isPrivileged) {
            return res.status(403).json({ 
                error: 'Unauthorized',
                message: 'Only the original requestor of this requisition or an administrator is authorized to enter final expense details and upload receipts.'
            });
        }

        // Allow updating expenses if status is DISBURSED, EXPENSED, RECEIVED or CHANGE_SUBMITTED
        const allowedStatuses = ['RECEIVED', 'DISBURSED', 'EXPENSED', 'CHANGE_SUBMITTED'];
        if (!allowedStatuses.includes(requisition.status)) {
            return res.status(400).json({ error: `Requisition must be in one of the following statuses to track expenses: ${allowedStatuses.join(', ')}` });
        }

        // 2. Update Line Items
        // Loop through items and update individually. A batch update would be better but Supabase JS doesn't support bulk update with different values easily without RPC.
        // Given typically low number of line items, loop is acceptable for MVP.
        const promises = items.map((item: any) => {
            const updateData: any = {
                actual_amount: item.actual_amount,
                receipt_url: item.receipt_url,
                updated_at: new Date().toISOString()
            };

            // If a receipt_url is provided but there's no OCR status yet, mark it as PENDING
            if (item.receipt_url) {
                updateData.receipt_ocr_status = 'PENDING';
            }

            return supabase
                .from('line_items')
                .update(updateData)
                .eq('id', item.id)
                .eq('requisition_id', id);
        });

        await Promise.all(promises);

        // 3. Update Requisition Header Actual Total (Optional but good for reporting)
        // We can do this by summing up all line items.
        const { data: allItems } = await supabase
            .from('line_items')
            .select('actual_amount')
            .eq('requisition_id', id);

        const actualTotal = allItems?.reduce((sum: number, item: any) => sum + (item.actual_amount || 0), 0) || 0;
        
        // Use the fetched requisition to check estimated_total
        const estimatedTotal = requisition.estimated_total;
        const status = (Math.abs(actualTotal - (estimatedTotal || 0)) < 0.01) ? 'RECEIVED' : 'EXPENSED';

        await supabase
            .from('requisitions')
            .update({
                actual_total: actualTotal,
                status,
                updated_at: new Date().toISOString()
            })
            .eq('id', id);

        // 4. Persist the EXPENSE_SUMMARY message synchronously — it's a plain DB
        // write (no AI calls) and the client needs it to render immediately.
        const organizationId = (req as any).user.organization_id;

        const change = (estimatedTotal || 0) - actualTotal;
        const isExcess = change < -0.01;
        const changeText = isExcess
            ? ` Excess expenditure to disburse: K${Math.abs(change).toLocaleString(undefined, { minimumFractionDigits: 2 })}.`
            : change > 0
                ? ` Change to Submit: K${change.toLocaleString(undefined, { minimumFractionDigits: 2 })}.`
                : ' No change to submit.';

        // Check if a repaired/duplicate EXPENSE_SUMMARY message exists and remove/update it
        const { data: existingSummaryRows } = await supabase
            .from('requisition_messages')
            .select('id')
            .eq('requisition_id', id)
            .contains('metadata', { stage: 'EXPENSE_SUMMARY' })
            .order('created_at', { ascending: false })
            .limit(1);

        const existingSummary = existingSummaryRows?.[0] || null;

        const metadataPayload = {
            stage: 'EXPENSE_SUMMARY',
            actualTotal,
            changeAmount: change > 0 ? change : 0,
            ...(isExcess ? { excessAmount: Math.abs(change), requiresExcessDisbursement: true } : {})
        };

        if (existingSummary) {
            await RequisitionMessageService.updateMessage(existingSummary.id, {
                content: `Expenses tracked: Total Actual K${actualTotal.toLocaleString(undefined, { minimumFractionDigits: 2 })}.${changeText}`,
                metadata: metadataPayload
            });
        } else {
            await RequisitionMessageService.createMessage({
                requisitionId: id,
                userId,
                content: `Expenses tracked: Total Actual K${actualTotal.toLocaleString(undefined, { minimumFractionDigits: 2 })}.${changeText}`,
                type: 'SYSTEM',
                metadata: metadataPayload
            });
        }

        // 5. Respond immediately. Everything below is AI work (per-receipt vision
        // OCR, then categorization) that can legitimately take longer than
        // Vercel's function budget once more than a couple of receipts are
        // attached — that's what was timing out "Confirm Expenses" in production.
        // It's handed to waitUntil() so it keeps running on the platform's own
        // clock after the response is sent, instead of racing the client's
        // request for a shared 45s budget. The UI already tracks this via
        // receipt_ocr_status (PENDING -> DONE/FAILED) and the AI_REVIEW card
        // appearing once triggerAIReview posts it, so no client change is needed
        // — a refresh a few seconds later just shows the completed state.
        res.json({ message: 'Expenses updated. Receipts are being analyzed...', actual_total: actualTotal });

        waitUntil((async () => {
            const itemsWithNewReceipts = items.filter((item: any) => item.receipt_url);
            if (itemsWithNewReceipts.length > 0) {
                console.log(`[OCR] Processing ${itemsWithNewReceipts.length} receipts in background...`);
                const startTime = Date.now();

                await Promise.all(itemsWithNewReceipts.map(async (item: any) => {
                    const itemStart = Date.now();
                    try {
                        // Build public URL from path
                        const { data: urlData } = supabase.storage.from('receipts').getPublicUrl(item.receipt_url);
                        const publicUrl = urlData.publicUrl;

                        const ocrData = await ocrService.analyzeReceipt(publicUrl);

                        await supabase.from('line_items').update({
                            receipt_ocr_data: ocrData,
                            receipt_ocr_status: ocrData.error ? 'FAILED' : 'DONE'
                        }).eq('id', item.id);

                        const duration = ((Date.now() - itemStart) / 1000).toFixed(2);
                        console.log(`[OCR] Completed for item ${item.id} in ${duration}s: ${ocrData.vendor || 'Unknown vendor'}`);
                    } catch (ocrErr: any) {
                        const duration = ((Date.now() - itemStart) / 1000).toFixed(2);
                        console.error(`[OCR] Failed for item ${item.id} after ${duration}s:`, ocrErr.message);
                        await supabase.from('line_items').update({
                            receipt_ocr_status: 'FAILED',
                            receipt_ocr_data: { error: ocrErr.message }
                        }).eq('id', item.id);
                    }
                }));

                const totalDuration = ((Date.now() - startTime) / 1000).toFixed(2);
                console.log(`[OCR] All items processed in ${totalDuration}s`);
            }

            // Re-post the GL so the expense split reflects the submitted actual amounts.
            await ledgerService.repostForRequisition(id)
                .catch(err => console.error(`[Ledger] repost after expense submission failed for req ${id}:`, err?.message));

            if (change >= -0.01) {
                if (change <= 0.01) {
                    // No change, no excess: advance straight to AI categorization.
                    // triggerAIReview handles its own errors and leaves a retryable
                    // AI_REVIEW card, so a failure here never affects the
                    // already-persisted expense save.
                    await triggerAIReview(id, organizationId, userId).catch(err =>
                        console.error('[AI Review] Auto-trigger failed:', err)
                    );
                } else {
                    console.log(`[updateRequisitionExpenses] Change is K${change}. Halting workflow at EXPENSED to allow user to submit change.`);
                }
            } else {
                console.log(`[updateRequisitionExpenses] Excess is K${Math.abs(change)}. Halting workflow at EXPENSED to allow user to disburse excess.`);
            }
        })().catch(err => console.error(`[updateRequisitionExpenses] Background processing failed for req ${id}:`, err?.message)));

    } catch (error: any) {
        console.error('Error updating expenses:', error);
        res.status(500).json({ error: 'Failed to update expenses', details: error.message });
    }
};

/**
 * On-demand re-analysis of a specific line item's receipt.
 * POST /requisitions/:id/items/:itemId/analyze-receipt
 */
export const analyzeReceiptItem = async (req: any, res: any): Promise<any> => {
    try {
        const { id, itemId } = req.params;

        const { data: item, error: itemError } = await supabase
            .from('line_items')
            .select('id, receipt_url, requisition_id')
            .eq('id', itemId)
            .eq('requisition_id', id)
            .single();

        if (itemError || !item) {
            return res.status(404).json({ error: 'Line item not found' });
        }

        if (!item.receipt_url) {
            return res.status(400).json({ 
                error: 'No receipt URL found for this item in the database.',
                message: 'If you just uploaded a receipt, please click "Save Expenses" first to persist the file path before starting AI analysis.'
            });
        }

        // Mark as pending
        await supabase.from('line_items').update({ receipt_ocr_status: 'PENDING' }).eq('id', itemId);

        // Perform analysis synchronously for Vercel reliability
        try {
            const storagePath = item.receipt_url.startsWith('receipts/') 
                ? item.receipt_url.substring(9) 
                : item.receipt_url;

            const { data: fileData, error: downloadError } = await supabase.storage
                .from('receipts')
                .download(storagePath);

            if (downloadError) throw downloadError;

            const buffer = Buffer.from(await fileData.arrayBuffer());
            const ocrData = await ocrService.analyzeReceipt(undefined, buffer);

            await supabase.from('line_items').update({
                receipt_ocr_data: ocrData,
                receipt_ocr_status: ocrData.error ? 'FAILED' : 'DONE'
            }).eq('id', itemId);

            res.json({ message: 'Receipt analysis completed', status: ocrData.error ? 'FAILED' : 'DONE', data: ocrData });
        } catch (err: any) {
            await supabase.from('line_items').update({
                receipt_ocr_status: 'FAILED',
                receipt_ocr_data: { error: err.message }
            }).eq('id', itemId);
            throw err;
        }

    } catch (error: any) {
        console.error('Error triggering receipt analysis:', error);
        res.status(500).json({ error: 'Failed to analyze receipt', details: error.message });
    }
};

/**
 * Rewrites the EXPENSE_SUMMARY card once change has actually been submitted.
 * Its text is generated at expense-tracking time and was never revisited, so it
 * kept reading "Change to Submit: K4" long after the money came back — which,
 * to the person reading the thread, is indistinguishable from nothing happening.
 */
async function markChangeSubmittedOnSummary(requisitionId: string, changeAmount: number, method: string) {
    try {
        const { data: rows } = await supabase
            .from('requisition_messages')
            .select('id, content, metadata')
            .eq('requisition_id', requisitionId)
            .contains('metadata', { stage: 'EXPENSE_SUMMARY' })
            .order('created_at', { ascending: false })
            .limit(1);

        const summary = rows?.[0];
        if (!summary) return;

        const label = method === 'MONEYWISE_WALLET' ? 'deposited to the wallet' : 'returned in cash';
        const base = String(summary.content || '')
            .split(' Change to Submit:')[0]
            .split(' Excess expenditure to disburse:')[0]
            .split(' No change to submit.')[0];

        await RequisitionMessageService.updateMessage(summary.id, {
            content: `${base} Change of K${Number(changeAmount).toLocaleString(undefined, { minimumFractionDigits: 2 })} ${label}.`,
            metadata: {
                ...(summary.metadata || {}),
                changeAmount: 0,
                changeSubmitted: true,
                changeSubmissionMethod: method,
            },
        });
    } catch (err: any) {
        console.error(`[SubmitChange] Failed to refresh EXPENSE_SUMMARY for ${requisitionId}:`, err?.message);
    }
}

export const submitChange = async (req: any, res: any): Promise<any> => {
    try {
        const { id } = req.params;
        const { denominations, change_amount, submission_method, change_external_reference } = req.body;
        const user_id = (req as any).user.id;

        // 1. Verify Requisition
        const { data: requisition, error: reqError } = await supabase
            .from('requisitions')
            .select('status, requestor_id, disbursements(*)')
            .eq('id', id)
            .single();

        if (reqError || !requisition) return res.status(404).json({ error: 'Requisition not found' });
        if (requisition.requestor_id !== user_id) return res.status(403).json({ error: 'Only the requestor can submit change' });

        // Allow if RECEIVED, EXPENSED, or CHANGE_SUBMITTED (for updates)
        if (requisition.status !== 'RECEIVED' && requisition.status !== 'EXPENSED' && requisition.status !== 'CHANGE_SUBMITTED') {
            return res.status(400).json({ error: 'Requisition must be in EXPENSED or RECEIVED status to submit change' });
        }

        const existingDisb = requisition.disbursements?.[0];
        const newRef = change_external_reference || existingDisb?.change_external_reference || null;

        // 2. Update Disbursement Table
        const { error: disbError } = await supabase
            .from('disbursements')
            .update({
                returned_denominations: denominations,
                actual_change_amount: change_amount,
                change_submission_method: submission_method || 'CASH',
                change_external_reference: newRef
            })
            .eq('requisition_id', id);

        if (disbError) throw disbError;

        // 3. Automated Finalization for Wallet Submission
        if (submission_method === 'MONEYWISE_WALLET') {
            console.log(`[SubmitChange] Automated finalization for Wallet submission (Req ${id})`);
            
            // Re-fetch with full details for finalization (need organization and line items)
            const { data: fullReq } = await supabase
                .from('requisitions')
                .select('*, line_items(*), disbursements(*)')
                .eq('id', id)
                .single();

            const organizationId = (req as any).user.organization_id;
            const disbursement = fullReq?.disbursements?.[0];

            if (!fullReq || !disbursement || !organizationId) {
                throw new Error("Required information for automated finalization is missing");
            }

            // A. Resolve the deposit reference. Wallet change references embed the
            // requisition id (CHG-<ts>-<requisitionId>), so a deposit that settled
            // after the app was closed — or whose confirmation never made it back to
            // the client — is still recoverable from the ledger, instead of stranding
            // money that has already been paid back and inviting a second payment.
            let activeRef: string | null =
                change_external_reference || disbursement.change_external_reference || null;

            if (!activeRef) {
                const { data: settledDeposit } = await supabase
                    .from('cashbook_entries')
                    .select('external_reference')
                    .eq('organization_id', organizationId)
                    .like('external_reference', `CHG-%-${id}`)
                    .neq('status', 'PENDING')
                    .order('created_at', { ascending: false })
                    .limit(1)
                    .maybeSingle();

                if (settledDeposit?.external_reference) {
                    activeRef = settledDeposit.external_reference;
                    console.log(`[SubmitChange] Recovered settled change deposit ${activeRef} for req ${id}`);
                    await supabase
                        .from('disbursements')
                        .update({ change_external_reference: activeRef })
                        .eq('id', disbursement.id);
                }
            }

            if (!activeRef) {
                return res.status(400).json({ error: 'Missing external reference for wallet submission' });
            }

            // B. Confirm the money actually arrived. A PENDING row is only the intent
            // written before the charge is fired, so counting it as proof would
            // finalize change that was never actually received.
            const isAlreadyConfirmed = Number(disbursement.confirmed_change_amount || 0) > 0;

            if (!isAlreadyConfirmed) {
                // The indexed reference column is the reliable match; the description
                // fallback covers older entries written before it was populated.
                const { data: byReference } = await supabase
                    .from('cashbook_entries')
                    .select('id')
                    .eq('external_reference', activeRef)
                    .neq('status', 'PENDING')
                    .limit(1);

                let existingEntry = byReference?.[0] || null;

                if (!existingEntry) {
                    const { data: byDescription } = await supabase
                        .from('cashbook_entries')
                        .select('id')
                        .like('description', `%${activeRef}`)
                        .neq('status', 'PENDING')
                        .limit(1);
                    existingEntry = byDescription?.[0] || null;
                }

                if (!existingEntry) {
                    console.log(`[SubmitChange] Ref ${activeRef} not in ledger. Checking Lenco...`);
                    try {
                        const lencoStatus = await LencoService.getCollectionStatus(activeRef);
                        if (lencoStatus && lencoStatus.status === 'successful') {
                            await handleCollectionSuccessful(lencoStatus, organizationId);
                        } else {
                            return res.status(400).json({ 
                                error: 'Wallet deposit not found or still pending', 
                                message: `We couldn't find a successful deposit for reference ${activeRef}. Please ensure the deposit is completed.`
                            });
                        }
                    } catch (lencoErr) {
                        console.error('[SubmitChange] Lenco verification failed:', lencoErr);
                        return res.status(500).json({ error: 'Failed to verify wallet deposit with Lenco' });
                    }
                }
            } else {
                console.log(`[SubmitChange] Change is already confirmed in disbursements. Bypassing Lenco.`);
            }

            // C. Calculate Discrepancy (same logic as confirmChange)
            const totalDisbursed = Number(disbursement.total_prepared || 0);
            const isLoanOrAdvance = fullReq.type === 'LOAN' || fullReq.type === 'ADVANCE';
            const lineItems = fullReq.line_items || [];
            
            let actualExpenditure = 0;
            if (isLoanOrAdvance) {
                actualExpenditure = Number(fullReq.estimated_total || 0);
            } else {
                // INCLUDE all line items (including withdrawal fees) for accounting discrepancy calculation
                actualExpenditure = lineItems.reduce((acc: number, item: any) => acc + Number(item.actual_amount ?? item.estimated_amount ?? 0), 0);
            }

            const confirmedChange = Number(change_amount || 0);
            const discrepancy = totalDisbursed - actualExpenditure - confirmedChange;

            // D. Auto-Update Disbursement Confirmation Fields
            await supabase
                .from('disbursements')
                .update({
                    confirmed_denominations: denominations,
                    confirmed_change_amount: confirmedChange,
                    confirmed_by: user_id,
                    confirmed_at: new Date().toISOString(),
                    discrepancy_amount: discrepancy
                })
                .eq('id', disbursement.id);

            // E. Find or Generate Voucher
            const baseVoucherRef = `PV-${fullReq.reference_number || id.slice(0, 6)}`;
            let voucher: any = null;

            const { data: existingVoucher } = await supabase
                .from('vouchers')
                .select('*')
                .eq('organization_id', organizationId)
                .eq('requisition_id', id)
                .maybeSingle();

            if (existingVoucher) {
                console.log(`[SubmitChange] Voucher for Req ${id} already exists (${existingVoucher.reference_number}). Updating totals.`);
                const { data: updatedVoucher, error: updateErr } = await supabase
                    .from('vouchers')
                    .update({
                        total_credit: actualExpenditure,
                        total_debit: actualExpenditure,
                        updated_at: new Date().toISOString()
                    })
                    .eq('id', existingVoucher.id)
                    .select()
                    .single();

                if (updateErr) throw updateErr;
                voucher = updatedVoucher;
            } else {
                let voucherRef = baseVoucherRef;
                const { data: refCheck } = await supabase
                    .from('vouchers')
                    .select('id')
                    .eq('organization_id', organizationId)
                    .eq('reference_number', voucherRef)
                    .maybeSingle();

                if (refCheck) {
                    voucherRef = `${voucherRef}-${Date.now().toString().slice(-4)}`;
                }

                const { data: newVoucher, error: voucherError } = await supabase
                    .from('vouchers')
                    .insert({
                        requisition_id: id,
                        organization_id: organizationId,
                        created_by: user_id,
                        reference_number: voucherRef,
                        total_credit: actualExpenditure,
                        total_debit: actualExpenditure,
                        status: 'DRAFT'
                    })
                    .select()
                    .single();

                if (voucherError) throw voucherError;
                voucher = newVoucher;
            }

            // F. Finalize Ledger
            await cashbookService.finalizeDisbursement(
                organizationId,
                id,
                actualExpenditure,
                voucher.id,
                discrepancy,
                voucher.reference_number,
                submission_method
            );

            // G. Move the requisition off EXPENSED before responding. triggerAIReview
            // sets this again, but it now runs after the response — and leaving the
            // status untouched until then is what kept the card showing "Change to
            // Submit" with its submit buttons live, inviting a second payment for
            // change that had already been deposited.
            await supabase
                .from('requisitions')
                .update({ status: 'CATEGORIZING', updated_at: new Date().toISOString() })
                .eq('id', id);

            await markChangeSubmittedOnSummary(id, confirmedChange, 'MONEYWISE_WALLET');

            res.json({ message: 'Change submitted and logged via Wallet. Proceeding to AI Review.', voucher_id: voucher.id });

            // H. Categorization is a multi-second model call per line item, so it
            // runs after the response — awaiting it inline risked exceeding the
            // serverless budget and leaving the submission half-applied.
            waitUntil((async () => {
                await triggerAIReview(id, organizationId, user_id);

                await emailService.notifyRequisitionEvent(id, 'REQUISITION_COMPLETED').catch(err =>
                    console.error('[Notification Error] Failed to send AUTO_COMPLETED email:', err)
                );
                await pushService.notifyRequisitionEvent(id, 'REQUISITION_COMPLETED').catch(err =>
                    console.error('[Notification Error] Failed to send AUTO_COMPLETED push:', err)
                );
            })().catch(err =>
                console.error(`[SubmitChange] Background finalization failed for req ${id}:`, err?.message)
            ));
        } else {
            // Standard Cash Workflow: Just move to CHANGE_SUBMITTED
            const { error: statusError } = await supabase
                .from('requisitions')
                .update({ status: 'CHANGE_SUBMITTED', updated_at: new Date().toISOString() })
                .eq('id', id);

            if (statusError) throw statusError;

            // Create a message to record the change submission in the chat
            await RequisitionMessageService.createMessage({
                requisitionId: id,
                userId: user_id,
                content: `Change of K${Number(change_amount).toLocaleString()} submitted via ${submission_method || 'CASH'}. Awaiting cashier confirmation.`,
                type: 'SYSTEM',
                metadata: {
                    stage: 'CHANGE_SUBMITTED',
                    changeAmount: change_amount,
                    submissionMethod: submission_method || 'CASH',
                    externalReference: change_external_reference
                }
            });

            await markChangeSubmittedOnSummary(id, Number(change_amount || 0), submission_method || 'CASH');

            res.json({ message: 'Change submitted successfully' });

            // Trigger Notification
            emailService.notifyRequisitionEvent(id, 'CHANGE_SUBMITTED').catch(err =>
                console.error('[Notification Error] Failed to send CHANGE_SUBMITTED email:', err)
            );
            pushService.notifyRequisitionEvent(id, 'CHANGE_SUBMITTED').catch(err =>
                console.error('[Notification Error] Failed to send CHANGE_SUBMITTED push:', err)
            );
        }
    } catch (error: any) {
        console.error('Error submitting change:', error);
        res.status(500).json({
            error: 'Failed to submit change',
            message: error.message, // Add message for frontend
            details: error.details || error.message,
            hint: 'Database columns might be missing. Ensure migrations were applied manually.'
        });
    }
};

export const confirmChange = async (req: any, res: any): Promise<any> => {
    try {
        const { id } = req.params;
        const { confirmed_denominations, confirmed_change_amount } = req.body;
        const cashier_id = (req as any).user.id;
        const organizationId = (req as any).user.organization_id;

        // 1. Verify Role
        const userRole = (req as any).user.role;
        if (userRole !== 'ACCOUNTANT' && userRole !== 'CASHIER' && userRole !== 'ADMIN') {
            return res.status(403).json({ error: 'Unauthorized: Access restricted to Cashiers/Accountants' });
        }

        // 2. Get Requisition and Disbursement info
        const { data: requisition, error: reqError } = await supabase
            .from('requisitions')
            .select('*, disbursements(*)')
            .eq('id', id)
            .single();

        if (reqError || !requisition) return res.status(404).json({ error: 'Requisition not found' });
        if (requisition.status !== 'CHANGE_SUBMITTED') return res.status(400).json({ error: 'Requisition must be in CHANGE_SUBMITTED status' });

        const disbursement = requisition.disbursements?.[0];
        if (!disbursement) {
            console.error(`[ConfirmChange] Disbursement info missing for requisition ${id}. Attempting recovery...`);
            // Try to find ANY disbursement for this requisition as a fallback
            const { data: fallbackDisb } = await supabase
                .from('disbursements')
                .select('*')
                .eq('requisition_id', id)
                .maybeSingle();
            
            if (!fallbackDisb) {
                return res.status(404).json({ 
                    error: 'Disbursement info missing', 
                    message: 'We could not find a disbursement record for this requisition. Please contact support to repair the data.' 
                });
            }
            // Use fallback
            requisition.disbursements = [fallbackDisb];
        }

        const activeDisbursement = requisition.disbursements[0];

        // ROBUST DISCREPANCY:
        // totalDisbursed = what left the box initially
        // actualExpenditure = what was spent (receipts)
        // confirmed_change_amount = what actually came back to the box
        // discrepancy = what is missing overall (Total - Spent - Returned)
        const totalDisbursed = Number(activeDisbursement.total_prepared || 0);

        // Sum up actual expenditure directly from line items (or use estimated_total for loans)
        const isLoanOrAdvance = requisition.type === 'LOAN' || requisition.type === 'ADVANCE';
        const lineItems = requisition.line_items || [];

        let actualExpenditure = 0;
        if (isLoanOrAdvance) {
            actualExpenditure = Number(requisition.estimated_total || 0);
        } else {
            actualExpenditure = lineItems.reduce((acc: number, item: any) => acc + Number(item.actual_amount ?? item.estimated_amount ?? 0), 0);
        }

        const confirmedChange = Number(confirmed_change_amount || 0);
        const discrepancy = totalDisbursed - actualExpenditure - confirmedChange;

        console.log(`[ConfirmChange] Req ${id}: Total=${totalDisbursed}, Actual=${actualExpenditure}, Change=${confirmedChange}, Disc=${discrepancy}`);

        // 3. Update Disbursement Table with confirmation
        const { error: disbUpdateError } = await supabase
            .from('disbursements')
            .update({
                confirmed_denominations,
                confirmed_change_amount: confirmedChange,
                confirmed_by: cashier_id,
                confirmed_at: new Date().toISOString(),
                discrepancy_amount: discrepancy
            })
            .eq('id', activeDisbursement.id);

        if (disbUpdateError) {
            console.error('[ConfirmChange] Error updating disbursement:', disbUpdateError);
            throw disbUpdateError;
        }

        // 4. Find or Create Voucher Record
        const baseVoucherRef = `PV-${requisition.reference_number || id.slice(0, 6)}`;
        let voucher: any = null;

        const { data: existingVoucher } = await supabase
            .from('vouchers')
            .select('*')
            .eq('organization_id', organizationId)
            .eq('requisition_id', id)
            .maybeSingle();

        if (existingVoucher) {
            console.log(`[ConfirmChange] Voucher for Req ${id} already exists (${existingVoucher.reference_number}). Updating totals.`);
            const { data: updatedVoucher, error: updateErr } = await supabase
                .from('vouchers')
                .update({
                    total_credit: actualExpenditure,
                    total_debit: actualExpenditure,
                    updated_at: new Date().toISOString()
                })
                .eq('id', existingVoucher.id)
                .select()
                .single();

            if (updateErr) throw updateErr;
            voucher = updatedVoucher;
        } else {
            let voucherRef = baseVoucherRef;
            const { data: refCheck } = await supabase
                .from('vouchers')
                .select('id')
                .eq('organization_id', organizationId)
                .eq('reference_number', voucherRef)
                .maybeSingle();

            if (refCheck) {
                voucherRef = `${voucherRef}-${Date.now().toString().slice(-4)}`;
            }

            const { data: newVoucher, error: voucherError } = await supabase
                .from('vouchers')
                .insert({
                    requisition_id: id,
                    organization_id: organizationId,
                    created_by: cashier_id,
                    reference_number: voucherRef,
                    total_credit: actualExpenditure,
                    total_debit: actualExpenditure,
                    status: 'DRAFT'
                })
                .select()
                .single();

            if (voucherError) {
                console.error('[ConfirmChange] Error creating voucher:', voucherError);
                throw voucherError;
            }
            voucher = newVoucher;
        }

        // 5. Finalize Ledger
        if (!organizationId) throw new Error("Missing organization context");

        const submissionMethod = activeDisbursement.change_submission_method || 'CASH';

        // Additional Verification for Wallet Submission
        if (submissionMethod === 'MONEYWISE_WALLET') {
            const ref = activeDisbursement.change_external_reference;
            if (!ref && confirmedChange === 0) {
                 return res.status(400).json({ error: 'Missing external reference for wallet submission' });
            } else {
                 const isAlreadyConfirmed = confirmedChange > 0;
                 if (!isAlreadyConfirmed && ref) {
                     const { data: existingEntry } = await supabase
                         .from('cashbook_entries')
                         .select('id')
                         .like('description', `%${ref}`)
                         .maybeSingle();

                     if (!existingEntry) {
                         console.log(`[ConfirmChange] Ref ${ref} not found in ledger. Checking Lenco...`);
                         try {
                             const lencoStatus = await LencoService.getCollectionStatus(ref);
                             if (lencoStatus && lencoStatus.status === 'successful') {
                                 await handleCollectionSuccessful(lencoStatus, organizationId);
                             } else {
                                 return res.status(400).json({ 
                                     error: 'Wallet deposit not found or still pending', 
                                     message: `We couldn't find a successful deposit for reference ${ref}. Please ensure the requestor has completed the deposit.`
                                 });
                             }
                         } catch (lencoErr) {
                             console.error('[ConfirmChange] Lenco verification failed:', lencoErr);
                             return res.status(500).json({ error: 'Failed to verify wallet deposit with Lenco' });
                         }
                     }
                 } else {
                     console.log(`[ConfirmChange] Change is already confirmed in disbursements. Bypassing Lenco.`);
                 }
            }
        }

        await cashbookService.finalizeDisbursement(
            organizationId,
            id,
            actualExpenditure,
            voucher.id,
            discrepancy,
            voucher.reference_number,
            submissionMethod
        );

        // 6. Trigger AI Review & Categorization
        try {
            await triggerAIReview(id, organizationId, cashier_id);
        } catch (aiError) {
            console.error('[ConfirmChange] AI Review trigger failed:', aiError);
            // We don't throw here because the ledger and voucher are already finalized.
            // But we should notify the user that AI categorization might be delayed.
        }

        res.json({ message: 'Change confirmed and logged in ledger. Proceeding to AI Review.', discrepancy, voucher_id: voucher.id });

        // 8. Trigger Notification
        emailService.notifyRequisitionEvent(id, 'REQUISITION_COMPLETED').catch(err =>
            console.error('[Notification Error] Failed to send REQUISITION_COMPLETED email:', err)
        );
        pushService.notifyRequisitionEvent(id, 'REQUISITION_COMPLETED').catch(err =>
            console.error('[Notification Error] Failed to send REQUISITION_COMPLETED push:', err)
        );
    } catch (error: any) {
        console.error('Error confirming change:', error);
        res.status(500).json({ error: 'Failed to confirm change', details: error.message });
    }
};

export const getRequisitionMessages = async (req: any, res: any): Promise<any> => {
    try {
        const { id } = req.params;
        const messages = await RequisitionMessageService.getMessages(id);
        res.json(messages);
    } catch (error: any) {
        console.error('Error fetching requisition messages:', error);
        res.status(500).json({ error: 'Failed to fetch messages', details: error.message });
    }
};

export const sendRequisitionMessage = async (req: any, res: any): Promise<any> => {
    try {
        const { id } = req.params;
        const { content, type = 'CHAT', metadata = {} } = req.body;
        const userId = (req as any).user.id;

        const message = await RequisitionMessageService.createMessage({
            requisitionId: id,
            userId,
            content,
            type,
            metadata
        });

        res.status(201).json(message);
    } catch (error: any) {
        console.error('Error sending requisition message:', error);
        res.status(500).json({ error: 'Failed to send message', details: error.message });
    }
};

/**
 * Helper to trigger AI Categorization and send the Review message
 */
export async function triggerAIReview(
    requisitionId: string,
    organizationId: string,
    userId: string,
    options?: { useAdvancedModel?: boolean }
) {
    try {
        console.log(`[AI Review] Triggering for Req ${requisitionId}${options?.useAdvancedModel ? ' (advanced model)' : ''}`);
        
        // Check requisition type
        const { data: requisition } = await supabase
            .from('requisitions')
            .select('type, description, estimated_total, actual_total')
            .eq('id', requisitionId)
            .single();

        // 1. Update Status
        await supabase
            .from('requisitions')
            .update({ status: 'CATEGORIZING', updated_at: new Date().toISOString() })
            .eq('id', requisitionId);

        // 2. Find or create a single AI_REVIEW message — NEVER keep more than one.
        // Re-running categorization must reuse the existing card and collapse any
        // stale duplicates rather than appending a fresh one each time.
        const { data: existingMsgRows } = await supabase
            .from('requisition_messages')
            .select('id')
            .eq('requisition_id', requisitionId)
            .contains('metadata', { stage: 'AI_REVIEW' })
            .order('created_at', { ascending: false });

        const existingMsg = existingMsgRows?.[0] || null;

        let aiMessageId: string;

        if (existingMsg) {
            // Remove any duplicate AI_REVIEW cards left over from earlier runs,
            // keeping only the most recent one which we reuse below.
            const staleIds = (existingMsgRows || []).slice(1).map(r => r.id);
            if (staleIds.length > 0) {
                const { error: dedupErr } = await supabase
                    .from('requisition_messages')
                    .delete()
                    .in('id', staleIds);
                if (dedupErr) console.error('[AI Review] Failed to remove duplicate AI_REVIEW messages:', dedupErr);
            }

            // Update the existing message to "thinking" state
            await RequisitionMessageService.updateMessage(existingMsg.id, {
                content: 'AI is re-categorizing your transaction. Please wait...',
                metadata: { stage: 'AI_REVIEW', isThinking: true }
            });
            aiMessageId = existingMsg.id;
        } else {
            // First-time: create the message
            const newMsg = await RequisitionMessageService.createMessage({
                requisitionId,
                userId,
                content: 'AI is categorizing your transaction. Please wait...',
                type: 'SYSTEM',
                metadata: { stage: 'AI_REVIEW', isThinking: true }
            });
            aiMessageId = newMsg.id;
        }

        // PAYROLL BYPASS
        if (requisition && requisition.type === 'PAYROLL') {
            console.log(`[AI Review] Bypassing AI Review for PAYROLL Requisition ${requisitionId}`);
            
            // A. Get or create Wages & salaries control account (QB-48) and Transaction Charges (QB-28)
            const wagesAccountId = await cashbookService.getOrCreateWagesAndSalariesControlAccount(organizationId);
            const chargesAccountId = await cashbookService.getOrCreateTransactionChargesAccount(organizationId);
            
            const { data: wagesAccount } = await supabase
                .from('accounts')
                .select('*')
                .eq('id', wagesAccountId)
                .single();
                
            const { data: chargesAccount } = await supabase
                .from('accounts')
                .select('*')
                .eq('id', chargesAccountId)
                .single();

            // B. Fetch Line Items
            const { data: lineItemsRaw } = await supabase
                .from('line_items')
                .select('*')
                .eq('requisition_id', requisitionId);

            const lineItems = lineItemsRaw || [];
            
            // C. Update each line item
            const itemsMetadata = [];
            for (const li of lineItems) {
                const isFee = li.description.toLowerCase().includes('fee') || li.description.toLowerCase().includes('withdrawal charges');
                const targetAccount = isFee ? chargesAccount : wagesAccount;
                
                await supabase
                    .from('line_items')
                    .update({
                        account_id: targetAccount ? targetAccount.id : null,
                        qb_account_id: targetAccount?.qb_account_id || null,
                        qb_account_name: targetAccount?.name || null,
                        ai_reasoning: isFee ? 'Transaction charges mapped to Transaction Charges' : 'Payroll line item mapped to Wages and salaries control',
                        ai_confidence: 1.0,
                        ai_decision_path: 'DETERMINISTIC_RULES'
                    })
                    .eq('id', li.id);
                    
                itemsMetadata.push({
                    id: li.id,
                    description: li.description,
                    amount: li.actual_amount ?? li.estimated_amount ?? 0,
                    category_code: targetAccount ? targetAccount.code : null,
                    category_name: targetAccount ? targetAccount.name : null,
                    reasoning: isFee ? 'Transaction charges mapped to Transaction Charges' : 'Payroll line item mapped to Wages and salaries control',
                    confidence: 1.0,
                    method: 'DETERMINISTIC_RULES'
                });
            }

            // D. Update AI Review message
            await RequisitionMessageService.updateMessage(aiMessageId, {
                content: 'Payroll has been categorized deterministically.',
                metadata: { 
                    stage: 'AI_REVIEW',
                    isThinking: false,
                    items: itemsMetadata
                }
            });
            
            // E. Determine if QuickBooks is connected
            const { data: qbIntegration } = await supabase
                .from('integrations')
                .select('id')
                .eq('provider', 'QUICKBOOKS')
                .eq('organization_id', organizationId)
                .maybeSingle();

            const isQBConnected = !!qbIntegration;
            const nextStatus = isQBConnected ? 'CATEGORIZED' : 'COMPLETED';

            // F. Update requisition status
            await supabase
                .from('requisitions')
                .update({ 
                    status: nextStatus, 
                    updated_at: new Date().toISOString() 
                })
                .eq('id', requisitionId);

            // G. Send "Approved" message
            await RequisitionMessageService.createMessage({
                requisitionId: requisitionId,
                userId: userId,
                content: isQBConnected ? 'Payroll Categorization Automatically Approved' : 'Payroll Categorization Automatically Approved. Requisition COMPLETED.',
                type: 'CHAT',
                metadata: { isSummary: true, isCategorizationApproval: true }
            });

            if (isQBConnected) {
                // Send QuickBooks Posting card
                await RequisitionMessageService.createMessage({
                    requisitionId: requisitionId,
                    userId: userId,
                    content: 'Ready to post to QuickBooks',
                    type: 'SYSTEM',
                    // Must be QUICKBOOKS_POSTING — the web/mobile cards only render that stage. This was
                    // 'POST_QUICKBOOKS' from 2026-05-25, so no auto-approved payroll ever showed its
                    // Post-to-QuickBooks button.
                    metadata: { stage: 'QUICKBOOKS_POSTING' }
                });
            }

            // This bypass auto-completes the requisition without going through
            // approveCategorization, so it must repost the GL itself — otherwise
            // the entries stay wherever they were posted (typically Suspense) even
            // though every line item now has a resolved account_id.
            ledgerService.repostForRequisition(requisitionId)
                .catch(err => console.error(`[Ledger] repost after payroll bypass categorization failed for req ${requisitionId}:`, err?.message));

            console.log(`[AI Review] Completed deterministic payroll categorization for Req ${requisitionId}.`);
            return;
        }

        // 3. Fetch Line Items
        const { data: lineItemsRaw } = await supabase
            .from('line_items')
            .select('*')
            .eq('requisition_id', requisitionId);

        let lineItems = lineItemsRaw || [];

        // 3.5 RESILIENCE: Handle Loans/Advances missing principal (e.g. only fees present)
        if (requisition && (requisition.type === 'LOAN' || requisition.type === 'ADVANCE')) {
            const principalDesc = requisition.type === 'LOAN' ? 'Staff Loan Principal' : 'Salary Advance Principal';
            const hasPrincipal = lineItems.some(li => 
                li.description.toLowerCase().includes('principal') || 
                li.description.toLowerCase().includes('loan') || 
                li.description.toLowerCase().includes('advance')
            );

            if (!hasPrincipal) {
                console.log(`[AI Review] Principal missing for ${requisition.type} Req ${requisitionId}. Adding fallback.`);
                
                // Subtract existing fees from the total to get the principal
                const feeTotal = lineItems
                    .filter(li => li.description.toLowerCase().includes('fee'))
                    .reduce((sum, li) => sum + (Number(li.actual_amount) || Number(li.estimated_amount) || 0), 0);
                
                const totalAmount = requisition.actual_total || requisition.estimated_total || 0;
                const amount = Math.max(0, totalAmount - feeTotal);

                const { data: newItem, error: insertError } = await supabase
                    .from('line_items')
                    .insert({
                        requisition_id: requisitionId,
                        description: principalDesc,
                        quantity: 1,
                        unit_price: amount,
                        estimated_amount: amount,
                        actual_amount: amount
                    })
                    .select()
                    .single();
                
                if (!insertError && newItem) {
                    lineItems = [newItem, ...lineItems];
                }
            }
        } else if (lineItems.length === 0 && requisition) {
            // General fallback for non-loans
            console.log(`[AI Review] No line items found for Req ${requisitionId}. Attempting to use header description.`);
            const amount = requisition.actual_total || requisition.estimated_total || 0;
            const { data: newItem, error: insertError } = await supabase
                .from('line_items')
                .insert({
                    requisition_id: requisitionId,
                    description: requisition.description || 'General Expense',
                    quantity: 1,
                    unit_price: amount,
                    estimated_amount: amount,
                    actual_amount: amount
                })
                .select()
                .single();
            
            if (!insertError && newItem) {
                lineItems = [newItem];
            }
        }

        if (lineItems.length === 0) {
            await RequisitionMessageService.updateMessage(aiMessageId, {
                content: 'No line items found to categorize, and could not create a fallback. Please add line items manually.',
                metadata: { stage: 'AI_REVIEW', isThinking: false, hasError: true }
            });
            return;
        }

        // 4. Get Chart of Accounts for Grounding
        const { data: accounts, error: accountsError } = await supabase
            .from('accounts')
            .select('*')
            .eq('organization_id', organizationId)
            .eq('is_active', true);

        if (accountsError || !accounts || accounts.length === 0) {
            console.warn(`[AI Review] No active accounts found for organization ${organizationId}. Skipping AI categorization.`);
            await RequisitionMessageService.updateMessage(aiMessageId, {
                content: 'AI categorization is currently disabled because your Chart of Accounts is not set up. Please import or create accounts to enable this feature.',
                metadata: { stage: 'AI_REVIEW_DISABLED', isThinking: false }
            });
            return;
        }

        // 5 + 6. Classify each item through the full hybrid Decision Router
        // (org-scoped memory -> rules -> few-shot AI ensemble) and persist results.
        //
        // Optimization: if triggerEarlyClassification already ran (pre_classified_at is
        // set) and an item already has a high-confidence account_id, skip the AI call
        // and reuse the stored result.  This makes the AI_REVIEW card appear instantly
        // for items classified in the background at DISBURSED time.
        const { data: reqMeta } = await supabase
            .from('requisitions')
            .select('pre_classified_at')
            .eq('id', requisitionId)
            .single();
        const wasPreClassified = !!reqMeta?.pre_classified_at;

        const itemsMetadata = [];
        for (const li of lineItems) {
            const amount = li.actual_amount ?? li.estimated_amount ?? 0;

            // Re-fetch the item to check if early classification already wrote to it.
            const { data: freshItem } = await supabase
                .from('line_items')
                .select('account_id, ai_confidence, ai_decision_path, ai_reasoning, ai_similarity_score, ai_rule_id, ai_risk_level')
                .eq('id', li.id)
                .single();

            const alreadyClassified =
                wasPreClassified &&
                freshItem?.account_id &&
                (freshItem?.ai_confidence ?? 0) >= 0.7;

            let accountId: string | null;
            let matchedAccount: any;

            if (alreadyClassified && !options?.useAdvancedModel) {
                // Reuse the pre-classified result — no AI round-trip needed.
                accountId = freshItem!.account_id;
                matchedAccount = accounts?.find(a => a.id === accountId);
                itemsMetadata.push({
                    id:             li.id,
                    description:    li.description,
                    amount,
                    category_code:  matchedAccount?.code || null,
                    category_name:  matchedAccount?.name || null,
                    reasoning:      freshItem!.ai_reasoning || 'Pre-classified at disbursement.',
                    confidence:     freshItem!.ai_confidence,
                    method:         freshItem!.ai_decision_path || 'EARLY_CLASSIFICATION',
                    requires_review: (freshItem!.ai_confidence ?? 0) < 0.9,
                });
                continue;
            }

            // Standard path: run the Decision Router (or advanced model for auto-complete).
            const decision = await decisionRouter.classify(
                accounts || [],
                { description: li.description, amount, receipt_data: li.receipt_ocr_data },
                organizationId,
                options
            );

            // Resolve the COA code back to the concrete account row (by code, then id).
            matchedAccount =
                accounts?.find(a => String(a.code) === String(decision.account_code)) ||
                accounts?.find(a => String(a.id) === String(decision.account_code));
            accountId = matchedAccount ? matchedAccount.id : null;

            await supabase
                .from('line_items')
                .update({
                    account_id:           accountId,
                    qb_account_id:        matchedAccount?.qb_account_id || null,
                    qb_account_name:      matchedAccount?.name || null,
                    ai_reasoning:         decision.reasoning,
                    ai_confidence:        decision.confidence,
                    ai_similarity_score:  decision.similarity_score ?? decision.confidence,
                    ai_decision_path:     decision.decision_path,
                    ai_rule_id:           decision.rule_id || null,
                    ai_risk_level:        decision.risk?.riskLevel || 'LOW',
                })
                .eq('id', li.id);

            itemsMetadata.push({
                id:             li.id,
                description:    li.description,
                amount,
                category_code:  decision.account_code,
                category_name:  matchedAccount?.name || decision.account_code,
                reasoning:      decision.reasoning,
                confidence:     decision.confidence,
                method:         decision.decision_path,
                requires_review: decision.requires_review,
            });
        }

        // Move the GL out of Suspense to reflect what the loop above just wrote to
        // line_items.account_id — approveCategorization may run later and repost
        // again (idempotent), but the entries must not sit stale until then.
        ledgerService.repostForRequisition(requisitionId)
            .catch(err => console.error(`[Ledger] repost after AI review classification failed for req ${requisitionId}:`, err?.message));

        // 7. Always update the SAME message — clear isThinking and set final results
        await RequisitionMessageService.updateMessage(aiMessageId, {
            content: 'AI has categorized your transaction. Please review and approve.',
            metadata: { 
                stage: 'AI_REVIEW',
                isThinking: false,
                items: itemsMetadata
            }
        });

        console.log(`[AI Review] Completed for Req ${requisitionId}. Message ${aiMessageId} updated.`);
    } catch (err) {
        console.error('[AI Review Error]', err);
        // Attempt to find and clear any stuck thinking state on failure
        try {
            const { data: stuckMsgs } = await supabase
                .from('requisition_messages')
                .select('id')
                .eq('requisition_id', requisitionId)
                .contains('metadata', { stage: 'AI_REVIEW', isThinking: true })
                .order('created_at', { ascending: false })
                .limit(1);
            
            if (stuckMsgs?.[0]) {
                await RequisitionMessageService.updateMessage(stuckMsgs[0].id, {
                    content: 'AI categorization encountered an error. Please click Reload to try again.',
                    metadata: { stage: 'AI_REVIEW', isThinking: false, hasError: true }
                });
            }
        } catch (cleanupErr) {
            console.error('[AI Review] Failed to clear stuck thinking state:', cleanupErr);
        }
    }
}

/**
 * Background early classification — fires when a requisition reaches DISBURSED status.
 *
 * Classifies every un-categorized line item through the full Decision Router
 * (memory → rules → AI ensemble) and persists the results to `line_items`.  The
 * requisition status is NOT changed here; this is purely a pre-computation so that
 * when `triggerAIReview` runs later (at change submission) it can reuse the
 * already-stored results and skip the AI round-trip, making the review card appear
 * instantly.
 *
 * Safe to call fire-and-forget (.catch(...)) — any failure leaves line items in their
 * original null state and `triggerAIReview` will classify them from scratch as normal.
 */
export async function triggerEarlyClassification(requisitionId: string, organizationId: string) {
    console.log(`[Early Classification] Starting pre-classification for ${requisitionId}`);
    try {
        const { data: accounts } = await supabase
            .from('accounts')
            .select('*')
            .eq('organization_id', organizationId)
            .eq('is_active', true);

        if (!accounts?.length) {
            console.log(`[Early Classification] No active accounts for org ${organizationId}, skipping.`);
            return;
        }

        // Only classify items that don't already have an account assigned.
        const { data: lineItems } = await supabase
            .from('line_items')
            .select('id, description, estimated_amount, actual_amount, receipt_ocr_data')
            .eq('requisition_id', requisitionId)
            .is('account_id', null);

        if (!lineItems?.length) {
            console.log(`[Early Classification] All items already classified for ${requisitionId}.`);
            return;
        }

        let classified = 0;
        for (const li of lineItems) {
            try {
                const amount = li.actual_amount ?? li.estimated_amount ?? 0;
                const decision = await decisionRouter.classify(
                    accounts,
                    { description: li.description, amount, receipt_data: li.receipt_ocr_data },
                    organizationId
                );

                if (!decision.account_code || decision.account_code === 'UNCATEGORIZED') continue;

                const matchedAccount =
                    accounts.find(a => String(a.code) === String(decision.account_code)) ||
                    accounts.find(a => String(a.id) === String(decision.account_code));

                if (!matchedAccount) continue;

                await supabase
                    .from('line_items')
                    .update({
                        account_id:           matchedAccount.id,
                        qb_account_id:        matchedAccount.qb_account_id || null,
                        qb_account_name:      matchedAccount.name || null,
                        ai_reasoning:         decision.reasoning,
                        ai_confidence:        decision.confidence,
                        ai_similarity_score:  decision.similarity_score ?? decision.confidence,
                        ai_decision_path:     decision.decision_path,
                        ai_rule_id:           decision.rule_id || null,
                        ai_risk_level:        decision.risk?.riskLevel || 'LOW',
                    })
                    .eq('id', li.id);

                classified++;
            } catch (itemErr: any) {
                console.warn(`[Early Classification] Item ${li.id} failed: ${itemErr.message}`);
            }
        }

        // Record that pre-classification has run so triggerAIReview can detect it.
        await supabase
            .from('requisitions')
            .update({ pre_classified_at: new Date().toISOString() })
            .eq('id', requisitionId);

        // The cashbook entry for this requisition may already be posted (e.g. a
        // disbursement fires this right at DISBURSED) — move it out of Suspense
        // now instead of leaving it stale until triggerAIReview eventually reposts.
        if (classified > 0) {
            ledgerService.repostForRequisition(requisitionId)
                .catch(err => console.error(`[Ledger] repost after early classification failed for req ${requisitionId}:`, err?.message));
        }

        console.log(`[Early Classification] Completed for ${requisitionId}: ${classified}/${lineItems.length} items classified.`);
    } catch (err: any) {
        console.error(`[Early Classification] Failed for ${requisitionId}:`, err.message);
    }
}

/**
 * Auto-complete a requisition that has been stuck unaccounted (DISBURSED — cash —
 * or RECEIVED — digital, where most disbursements actually land) for > 24 hours.
 *
 * POST /requisitions/:id/auto-complete
 * Protected by X-Internal-Secret header (same value as LENCO_SYNC_SECRET).
 *
 * Flow:
 *   1. Validate the requisition is still DISBURSED/RECEIVED and not yet auto-completed.
 *   2. Copy estimated_amount → actual_amount for items with no actuals.
 *   3. Set actual_total = estimated_total, status = RECEIVED, is_auto_categorized = true.
 *   4. Run triggerAIReview with the heavyweight reasoning model flag.
 *   5. Auto-approve: advance status all the way to COMPLETED (no QB) or ACCOUNTED (QB).
 *   6. Send the requestor an email summary of what was categorized.
 */
export const autoCompleteRequisition = async (req: any, res: any): Promise<any> => {
    // Internal-only: protected by the same shared secret used by the sync edge functions.
    const secret = req.headers['authorization']?.replace('Bearer ', '');
    if (!secret || secret !== process.env.LENCO_SYNC_SECRET) {
        return res.status(401).json({ error: 'Unauthorized' });
    }

    const { id } = req.params;
    try {
        const { data: requisition, error: reqErr } = await supabase
            .from('requisitions')
            .select('id, status, organization_id, requestor_id, description, reference_number, estimated_total, is_auto_categorized')
            .eq('id', id)
            .single();

        if (reqErr || !requisition) {
            return res.status(404).json({ error: 'Requisition not found' });
        }
        if (!['DISBURSED', 'RECEIVED'].includes(requisition.status)) {
            return res.status(400).json({ error: `Requisition is in ${requisition.status}, not DISBURSED/RECEIVED — skipping.` });
        }
        if (requisition.is_auto_categorized) {
            return res.status(400).json({ error: 'Already auto-categorized.' });
        }

        const { organization_id: organizationId, requestor_id } = requisition;

        // 1. Fill in actuals from estimates for items that have none.
        const { data: lineItems } = await supabase
            .from('line_items')
            .select('id, description, estimated_amount, actual_amount, account_id, ai_confidence, ai_decision_path')
            .eq('requisition_id', id);

        for (const li of lineItems || []) {
            if (!li.actual_amount) {
                await supabase
                    .from('line_items')
                    .update({ actual_amount: li.estimated_amount })
                    .eq('id', li.id);
            }
        }

        // 2. Mark requisition as RECEIVED and auto-categorized.
        const estimatedTotal = Number(requisition.estimated_total) || 0;
        await supabase
            .from('requisitions')
            .update({
                actual_total:         estimatedTotal,
                status:               'RECEIVED',
                is_auto_categorized:  true,
                auto_categorized_at:  new Date().toISOString(),
                updated_at:           new Date().toISOString(),
            })
            .eq('id', id);

        // 3. Run AI review with the heavyweight model (deepseek-r1 or equivalent).
        //    Pass a flag so classifyWithModels() uses callAutoCompleteProvider().
        await triggerAIReview(id, organizationId, requestor_id, { useAdvancedModel: true });

        // 4. Auto-approve: advance the requisition all the way to its final state
        //    without requiring a human to open the app and click Approve.
        //    Mirrors approveCategorization + postToQuickBooks but runs as a system action.
        try {
            // 4a. Verify the Lenco transfer is settled (same gate as the UI flow).
            const confirmation = await ensureWalletTransferConfirmed(id, organizationId);
            if (!confirmation.confirmed) {
                // Transfer not yet confirmed — leave at RECEIVED with AI_REVIEW card.
                // The next hourly run will retry; status will not regress.
                console.warn(`[AutoComplete] Transfer not yet confirmed for ${id}: ${confirmation.message}. Leaving at RECEIVED for retry.`);
            } else {
                // 4b. Teach org memory from the AI's classifications (no human to do it).
                memoryService.learnFromRequisition(id, { authoritative: false }).catch(err =>
                    console.error('[AutoComplete] Memory learning failed:', err)
                );

                // 4c. Check QuickBooks.
                const { data: qbIntegration } = await supabase
                    .from('integrations')
                    .select('id')
                    .eq('provider', 'QUICKBOOKS')
                    .eq('organization_id', organizationId)
                    .maybeSingle();

                const isQBConnected = !!qbIntegration;

                if (!isQBConnected) {
                    // No QB — go straight to COMPLETED.
                    await supabase
                        .from('requisitions')
                        .update({ status: 'COMPLETED', updated_at: new Date().toISOString() })
                        .eq('id', id);

                    await RequisitionMessageService.createMessage({
                        requisitionId: id,
                        userId: requestor_id,
                        content: 'Categorization Approved. Requisition COMPLETED.',
                        type: 'SYSTEM',
                        metadata: { isSummary: true, isCategorizationApproval: true, autoApproved: true }
                    });
                    await RequisitionMessageService.createMessage({
                        requisitionId: id,
                        userId: requestor_id,
                        content: 'Transaction has been fully categorized and automatically approved.',
                        type: 'SYSTEM',
                        metadata: { stage: 'COMPLETED', autoApproved: true }
                    });

                    console.log(`[AutoComplete] Auto-approved → COMPLETED for ${id}`);
                } else {
                    // QB connected — approve to CATEGORIZED then auto-post.
                    await supabase
                        .from('requisitions')
                        .update({ status: 'CATEGORIZED', updated_at: new Date().toISOString() })
                        .eq('id', id);

                    await RequisitionMessageService.createMessage({
                        requisitionId: id,
                        userId: requestor_id,
                        content: 'Categorization Approved.',
                        type: 'CHAT',
                        metadata: { isSummary: true, isCategorizationApproval: true, autoApproved: true }
                    });

                    // 4d. Post to QuickBooks (payment account auto-resolved from wallet mapping).
                    try {
                        const qbResult = await QuickBooksService.createExpense(
                            id, requestor_id, organizationId
                            // paymentAccountId left undefined — QB service resolves from wallet/mappings
                        );

                        if (!qbResult.success) {
                            const errMsg = typeof qbResult.error === 'object'
                                ? (qbResult.error?.Fault?.Error?.[0]?.Detail || JSON.stringify(qbResult.error))
                                : String(qbResult.error);
                            throw new Error(errMsg);
                        }

                        const now = new Date().toISOString();
                        await supabase.from('requisitions').update({ status: 'ACCOUNTED', accounted_at: now, updated_at: now } as any).eq('id', id);

                        AuditService.calculateAuditScore(id).catch(err =>
                            console.error('[AutoComplete] Audit score failed:', err)
                        );

                        await RequisitionMessageService.createMessage({
                            requisitionId: id,
                            userId: requestor_id,
                            content: 'Successfully posted to QuickBooks',
                            type: 'SYSTEM',
                            metadata: { stage: 'POSTED_SUCCESS', qbExpenseId: qbResult.qbId, autoApproved: true }
                        });

                        console.log(`[AutoComplete] Auto-approved → ACCOUNTED (QB) for ${id}`);
                    } catch (qbErr: any) {
                        // QB posting failed — leave at CATEGORIZED so the user can retry manually.
                        console.error(`[AutoComplete] QB posting failed for ${id} (left at CATEGORIZED):`, qbErr.message);
                        await RequisitionMessageService.createMessage({
                            requisitionId: id,
                            userId: requestor_id,
                            content: `QuickBooks posting failed during auto-approval: ${qbErr.message}. Please post manually.`,
                            type: 'SYSTEM',
                            metadata: { stage: 'QUICKBOOKS_POSTING', autoApproved: true, error: true }
                        });
                    }
                }
            }
        } catch (approveErr: any) {
            // Auto-approval is best-effort — a failure here does not roll back the
            // AI categorization, which has already been written to line_items.
            console.error(`[AutoComplete] Auto-approval failed for ${id} (AI review card still visible):`, approveErr.message);
        }

        // 5. Fetch final line items for the summary email.
        const { data: finalItems } = await supabase
            .from('line_items')
            .select('description, actual_amount, estimated_amount, ai_reasoning, accounts(name, code)')
            .eq('requisition_id', id);

        const lineItemSummary = (finalItems || []).map((li: any) => ({
            description:   li.description,
            amount:        li.actual_amount ?? li.estimated_amount ?? 0,
            category_name: (li.accounts as any)?.name || null,
            account_code:  (li.accounts as any)?.code || null,
            reasoning:     li.ai_reasoning || null,
        }));

        // 6. Send summary email to the requestor.
        emailService.notifyAutoCategorizationComplete({
            organizationId,
            categorized: [{
                id:                requisition.id,
                description:       requisition.description,
                reference_number:  requisition.reference_number,
                requestor_id,
                estimated_total:   estimatedTotal,
                line_items:        lineItemSummary,
            }],
        }).catch(err => console.error('[AutoComplete] Email failed:', err.message));
        pushService.notifyAutoCategorizationComplete([{ requestor_id }])
            .catch(err => console.error('[AutoComplete] Push failed:', err.message));

        console.log(`[AutoComplete] Finished for ${id}`);
        res.json({ message: 'Auto-completion successful', requisition_id: id });
    } catch (err: any) {
        console.error('[AutoComplete] Error:', err.message);
        res.status(500).json({ error: 'Auto-completion failed', details: err.message });
    }
};

/**
 * Send a "pending accounting" reminder for an org's batch of stuck requisitions.
 *
 * POST /requisitions/auto-reminder
 * Protected by X-Internal-Secret header.
 */
export const sendAutoCategorizationReminder = async (req: any, res: any): Promise<any> => {
    const secret = req.headers['authorization']?.replace('Bearer ', '');
    if (!secret || secret !== process.env.LENCO_SYNC_SECRET) {
        return res.status(401).json({ error: 'Unauthorized' });
    }

    const { organization_id, requisition_ids } = req.body;
    if (!organization_id || !Array.isArray(requisition_ids) || requisition_ids.length === 0) {
        return res.status(400).json({ error: 'organization_id and requisition_ids[] are required' });
    }

    try {
        const { data: reqs } = await supabase
            .from('requisitions')
            .select('id, description, reference_number, estimated_total')
            .in('id', requisition_ids);

        await emailService.notifyAutoCategorizationReminder({
            organizationId: organization_id,
            requisitions: reqs || [],
        });
        pushService.notifyAutoCategorizationReminder(reqs || [])
            .catch(err => console.error('[AutoReminder] Push failed:', err.message));

        res.json({ message: 'Reminder sent', count: (reqs || []).length });
    } catch (err: any) {
        console.error('[AutoReminder] Error:', err.message);
        res.status(500).json({ error: 'Reminder failed', details: err.message });
    }
};

export const approveCategorization = async (req: AuthRequest, res: Response): Promise<any> => {
    try {
        const { id } = req.params;
        const { overrides } = req.body; // Array of { id: string, account_id: string }
        const user_id = (req as any).user.id;

        // 1. Apply overrides if provided (User manually edited AI suggestions)
        if (overrides && Array.isArray(overrides)) {
            const organizationId = (req as any).user.organization_id;
            
            // Fetch all expense accounts for this org to enable denormalization
            const { data: accounts } = await supabase
                .from('accounts')
                .select('id, name, qb_account_id')
                .eq('organization_id', organizationId);

            for (const item of overrides) {
                if (!item.id || !item.account_id) continue;

                const matchedAccount = accounts?.find(a => a.id === item.account_id);

                // Capture the prior AI mapping so we can log whether this was an override.
                const { data: prior } = await supabase
                    .from('line_items')
                    .select('account_id, ai_decision_path, ai_similarity_score')
                    .eq('id', item.id)
                    .eq('requisition_id', id)
                    .maybeSingle();
                if (!prior) continue; // not a line of this request

                await supabase
                    .from('line_items')
                    .update({
                        account_id: item.account_id,
                        qb_account_id: matchedAccount?.qb_account_id || null,
                        qb_account_name: matchedAccount?.name || null,
                        updated_at: new Date().toISOString()
                    })
                    .eq('id', item.id)
                    .eq('requisition_id', id);

                // Record override/confirmation for accuracy metrics.
                const wasOverridden = !!prior?.account_id && prior.account_id !== item.account_id;
                await supabase.from('ai_classification_logs').insert({
                    transaction_id: id,
                    suggested_account_id: prior?.account_id || null,
                    final_account_id: item.account_id,
                    was_overridden: wasOverridden,
                    prediction_confidence: prior?.ai_similarity_score ?? null,
                    prediction_method: prior?.ai_decision_path || null
                });
            }
        }

        // LEARNING: the user has reviewed & confirmed (and possibly corrected) these
        // categorizations. Treat the final line-item mappings as ground truth so the
        // same descriptions auto-fill correctly next time — including corrections,
        // which authoritatively overwrite any prior memory.
        memoryService.learnFromRequisition(id, { authoritative: true }).catch(err =>
            console.error('[AI Learning] approveCategorization learn failed:', err)
        );

        // 2. Check for QuickBooks integration
        const organizationId = (req as any).user.organization_id;

        // PAYMENT GATE: a wallet (digital) requisition cannot be finalized until Lenco has
        // actually confirmed the payout. This prevents a still-pending or failed transfer
        // from being marched all the way to COMPLETED through the normal UI steps.
        const confirmation = await ensureWalletTransferConfirmed(id, organizationId);
        if (!confirmation.confirmed) {
            return res.status(409).json({
                error: confirmation.message,
                transferStatus: confirmation.status
            });
        }

        const { data: qbIntegration } = await supabase
            .from('integrations')
            .select('id')
            .eq('provider', 'QUICKBOOKS')
            .eq('organization_id', organizationId)
            .single();

        const isQBConnected = !!qbIntegration;
        const nextStatus = isQBConnected ? 'CATEGORIZED' : 'COMPLETED';

        // 3. Update Requisition Status
        const { error } = await supabase
            .from('requisitions')
            .update({ 
                status: nextStatus, 
                updated_at: new Date().toISOString() 
            })
            .eq('id', id);

        if (error) throw error;

        // The user has now committed to this categorization (AI's own suggestions,
        // possibly with overrides applied above) — repost so the GL reflects it
        // instead of staying wherever it was posted last (typically Suspense).
        ledgerService.repostForRequisition(id)
            .catch(err => console.error(`[Ledger] repost after categorization approval failed for req ${id}:`, err?.message));

        // Re-approval (user edited the mapping after a prior approval and approved
        // again): remove the post-approval messages from the previous run so they
        // aren't duplicated. Prune everything after the AI_REVIEW stage
        // (QUICKBOOKS_POSTING / COMPLETED / POSTED_SUCCESS) and the prior
        // "Categorization Approved" bubble, then re-create them fresh below.
        await RequisitionMessageService.pruneMessagesAfterStage(id, 'AI_REVIEW');
        await supabase
            .from('requisition_messages')
            .delete()
            .eq('requisition_id', id)
            .contains('metadata', { isCategorizationApproval: true });

        // Send "Approved" message to the right (Blue)
        await RequisitionMessageService.createMessage({
            requisitionId: id,
            userId: user_id,
            content: isQBConnected ? 'Categorization Approved' : 'Categorization Approved. Requisition COMPLETED.',
            type: 'CHAT',
            metadata: { isSummary: true, isCategorizationApproval: true }
        });

        if (isQBConnected) {
            // Send QuickBooks Posting card
            await RequisitionMessageService.createMessage({
                requisitionId: id,
                userId: user_id,
                content: 'Post this transaction to QuickBooks?',
                type: 'SYSTEM',
                metadata: { stage: 'QUICKBOOKS_POSTING' }
            });
        } else {
            // Send final completion message
            await RequisitionMessageService.createMessage({
                requisitionId: id,
                userId: user_id,
                content: 'Transaction has been fully categorized. Since QuickBooks is not connected, this requisition is now marked as COMPLETED.',
                type: 'SYSTEM',
                metadata: { stage: 'COMPLETED' }
            });
        }

        res.json({ message: 'Categorization approved' });
    } catch (error: any) {
        console.error('Error approving categorization:', error);
        res.status(500).json({ error: 'Failed to approve categorization', details: error.message });
    }
};

export const retriggerAICategorization = async (req: AuthRequest, res: Response): Promise<any> => {
    try {
        const { id } = req.params;
        const organization_id = (req as any).user.organization_id;
        const user_id = (req as any).user.id;

        // Simply call the helper
        await triggerAIReview(id, organization_id, user_id);

        res.json({ message: 'AI Categorization re-triggered successfully' });
    } catch (error: any) {
        console.error('Error re-triggering AI categorization:', error);
        res.status(500).json({ error: 'Failed to re-trigger AI categorization', details: error.message });
    }
};

export const postToQuickBooks = async (req: AuthRequest, res: Response): Promise<any> => {
    try {
        const { id } = req.params;
        const { payment_account_id, payment_account_name } = req.body;
        const organization_id = (req as any).user.organization_id;
        const user_id = (req as any).user.id;

        const { data: items } = await supabase
            .from('line_items')
            .select('*')
            .eq('requisition_id', id);

        if (!items || items.length === 0) throw new Error("No items to post");

        // Already in QuickBooks? Don't post again — just make sure MoneyWise shows it as posted
        // (self-heals a requisition whose ACCOUNTED state was lost, instead of duplicating it).
        const { data: existing } = await supabase
            .from('requisitions')
            .select('status, qb_expense_id, qb_sync_status')
            .eq('id', id)
            .eq('organization_id', organization_id)
            .maybeSingle();

        if (existing?.qb_expense_id && existing.qb_sync_status === 'SUCCESS') {
            if (existing.status !== 'ACCOUNTED') {
                const healedAt = new Date().toISOString();
                await supabase.from('requisitions').update({
                    status: 'ACCOUNTED',
                    accounted_at: healedAt,
                    updated_at: healedAt
                } as any).eq('id', id);
            }
            return res.json({ message: 'Already posted to QuickBooks', qb_expense_id: existing.qb_expense_id, alreadyPosted: true });
        }

        const qbResult = await QuickBooksService.createExpense(
            id, user_id, organization_id, payment_account_id, payment_account_name
        );

        if (!qbResult.success) {
            const errorMsg = (qbResult as any).friendlyError
                || (typeof qbResult.error === 'object'
                    ? (qbResult.error?.Fault?.Error?.[0]?.Detail || qbResult.error?.Fault?.Error?.[0]?.Message || JSON.stringify(qbResult.error))
                    : String(qbResult.error));
            throw new Error(errorMsg);
        }

        const now = new Date().toISOString();
        await supabase.from('requisitions').update({ 
            status: 'ACCOUNTED',
            accounted_at: now,
            updated_at: now
        } as any).eq('id', id);

        // Calculate and save Audit Score
        try {
            await AuditService.calculateAuditScore(id);
        } catch (auditErr) {
            console.error('[Audit] Score calculation failed post-QB:', auditErr);
        }

        // Send Success message
        await RequisitionMessageService.createMessage({
            requisitionId: id,
            userId: user_id,
            content: 'Successfully posted to QuickBooks',
            type: 'SYSTEM',
            metadata: { stage: 'POSTED_SUCCESS', qbExpenseId: qbResult.qbId }
        });

        res.json({ message: 'Success', qb_expense_id: qbResult.qbId });
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
};

/**
 * Update a single line item's account_id
 */
export const updateLineItemAccount = async (req: AuthRequest, res: Response): Promise<any> => {
    try {
        const { itemId } = req.params;
        const { accountId } = req.body;
        const userOrgId = (req as any).user?.organization_id;

        if (!itemId || !accountId) {
            return res.status(400).json({ error: 'itemId and accountId are required' });
        }

        // The line item and the account must both belong to the caller's organization.
        const { data: li } = await supabase
            .from('line_items')
            .select('description, requisition_id, requisition:requisitions!inner(organization_id)')
            .eq('id', itemId)
            .maybeSingle();
        const orgId = (li?.requisition as any)?.organization_id;
        if (!li || !orgId || (userOrgId && orgId !== userOrgId)) return res.status(404).json({ error: 'Line item not found' });
        const { data: acct } = await supabase.from('accounts').select('id, code, name, qb_account_id').eq('id', accountId).eq('organization_id', orgId).maybeSingle();
        if (!acct) return res.status(400).json({ error: 'That account is not in your chart of accounts' });

        const { error } = await supabase
            .from('line_items')
            .update({ account_id: accountId, qb_account_id: (acct as any).qb_account_id || null, qb_account_name: (acct as any).name || null, updated_at: new Date().toISOString() })
            .eq('id', itemId);

        if (error) throw error;

        // LEARNING: an inline single-item correction is an authoritative signal —
        // teach org memory immediately so this description auto-fills next time.
        if (li?.description && orgId) {
            memoryService.learn({
                organizationId: orgId,
                description: li.description,
                accountId,
                authoritative: true,
                source: 'inline_correction'
            }).catch(err => console.error('[AI Learning] inline correction learn failed:', err));
        }

        // Re-post the GL so the edit reaches the reports immediately (awaited: the caller refreshes reports next).
        if (li?.requisition_id) {
            await ledgerService.repostForRequisition(li.requisition_id)
                .catch(err => console.error(`[Ledger] repost after inline account correction failed for req ${li.requisition_id}:`, err?.message));

            // Keep the categorisation card in step with the edit.
            try {
                const { data: msg } = await supabase.from('requisition_messages').select('id, metadata')
                    .eq('requisition_id', li.requisition_id).contains('metadata', { stage: 'AI_REVIEW' })
                    .order('created_at', { ascending: false }).limit(1).maybeSingle();
                const items = (msg?.metadata as any)?.items;
                if (msg && Array.isArray(items)) {
                    const next = items.map((it: any) => it.id === itemId
                        ? { ...it, account_id: accountId, category_code: (acct as any).code, category_name: (acct as any).name, is_manual: true, confidence: 1, created_account: false, reasoning: 'Changed by you.' }
                        : it);
                    await RequisitionMessageService.updateMessage((msg as any).id, { metadata: { ...(msg.metadata as any), items: next } } as any);
                }
            } catch (e: any) { console.warn('[updateLineItemAccount] could not refresh the categorisation card:', e?.message); }
        }

        res.json({ success: true });
    } catch (error: any) {
        console.error('Error updating line item account:', error);
        res.status(500).json({ error: 'Failed to update line item account', details: error.message });
    }
};

/**
 * Update line item details (for correcting verification details on payroll items)
 */
export const updateLineItemDetails = async (req: any, res: any): Promise<any> => {
    try {
        const { itemId } = req.params;
        const { recipient_account, recipient_bank_code, payment_method, employee_name } = req.body;
        
        // 1. Fetch line item and requisition to check authorization context
        const { data: lineItem, error: lineError } = await supabase
            .from('line_items')
            .select('*, requisitions(organization_id)')
            .eq('id', itemId)
            .single();
            
        if (lineError || !lineItem) {
            return res.status(404).json({ error: 'Line item not found' });
        }
        
        const requisition = (lineItem as any).requisitions;
        const organization_id = requisition.organization_id;
        
        // 2. Fetch organization context for Lenco keys
        const { data: orgData } = await supabase
            .from('organizations')
            .select('lenco_secret_key, payment_test_mode')
            .eq('id', organization_id)
            .single();
            
        const secretKey = orgData?.lenco_secret_key;
        const testMode = orgData?.payment_test_mode || false;
        
        let verified_name = null;
        let is_valid = true;
        let error_message = null;
        
        let targetPaymentMethod = payment_method || lineItem.payment_method;
        let targetAccount = recipient_account || lineItem.recipient_account;
        let targetBankCode = recipient_bank_code || lineItem.recipient_bank_code;
        const targetEmpName = employee_name || lineItem.employee_name;
        
        if (targetPaymentMethod === 'MOBILE_MONEY' || targetPaymentMethod === 'BANK') {
            if (testMode) {
                verified_name = `Test Verified: ${targetEmpName || 'Employee'}`;
                is_valid = true;
                error_message = null;
            } else if (!secretKey) {
                verified_name = null;
                is_valid = false;
                error_message = 'Lenco API key not configured for organization';
            } else {
                try {
                    if (targetPaymentMethod === 'MOBILE_MONEY') {
                        const normPhone = LencoService.normalizePhoneNumber(targetAccount || '');
                        const operator = LencoService.resolveMobileOperator(normPhone);
                        if (!operator) {
                            verified_name = null;
                            is_valid = false;
                            error_message = 'Invalid mobile money number or operator';
                        } else {
                            targetAccount = normPhone;
                            const resolution = await LencoService.resolveMobileMoney(normPhone, operator.toUpperCase(), secretKey);
                            verified_name = resolution.accountName;
                            is_valid = true;
                            error_message = null;
                        }
                    } else {
                        const bankId = await LencoService.findBankId(targetBankCode || '', secretKey);
                        targetBankCode = bankId;
                        const resolution = await LencoService.resolveBankAccount(targetAccount || '', bankId, secretKey);
                        verified_name = resolution.accountName;
                        is_valid = true;
                        error_message = null;
                    }
                } catch (err: any) {
                    verified_name = null;
                    is_valid = false;
                    error_message = err.message || 'Verification failed';
                }
            }
        } else {
            verified_name = null;
            is_valid = false;
            error_message = 'Unsupported payment method';
        }
        
        // 3. Update the line item in DB
        const updateData: any = {
            payment_method: targetPaymentMethod,
            recipient_account: targetAccount,
            recipient_bank_code: targetBankCode,
            verified_name,
            is_valid,
            error_message
        };
        
        if (employee_name) {
            updateData.employee_name = employee_name;
        }
        
        const { data: updatedItem, error: updateError } = await supabase
            .from('line_items')
            .update(updateData)
            .eq('id', itemId)
            .select()
            .single();
            
        if (updateError) {
            console.error('Error updating line item details:', updateError);
            return res.status(500).json({ error: 'Failed to update line item details', details: updateError.message });
        }
        
        res.json(updatedItem);
    } catch (error: any) {
        console.error('Error in updateLineItemDetails:', error);
        res.status(500).json({ error: 'Internal server error', details: error.message });
    }
};

/**
 * AI Receipt Scanning & Allocation
 */
export const scanReceipts = async (req: any, res: any): Promise<any> => {
    try {
        const { id } = req.params;
        const { imageUrls } = req.body; // Array of storage paths or URLs
        const userId = (req as any).user.id;
        const organizationId = (req as any).user.organization_id;

        if (!imageUrls || !Array.isArray(imageUrls) || imageUrls.length === 0) {
            return res.status(400).json({ error: 'No receipt images provided' });
        }

        console.log(`[Scan Receipts] Processing ${imageUrls.length} receipts for Req ${id}`);

        // 1. Fetch current line items for matching
        const { data: lineItems } = await supabase
            .from('line_items')
            .select('*')
            .eq('requisition_id', id);

        if (!lineItems || lineItems.length === 0) {
            return res.status(400).json({ error: 'No line items found for this requisition' });
        }

        const allExtractedItems: any[] = [];
        const processedReceipts = [];
        const processingErrors: string[] = [];

        // 2. Process each receipt
        for (const imageUrl of imageUrls) {
            try {
                // Strip "receipts/" prefix if present for storage calls
                const storagePath = imageUrl.startsWith('receipts/') 
                    ? imageUrl.substring(9) 
                    : imageUrl;

                console.log(`[Scan Receipts] Downloading from storage: ${storagePath}`);

                // 2. Download directly from storage to avoid public URL issues
                const { data: fileData, error: downloadError } = await supabase.storage
                    .from('receipts')
                    .download(storagePath);

                if (downloadError) {
                    throw new Error(`Failed to download receipt from storage: ${downloadError.message}`);
                }

                // Convert to Buffer
                const buffer = Buffer.from(await fileData.arrayBuffer());

                // OCR Analysis
                const ocrData = await ocrService.analyzeReceipt(undefined, buffer);
                
                if (ocrData.error) {
                    throw new Error(ocrData.error);
                }

                // If AI found the total but no line items (common for simple receipts like toll/fuel),
                // synthesize a line item to ensure matching and UI rendering works correctly.
                if ((!ocrData.line_items || ocrData.line_items.length === 0) && ocrData.total_amount) {
                    console.log(`[Scan Receipts] Synthesizing line item for simple receipt: ${ocrData.vendor}`);
                    ocrData.line_items = [{
                        description: `Charge from ${ocrData.vendor || 'Vendor'}`,
                        quantity: 1,
                        unit_price: ocrData.total_amount,
                        total: ocrData.total_amount,
                        zmw_total: ocrData.zmw_equivalent ?? null
                    }];
                }

                // Check if receipt already exists for this requisition and file_url
                const { data: existingReceipt } = await supabase
                    .from('receipts')
                    .select('id')
                    .eq('requisition_id', id)
                    .eq('file_url', imageUrl)
                    .maybeSingle();

                let savedReceipt;
                if (existingReceipt) {
                    // Update existing
                    const { data: updated, error: updateError } = await supabase
                        .from('receipts')
                        .update({
                            ocr_data: ocrData,
                            ocr_text: ocrData.raw_text || ''
                        })
                        .eq('id', existingReceipt.id)
                        .select()
                        .single();
                        
                    if (updateError) throw new Error(`Update receipt failed: ${updateError.message}`);
                    savedReceipt = updated;
                } else {
                    // Insert new
                    const { data: inserted, error: insertError } = await supabase
                        .from('receipts')
                        .insert({
                            requisition_id: id,
                            file_url: imageUrl,
                            ocr_data: ocrData,
                            ocr_text: ocrData.raw_text || '',
                            uploaded_by: userId
                        })
                        .select()
                        .single();
                        
                    if (insertError) throw new Error(`Insert receipt failed: ${insertError.message}`);
                    savedReceipt = inserted;
                }

                processedReceipts.push(savedReceipt);

                // Prepare items for matching - tag them with their source receipt ID
                if (ocrData.line_items) {
                    // Requisition amounts are ZMW, so match and record in ZMW; the
                    // printed currency amount rides along for display and audit.
                    const isForeign = !!ocrData.currency && ocrData.currency !== 'ZMW';
                    const enrichedItems = ocrData.line_items.map((li: any) => ({
                        description: li.description,
                        quantity: li.quantity,
                        total: isForeign && li.zmw_total != null ? li.zmw_total : li.total,
                        original_total: li.total,
                        original_currency: ocrData.currency || 'ZMW',
                        source_receipt_id: savedReceipt.id,
                        source_receipt_vendor: ocrData.vendor || 'Unknown Vendor',
                        source_receipt_total: isForeign && ocrData.zmw_equivalent != null ? ocrData.zmw_equivalent : ocrData.total_amount
                    }));
                    allExtractedItems.push(...enrichedItems);
                }
            } catch (err: any) {
                console.error(`[Scan Receipts] Individual receipt processing failed: ${imageUrl}`, err.message);
                processingErrors.push(`${imageUrl}: ${err.message}`);
            }
        }

        if (allExtractedItems.length === 0) {
            console.log('[Scan Receipts] No line items extracted.');
            
            // If we had errors and no success at all, return error
            if (processingErrors.length > 0 && processedReceipts.length === 0) {
                return res.status(400).json({ 
                    error: 'AI could not process any receipts.', 
                    details: processingErrors.join('; ') 
                });
            }

            return res.status(200).json({ 
                success: true,
                message: 'Receipts processed, but AI could not extract specific line items.',
                receipts: processedReceipts,
                matches: []
            });
        }

        // 3. Match extracted items to requested line items
        console.log(`[Scan Receipts] Matching ${allExtractedItems.length} extracted items with ${lineItems.length} requisition items...`);
        
        // Include both estimated and actual amounts for better matching context
        const requestedItemsContext = lineItems.map(i => ({
            id: i.id,
            description: i.description,
            amount: i.estimated_amount,
            current_actual_amount: i.actual_amount
        }));

        let matchResult;
        try {
            matchResult = await ocrService.matchExtractedItems(requestedItemsContext, allExtractedItems);
        } catch (matchErr: any) {
            console.error('[Scan Receipts] AI Matching failed:', matchErr.message);
            // Fallback: return success with processed receipts but no matches
            return res.status(200).json({
                success: true,
                message: `Receipts processed, but AI matching failed: ${matchErr.message}`,
                receipts: processedReceipts,
                matches: [],
                errors: processingErrors
            });
        }

        if (matchResult && matchResult.matches) {
            // 4. Update database with findings. Attach the currency details from the
            // receipt so the UI can show "USD 20.00 @ 26.10" next to the kwacha figure.
            const receiptById = new Map(processedReceipts.map((r: any) => [r.id, r]));
            const updatePromises = matchResult.matches.map((match: any) => {
                const ocr = receiptById.get(match.source_receipt_id)?.ocr_data;
                if (ocr?.currency && ocr.currency !== 'ZMW' && ocr.exchange_rate) {
                    match.currency = ocr.currency;
                    match.exchange_rate = ocr.exchange_rate;
                    match.exchange_rate_source = ocr.exchange_rate_source ?? null;
                    match.original_amount = match.extracted_amount != null
                        ? Math.round((Number(match.extracted_amount) / ocr.exchange_rate) * 100) / 100
                        : null;
                }
                return supabase
                    .from('line_items')
                    .update({
                        ai_extracted_amount: match.extracted_amount,
                        receipt_ocr_data: match, // Store the match details
                        receipt_ocr_status: 'DONE',
                        updated_at: new Date().toISOString()
                    })
                    .eq('id', match.requested_item_id);
            });

            await Promise.all(updatePromises);
        }

        res.json({
            message: 'Receipts processed and items allocated successfully',
            receipts: processedReceipts,
            matches: matchResult?.matches || [],
            unmatched_extracted: matchResult?.unmatched_extracted || [],
            unmatched_requested_ids: matchResult?.unmatched_requested_ids || []
        });

    } catch (error: any) {
        console.error('[Scan Receipts] Critical error:', error);
        res.status(500).json({ error: 'AI Receipt Scanning failed', details: error.message });
    }
};

export const deleteReceipt = async (req: any, res: any): Promise<any> => {
    try {
        const { id, receiptId } = req.params;

        // 1. Fetch receipt to get file_url
        const { data: receipt, error: fetchError } = await supabase
            .from('receipts')
            .select('file_url')
            .eq('id', receiptId)
            .eq('requisition_id', id)
            .single();

        if (fetchError || !receipt) {
            return res.status(404).json({ error: 'Receipt not found' });
        }

        // 2. Delete from Storage
        const storagePath = receipt.file_url.startsWith('receipts/') 
            ? receipt.file_url.substring(9) 
            : receipt.file_url;

        const { error: storageError } = await supabase.storage
            .from('receipts')
            .remove([storagePath]);

        if (storageError) {
            console.error('[Delete Receipt] Storage removal failed:', storageError);
        }

        // 3. Delete from Database
        const { error: dbError } = await supabase
            .from('receipts')
            .delete()
            .eq('id', receiptId);

        if (dbError) throw dbError;

        res.json({ message: 'Receipt deleted successfully' });
    } catch (error: any) {
        console.error('[Delete Receipt] Error:', error);
        res.status(500).json({ error: 'Failed to delete receipt', details: error.message });
    }
};

export const deleteRequisitionMessage = async (req: any, res: any): Promise<any> => {
    try {
        const { id, messageId } = req.params;
        const user_id = (req as any).user.id;

        // Fetch message to check permissions
        const { data: message, error: fetchError } = await supabase
            .from('requisition_messages')
            .select('*')
            .eq('id', messageId)
            .eq('requisition_id', id)
            .single();

        if (fetchError || !message) {
            return res.status(404).json({ error: 'Message not found' });
        }

        // Allow deletion if:
        // 1. It's the user's own message
        // 2. It's a REPAIRED system message (Undo)
        const isRepaired = message.metadata?.isRepaired;
        const isOwner = message.user_id === user_id;

        if (!isOwner && !isRepaired) {
            return res.status(403).json({ error: 'Unauthorized to delete this message' });
        }

        const { error: deleteError } = await supabase
            .from('requisition_messages')
            .delete()
            .eq('id', messageId);

        if (deleteError) throw deleteError;

        res.json({ message: 'Message deleted successfully' });
    } catch (error: any) {
        console.error('[Delete Message] Error:', error);
        res.status(500).json({ error: 'Failed to delete message', details: error.message });
    }
};

export const revertToDraft = async (req: AuthRequest, res: Response): Promise<any> => {
    try {
        const { id } = req.params;
        const user_id = (req as any).user.id;

        // 1. Fetch requisition with disbursements
        const { data: requisition, error: fetchError } = await supabase
            .from('requisitions')
            .select('*, disbursements(id)')
            .eq('id', id)
            .single();

        if (fetchError || !requisition) {
            return res.status(404).json({ error: 'Requisition not found' });
        }

        // 2. Verify state: only AUTHORISED or REJECTED can be reverted
        const reversibleStatuses = ['AUTHORISED', 'REJECTED'];
        if (!reversibleStatuses.includes(requisition.status)) {
            return res.status(400).json({ 
                error: 'Invalid status for reversion', 
                message: `Only requisitions with status ${reversibleStatuses.join(' or ')} can be reverted to draft.` 
            });
        }

        // 3. Verify no disbursements have been made
        if (requisition.disbursements && requisition.disbursements.length > 0) {
            return res.status(400).json({ 
                error: 'Cannot revert requisition', 
                message: 'This requisition has already been processed for disbursement and cannot be reverted to draft.' 
            });
        }

        // 4. Update status back to DRAFT
        const { error: updateError } = await supabase
            .from('requisitions')
            .update({ 
                status: 'DRAFT',
                updated_at: new Date().toISOString()
            })
            .eq('id', id);

        if (updateError) throw updateError;

        // 5. Remove now-irrelevant lifecycle messages from later stages (e.g. the
        // "How would you like to disburse?" prompt) so the reverted thread isn't
        // cluttered with cards that no longer apply.
        await RequisitionMessageService.pruneMessagesAfterStage(id, 'APPROVAL');

        // Also remove the "Approved"/"Rejected" action bubbles so the reverted
        // thread reflects a fresh, pre-approval state. Match the metadata marker
        // (new messages) and the exact action text (legacy messages without it).
        await supabase
            .from('requisition_messages')
            .delete()
            .eq('requisition_id', id)
            .contains('metadata', { isApprovalAction: true });
        await supabase
            .from('requisition_messages')
            .delete()
            .eq('requisition_id', id)
            .eq('message_type', 'CHAT')
            .in('content', ['Approved', 'Rejected']);

        // 6. Log the event
        await RequisitionMessageService.createMessage({
            requisitionId: id,
            userId: user_id,
            content: 'Requisition reverted to DRAFT and is now editable again.',
            type: 'SYSTEM',
            metadata: { action: 'REVERT_TO_DRAFT' }
        });

        res.json({ message: 'Requisition reverted to draft successfully' });
    } catch (error: any) {
        console.error('Error reverting requisition to draft:', error);
        res.status(500).json({ error: 'Failed to revert requisition to draft', details: error.message });
    }
};

export const getAuditReport = async (req: any, res: any): Promise<any> => {
    try {
        const organizationId = req.user.organization_id;
        const { startDate, endDate } = req.query;

        let query = supabase
            .from('requisitions')
            .select(`
                id,
                reference_number,
                description,
                estimated_total,
                status,
                audit_score,
                audit_score_breakdown,
                created_at,
                accounted_at,
                requestor:users!requestor_id (name)
            `)
            .eq('organization_id', organizationId)
            .not('audit_score', 'is', null)
            .order('created_at', { ascending: false });

        if (startDate) query = query.gte('created_at', startDate);
        if (endDate) query = query.lte('created_at', endDate);

        const { data, error } = await query;

        if (error) throw error;

        // Calculate summary metrics
        const totalTransactions = data.length;
        const averageScore = totalTransactions > 0 
            ? data.reduce((acc, curr) => acc + Number(curr.audit_score || 0), 0) / totalTransactions 
            : 0;

        // Categorize transactions
        const categorized = data.map(req => {
            let rating: 'Bad' | 'Average' | 'Brilliant' = 'Average';
            const score = Number(req.audit_score || 0);
            
            if (score >= 85) rating = 'Brilliant';
            else if (score < 40) rating = 'Bad';
            
            return {
                ...req,
                rating,
                requestor_name: (req.requestor as any)?.name
            };
        });

        res.json({
            summary: {
                average_score: Math.round(averageScore),
                total_audited: totalTransactions
            },
            transactions: categorized
        });
    } catch (error: any) {
        console.error('[AuditReport] Error:', error);
        res.status(500).json({ error: 'Failed to fetch audit report' });
    }
};

export const backfillAuditScores = async (req: any, res: any): Promise<any> => {
    try {
        console.log('[Audit] Starting backfill of audit scores...');
        
        // 1. Find all ACCOUNTED requisitions that don't have a score yet
        // (Or we can re-calculate all of them to be sure)
        const { data: requisitions, error: fetchError } = await supabase
            .from('requisitions')
            .select('id')
            .eq('status', 'ACCOUNTED')
            .is('audit_score', null);

        if (fetchError) throw fetchError;

        if (!requisitions || requisitions.length === 0) {
            return res.json({ message: 'No requisitions found needing backfill.' });
        }

        console.log(`[Audit] Found ${requisitions.length} requisitions to backfill.`);

        let successCount = 0;
        let failCount = 0;

        for (const req of requisitions) {
            try {
                await AuditService.calculateAuditScore(req.id);
                successCount++;
            } catch (err) {
                console.error(`[Audit] Backfill failed for ${req.id}:`, err);
                failCount++;
            }
        }

        res.json({
            message: 'Backfill complete',
            total: requisitions.length,
            success: successCount,
            failed: failCount
        });
    } catch (error: any) {
        console.error('[AuditBackfill] Error:', error);
        res.status(500).json({ error: 'Failed to backfill audit scores' });
    }
};

/**
 * Deletes a requisition and everything hanging off it. Every step is error-checked and the requisition itself is deleted last: if a ledger
 * row failed to delete and the requisition went anyway, that row would survive as an invisible orphan (it once orphaned a K71,354.03 payroll
 * outflow). The caller has already decided this requisition may be deleted.
 */
async function removeRequisitionAndChildren(id: string): Promise<void> {
    const { data: relatedVouchers } = await supabase.from('vouchers').select('id').eq('requisition_id', id);
    if (relatedVouchers && relatedVouchers.length > 0) {
        const voucherIds = relatedVouchers.map((v: any) => v.id);
        await supabase.from('voucher_lines').delete().in('voucher_id', voucherIds);
        await supabase.from('vouchers').delete().in('id', voucherIds);
    }
    const steps: [string, () => PromiseLike<{ error: any }>][] = [
        ['requisition messages', () => supabase.from('requisition_messages').delete().eq('requisition_id', id)],
        ['disbursements', () => supabase.from('disbursements').delete().eq('requisition_id', id)],
        ['line items', () => supabase.from('line_items').delete().eq('requisition_id', id)],
        ['audit logs', () => supabase.from('audit_logs').delete().eq('entity_id', id)],
        ['cashbook entries', () => supabase.from('cashbook_entries').delete().eq('requisition_id', id)],
    ];
    for (const [what, run] of steps) {
        const { error } = await run();
        if (error) throw new Error(`Failed to delete ${what}: ${error.message}`);
    }
    const { error: deleteError } = await supabase.from('requisitions').delete().eq('id', id);
    if (deleteError) throw deleteError;
}

/**
 * POST /requisitions/batch/delete  { ids: string[] }  Admin only. Clears out several requests at once (test requests, mostly).
 * Allowed: anything a single delete allows (draft, pending approval, rejected, change submitted) and also an Authorised request that has
 * never been paid: no payout, no ledger entry. Anything else is skipped with the reason, and the rest still go.
 */
export const batchDeleteRequisitions = async (req: AuthRequest, res: Response): Promise<any> => {
    try {
        const user = (req as any).user;
        if (user.role !== 'ADMIN') return res.status(403).json({ error: 'Only an admin can delete several requests at once.' });
        const ids: string[] = Array.isArray(req.body?.ids) ? [...new Set<string>(req.body.ids.map(String))].slice(0, 200) : [];
        if (!ids.length) return res.status(400).json({ error: 'Choose at least one request.' });

        const { data: rows, error } = await supabase.from('requisitions').select('id, status, organization_id, description').in('id', ids);
        if (error) throw error;
        const byId = new Map<string, any>((rows ?? []).map((r: any) => [r.id, r]));
        const plainly = ['DRAFT', 'PENDING_APPROVAL', 'REJECTED', 'CHANGE_SUBMITTED'];

        let deleted = 0;
        const skipped: { id: string; description?: string; reason: string }[] = [];
        for (const id of ids) {
            const r = byId.get(id);
            if (!r || r.organization_id !== user.organization_id) { skipped.push({ id, reason: 'Not found.' }); continue; }
            if (!plainly.includes(r.status)) {
                if (r.status !== 'AUTHORISED') { skipped.push({ id, description: r.description, reason: `It is ${String(r.status).toLowerCase().replace(/_/g, ' ')}, so it can’t be deleted.` }); continue; }
                // Authorised: only if no money has been moved for it.
                const [{ count: payouts }, { count: entries }] = await Promise.all([
                    supabase.from('disbursements').select('id', { count: 'exact', head: true }).eq('requisition_id', id),
                    supabase.from('cashbook_entries').select('id', { count: 'exact', head: true }).eq('requisition_id', id),
                ]);
                if ((payouts ?? 0) > 0 || (entries ?? 0) > 0) { skipped.push({ id, description: r.description, reason: 'A payment has been started or recorded for it.' }); continue; }
            }
            try { await removeRequisitionAndChildren(id); deleted++; } catch (e: any) { skipped.push({ id, description: r.description, reason: e?.message || 'Could not delete it.' }); }
        }
        console.log(`[Batch Delete Requisitions] ${user.id} deleted ${deleted}, skipped ${skipped.length}`);
        res.json({ deleted, skipped });
    } catch (e: any) {
        console.error('[Batch Delete Requisitions] Error:', e);
        res.status(500).json({ error: 'Failed to delete the requests', details: e.message });
    }
};

export const deleteRequisition = async (req: AuthRequest, res: Response): Promise<any> => {
    try {
        const { id } = req.params;
        const userId = (req as any).user.id;
        const userRole = (req as any).user.role;

        // 1. Fetch requisition to verify permissions and status
        const { data: requisition, error: fetchError } = await supabase
            .from('requisitions')
            .select('id, requestor_id, status, organization_id')
            .eq('id', id)
            .single();

        if (fetchError || !requisition) {
            return res.status(404).json({ error: 'Requisition not found' });
        }

        // 2. Authorization check: Only the requestor or a privileged user (ADMIN, ACCOUNTANT, MANAGER) can delete it
        const isPrivileged = ['ADMIN', 'ACCOUNTANT', 'MANAGER'].includes(userRole);
        if (requisition.requestor_id !== userId && !isPrivileged) {
            return res.status(403).json({ error: 'Permission denied. Only the requestor, an admin, an accountant, or a manager can delete this requisition.' });
        }

        // 3. Status check: Only unapproved requisitions (draft, pending approval, rejected, returned) can be deleted
        const deletableStatuses = ['DRAFT', 'PENDING_APPROVAL', 'REJECTED', 'CHANGE_SUBMITTED'];
        if (!deletableStatuses.includes(requisition.status)) {
            return res.status(400).json({ error: `Cannot delete requisition. Only requisitions in status ${deletableStatuses.join(', ')} can be deleted.` });
        }

        console.log(`[Delete Requisition] Deleting requisition ${id}...`);
        await removeRequisitionAndChildren(id);

        console.log(`[Delete Requisition] Requisition ${id} deleted successfully.`);
        res.json({ success: true, message: 'Requisition deleted successfully' });
    } catch (error: any) {
        console.error('[Delete Requisition] Error:', error);
        res.status(500).json({ error: 'Failed to delete requisition', details: error.message });
    }
};

/**
 * Resolve the verified name of a disbursement recipient via the Lenco API.
 * Called by the frontend when recipient_name is missing from the disbursement record.
 * GET /requisitions/:id/resolve-recipient
 */
export const resolveRecipientName = async (req: any, res: Response): Promise<any> => {
    try {
        const { id } = req.params;
        const organization_id = req.user?.organization_id;
        if (!organization_id) return res.status(400).json({ error: 'Missing org context' });

        // Fetch the requisition's org key + disbursement details
        const { data: reqData, error: reqErr } = await supabase
            .from('requisitions')
            .select('organization_id, disbursements(recipient_account, recipient_bank_code, recipient_account_name)')
            .eq('id', id)
            .single();

        if (reqErr || !reqData) return res.status(404).json({ error: 'Requisition not found' });
        if (reqData.organization_id !== organization_id) return res.status(403).json({ error: 'Forbidden' });

        const disb = (reqData as any).disbursements?.[0];
        if (!disb) return res.status(404).json({ error: 'No disbursement found' });

        // If already stored, return immediately
        if (disb.recipient_account_name) {
            return res.json({ name: disb.recipient_account_name });
        }

        const account  = disb.recipient_account;
        const bankCode = disb.recipient_bank_code;
        if (!account || !bankCode) {
            return res.status(422).json({ error: 'Insufficient disbursement data to resolve name' });
        }

        // Get org's Lenco secret key
        const { data: org } = await supabase
            .from('organizations')
            .select('lenco_secret_key')
            .eq('id', organization_id)
            .single();
        const secretKey = org?.lenco_secret_key || undefined;

        // Determine mobile vs bank and resolve
        const operator = LencoService.resolveMobileOperator(account);
        let resolvedName: string | null = null;

        if (operator) {
            const result = await LencoService.resolveMobileMoney(account, operator, secretKey);
            resolvedName = result.accountName;
        } else {
            const result = await LencoService.resolveBankAccount(account, bankCode, secretKey);
            resolvedName = result.accountName;
        }

        // Persist for next time
        if (resolvedName) {
            await supabase
                .from('disbursements')
                .update({ recipient_account_name: resolvedName })
                .eq('id', disb.id);
        }

        res.json({ name: resolvedName || null });
    } catch (err: any) {
        console.error('[resolveRecipientName]', err?.message);
        res.status(500).json({ error: 'Failed to resolve recipient name', details: err?.message });
    }
};

/**
 * POST /requisitions/:id/loan-recovery — an admin acknowledges that (part of) a salary advance / staff loan has been paid back
 * outside payroll. Reduces the outstanding balance, settles the loan when nothing is left, and — when the borrower holds it in a
 * MoneyWise personal account — works the liability off in their books too.
 */
export const recordLoanRecovery = async (req: any, res: any): Promise<any> => {
    try {
        const { id } = req.params;
        const { amount, note } = req.body ?? {};
        const result = await employerLoanLedger.recordManualRecovery({
            requisitionId: id, organizationId: req.user.organization_id, userId: req.user.id, amount: Number(amount), note: typeof note === 'string' ? note : undefined,
        });
        res.json(result);
    } catch (error: any) {
        if (error instanceof LoanRecoveryError) return res.status(error.httpStatus).json({ error: error.message });
        console.error('[recordLoanRecovery]', error);
        res.status(500).json({ error: 'Could not record the recovery', details: error.message });
    }
};

/** GET /requisitions/:id/loan-balance — owed / recovered / outstanding for a salary advance or loan. */
export const getLoanBalance = async (req: any, res: any): Promise<any> => {
    try {
        const bal = await employerLoanLedger.getOutstanding(req.params.id);
        if (!bal || bal.organization_id !== req.user.organization_id) return res.status(404).json({ error: 'Loan or salary advance not found' });
        res.json({ owed: bal.owed, recovered: bal.recovered, outstanding: bal.outstanding, status: bal.status, type: bal.type });
    } catch (error: any) {
        res.status(500).json({ error: 'Could not load the balance', details: error.message });
    }
};

/** After a personal payment goes out: the account it was filed under, spending on it this month, and the budget left. */
export const getSendSummaryHandler = async (req: any, res: any): Promise<any> => {
    try {
        const summary = await getSendSummary(req.user.organization_id, req.user.id, String(req.params.id));
        res.json(summary);
    } catch (error: any) {
        if (error instanceof SendSummaryError) return res.status(error.httpStatus).json({ error: error.message });
        console.error('[SendSummary] failed:', error);
        res.status(500).json({ error: 'Could not load the payment summary.' });
    }
};

/** POST /requisitions/scan-invoice — scans an uploaded invoice, stores it, and returns extracted lines & metadata */
export const scanRequisitionInvoice = async (req: any, res: any): Promise<any> => {
    try {
        const { fileBase64, fileName } = req.body;
        const organization_id = req.user?.organization_id;
        const user_id = req.user?.id;
        if (!organization_id) {
            return res.status(400).json({ error: 'Organization context missing.' });
        }
        const scanned = await scanInvoice(organization_id, user_id, { fileBase64, fileName });
        res.json(scanned);
    } catch (error: any) {
        if (error instanceof InvoiceError) {
            return res.status(error.httpStatus).json({ error: error.message });
        }
        console.error('[scanRequisitionInvoice] Error:', error);
        res.status(500).json({ error: 'Failed to scan invoice', details: error.message });
    }
};

/** GET /requisitions/:id/invoice-url — returns a signed URL to view the attached invoice */
export const getRequisitionInvoiceUrl = async (req: any, res: any): Promise<any> => {
    try {
        const { id } = req.params;
        const organization_id = req.user?.organization_id;

        const { data: requisition, error } = await supabase
            .from('requisitions')
            .select('id, organization_id, invoice_url')
            .eq('id', id)
            .single();

        if (error || !requisition) {
            return res.status(404).json({ error: 'Requisition not found' });
        }

        if (requisition.organization_id !== organization_id) {
            return res.status(403).json({ error: 'Unauthorized to view this requisition invoice' });
        }

        if (!requisition.invoice_url) {
            return res.status(404).json({ error: 'No invoice attached to this requisition' });
        }

        const url = await signedInvoiceUrl(requisition.invoice_url, 3600);
        if (!url) {
            return res.status(404).json({ error: 'Could not generate invoice preview link' });
        }

        res.json({ url });
    } catch (error: any) {
        console.error('[getRequisitionInvoiceUrl] Error:', error);
        res.status(500).json({ error: 'Failed to get invoice url', details: error.message });
    }
};

