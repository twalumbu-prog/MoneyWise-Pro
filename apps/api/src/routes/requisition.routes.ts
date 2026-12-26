import { Router } from 'express';
import {
    createRequisition,
    getRequisitions,
    getRequisitionById,
    updateRequisition,
    getAllRequisitionsAdmin,
    updateRequisitionStatus,
    updateRequisitionExpenses,
    submitChange,
    confirmChange,
    markRequisitionRead,
    analyzeReceiptItem,
    getRequisitionMessages,
    sendRequisitionMessage,
    approveCategorization,
    retriggerAICategorization,
    postToQuickBooks,
    scanReceipts,
    deleteReceipt,
    deleteRequisitionMessage,
    updateLineItemAccount,
    revertToDraft,
    getAuditReport,
    backfillAuditScores,
    updateLineItemDetails,
    deleteRequisition,
    batchDeleteRequisitions,
    autoCompleteRequisition,
    sendAutoCategorizationReminder,
    resolveRecipientName,
    getMyAccountability,
    recordLoanRecovery,
    getSendSummaryHandler,
    getLoanBalance,
    scanRequisitionInvoice,
    markAllRequisitionsRead,
    getRequisitionInvoiceUrl,
} from '../controllers/requisition.controller';
import {
    disburseRequisition,
    autoAuthorizeAndDisburse,
    acknowledgeReceipt,
    getDisbursementHistory,
    updateDisbursement,
    analyzeDisbursementProof,
    verifyDisbursementStatus,
    disburseExcessRequisition,
    disbursePayrollRequisition,
    verifyPayrollDisbursements,
    pollProcessingDisbursements
} from '../controllers/disbursement.controller';
import { postVoucher } from '../controllers/accounting.controller';
import { requireAuth, requireRole } from '../middleware/auth';
import { requisitionAccess, lineItemAccess, disbursementAccess } from '../middleware/requisitionAccess';

const router = Router();

// Internal automation routes — protected by LENCO_SYNC_SECRET, NOT by requireAuth.
// These are called by the auto-complete-requisitions edge function via pg_cron.
router.post('/auto-reminder', sendAutoCategorizationReminder);
router.post('/:id/auto-complete', autoCompleteRequisition);
router.post('/poll-processing', pollProcessingDisbursements);

router.use(requireAuth);

// Every route on one request, line item or payout: right company, and requestors only their own (see requisitionAccess).
// Keep these above the routes, so a new /:id route is covered without having to remember it.
router.use('/disbursements/:id', disbursementAccess);
router.use('/items/:itemId', lineItemAccess);
router.use('/:id', requisitionAccess);

// Paying out, undoing an approval and posting to the books. The apps only offer these to the same roles.
const finance = requireRole(['ADMIN', 'ACCOUNTANT', 'CASHIER', 'MANAGER']);

// Admin/Accountant routes
router.get('/admin/all', getAllRequisitionsAdmin);
router.get('/accountability', getMyAccountability);
router.patch('/:id/status', updateRequisitionStatus);
router.post('/:id/revert-to-draft', finance, revertToDraft);
router.get('/reports/audit', getAuditReport);
router.post('/maintenance/backfill-audit', backfillAuditScores);

// Disbursement routes
router.get('/disbursements/history', finance, getDisbursementHistory);
router.post('/:id/disburse', finance, disburseRequisition);
router.post('/:id/auto-disburse', autoAuthorizeAndDisburse);
router.get('/:id/send-summary', getSendSummaryHandler);
router.post('/:id/disburse-payroll', finance, disbursePayrollRequisition);
router.post('/:id/loan-recovery', requireRole(['ADMIN', 'ACCOUNTANT']), recordLoanRecovery);
router.get('/:id/loan-balance', requireRole(['ADMIN', 'ACCOUNTANT', 'CASHIER', 'MANAGER']), getLoanBalance);
router.post('/:id/verify-payroll', requireRole(['ADMIN', 'ACCOUNTANT', 'CASHIER', 'MANAGER']), verifyPayrollDisbursements);
router.post('/:id/disburse-excess', finance, disburseExcessRequisition);
router.post('/:id/acknowledge', acknowledgeReceipt);
router.patch('/disbursements/:id', finance, updateDisbursement);
router.post('/disbursements/:id/analyze-proof', analyzeDisbursementProof);
router.get('/:id/verify-disbursement', verifyDisbursementStatus);

// Expense Tracking & Change Flow
router.put('/:id/expenses', updateRequisitionExpenses);
router.post('/:id/scan-receipts', scanReceipts);
router.post('/:id/items/:itemId/analyze-receipt', analyzeReceiptItem);
router.post('/:id/submit-change', submitChange);
router.post('/:id/confirm-change', confirmChange);
router.post('/:id/post-voucher', finance, postVoucher);
router.post('/:id/approve-categorization', approveCategorization);
router.post('/:id/retrigger-ai', retriggerAICategorization);
router.post('/:id/post-quickbooks', finance, postToQuickBooks);
router.delete('/:id/receipts/:receiptId', deleteReceipt);
router.patch('/items/:itemId/account', updateLineItemAccount);
router.patch('/items/:itemId/details', updateLineItemDetails);

// Message routes
router.get('/:id/messages', getRequisitionMessages);
router.post('/:id/messages', sendRequisitionMessage);
router.delete('/:id/messages/:messageId', deleteRequisitionMessage);

// Invoice routes
router.post('/scan-invoice', scanRequisitionInvoice);
router.get('/:id/invoice-url', getRequisitionInvoiceUrl);

// Standard routes
router.post('/', createRequisition);
router.post('/mark-all-read', markAllRequisitionsRead);
router.post('/:id/mark-read', markRequisitionRead);
router.get('/', getRequisitions);
router.get('/:id', getRequisitionById);
router.get('/:id/resolve-recipient', resolveRecipientName);
router.put('/:id', updateRequisition);
router.post('/batch/delete', batchDeleteRequisitions);
router.delete('/:id', deleteRequisition);

export default router;
