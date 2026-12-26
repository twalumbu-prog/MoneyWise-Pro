import { supabase } from '../lib/supabase';
import { actInOrganization } from './auth';

/**
 * Who may open or change a single request. The API reads with the service-role key, so nothing below this checks for us.
 *   - another company's request: 404, exactly as if it did not exist
 *   - a REQUESTOR (or someone with no role): only requests they raised, the same rule as the list (getRequisitions)
 *   - every other role: any request in the company
 * Someone who belongs to several companies may follow a link to a request in one they are not currently working in. The call
 * then runs in that company, with the role they hold there, never the role from the company they are in.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function mayUse(req: any, requisition: { organization_id: string; requestor_id: string | null } | null): Promise<boolean> {
    if (!requisition?.organization_id) return false;
    if (req.user.id === 'service-role-admin') return true;
    if (requisition.organization_id !== req.user.organization_id && !(await actInOrganization(req.user, requisition.organization_id))) return false;
    return (req.user.role || 'REQUESTOR') !== 'REQUESTOR' || requisition.requestor_id === req.user.id;
}

const guard = (param: string, missing: string, load: (id: string) => PromiseLike<{ data: any; error: any }>) => async (req: any, res: any, next: any) => {
    const id = req.params[param];
    if (!UUID.test(id)) return next(); // a named route such as /admin/all
    try {
        const { data, error } = await load(id);
        if (error) throw error;
        const requisition = data && 'requisitions' in data ? data.requisitions : data;
        if (!(await mayUse(req, requisition))) return res.status(404).json({ error: missing });
    } catch (err: any) {
        console.error('[requisitionAccess]', err?.message || err);
        return res.status(503).json({ error: 'Could not check access to this request. Please try again.' });
    }
    next();
};

export const requisitionAccess = guard('id', 'Requisition not found', id =>
    supabase.from('requisitions').select('organization_id, requestor_id').eq('id', id).maybeSingle());

export const lineItemAccess = guard('itemId', 'Line item not found', id =>
    supabase.from('line_items').select('requisitions!inner(organization_id, requestor_id)').eq('id', id).maybeSingle());

export const disbursementAccess = guard('id', 'Disbursement not found', id =>
    supabase.from('disbursements').select('requisitions!requisition_id(organization_id, requestor_id)').eq('id', id).maybeSingle());
