import { investmentWithdrawalService, WithdrawalError } from '../services/investmentWithdrawal.service';

const fail = (res: any, e: any, what: string) => {
    if (e instanceof WithdrawalError) return res.status(e.httpStatus).json({ error: e.message });
    console.error(`[Withdraw] ${what} failed:`, e);
    res.status(500).json({ error: `Could not ${what}. Please try again.` });
};
const who = (req: any) => ({ orgId: req.user.organization_id, userId: req.user.id, userEmail: req.user.email ?? '' });

export const listWithdrawals = async (req: any, res: any): Promise<any> => {
    try { res.json(await investmentWithdrawalService.list(req.user.organization_id)); } catch (e) { fail(res, e, 'load your withdrawals'); }
};
export const requestWithdrawal = async (req: any, res: any): Promise<any> => {
    try { res.status(201).json(await investmentWithdrawalService.request({ ...who(req), body: req.body })); } catch (e) { fail(res, e, 'send the request'); }
};
export const closeWithdrawal = async (req: any, res: any): Promise<any> => {
    try { res.json(await investmentWithdrawalService.close({ ...who(req), id: String(req.params.id), action: (['CANCEL', 'REOPEN'].includes(req.body?.action) ? req.body.action : 'CONFIRM') })); } catch (e) { fail(res, e, 'update the request'); }
};
export const registeredPayout = async (req: any, res: any): Promise<any> => {
    try { res.json({ bank: await investmentWithdrawalService.payoutFor(req.user.organization_id, req.user.id, String(req.params.targetId)) }); } catch (e) { fail(res, e, 'load your bank account'); }
};
