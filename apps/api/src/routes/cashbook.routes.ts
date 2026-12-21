import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/auth';
import { sweepPendingDeposits } from '../services/collectionRecovery.service';
import { classifyRecentPersonalInflows, classifyOneEntry, classifyRecentSavingsEntries } from '../services/inflowClassifier.service';
import {
    getCashbookEntries,
    getCashBalance,
    getCashbookOverview,
    getCashbookSummary,
    reconcileCash,
    returnExcessCash,
    logCashInflow,
    recordManualSale,
    closeBook,
    classifyBulk,
    postEntryToQuickBooks,
    createQbAccount,
    updateEntryAccount,
    markPassThrough,
    getHeldMoney,
    getTransferOptions,
    markEntryTransfer,
    undoEntryTransfer,
    recordManualEntry,
    logWalletDepositIntent,
    narrateEntry,
    describeEntry,
    getWallets,
    createWallet,
    transferSubwalletFunds,
    transferCashToWallet,
    getExternalWallets,
    createExternalWallet,
    deleteExternalWallet,
    previewStatementImport,
    importStatement
} from '../controllers/cashbook.controller';

const router = Router();

// All cashbook routes require authentication
router.use(requireAuth);

// Get subwallets
router.get('/wallets', requireRole(['REQUESTOR', 'AUTHORISER', 'CASHIER', 'ACCOUNTANT', 'ADMIN']), getWallets);

// Create subwallet
router.post('/wallets', requireRole(['CASHIER', 'ACCOUNTANT', 'ADMIN']), createWallet);

// Transfer funds between subwallets
router.post('/wallets/transfer', requireRole(['CASHIER', 'ACCOUNTANT', 'ADMIN']), transferSubwalletFunds);

// Transfer from an external account (cash/mobile money/bank) into a MoneyWise wallet
router.post('/transfer-to-wallet', requireRole(['CASHIER', 'ACCOUNTANT', 'ADMIN']), transferCashToWallet);

// External wallets management
router.get('/external-wallets', requireRole(['REQUESTOR', 'AUTHORISER', 'CASHIER', 'ACCOUNTANT', 'ADMIN']), getExternalWallets);
router.post('/external-wallets', requireRole(['CASHIER', 'ACCOUNTANT', 'ADMIN']), createExternalWallet);
router.delete('/external-wallets/:id', requireRole(['ADMIN']), deleteExternalWallet);

// Bank statement import routes
router.post('/external-wallets/:id/import-preview', requireRole(['CASHIER', 'ACCOUNTANT', 'ADMIN']), previewStatementImport);
router.post('/external-wallets/:id/import-statement', requireRole(['CASHIER', 'ACCOUNTANT', 'ADMIN']), importStatement);

// Get cashbook entries (All roles can view for transparency)
router.get('/', requireRole(['REQUESTOR', 'AUTHORISER', 'CASHIER', 'ACCOUNTANT', 'ADMIN']), getCashbookEntries);

// Get current balance (All roles can view)
router.get('/balance', requireRole(['REQUESTOR', 'AUTHORISER', 'CASHIER', 'ACCOUNTANT', 'ADMIN']), getCashBalance);

// One-round-trip Wallet page payload: entries + balances + wallets + recent samples
router.get('/overview', requireRole(['REQUESTOR', 'AUTHORISER', 'CASHIER', 'ACCOUNTANT', 'ADMIN']), getCashbookOverview);

// Diagnostic route to check if post-to-qb is registered
router.get('/check-routes', (req, res) => {
    res.json({
        routes: (router as any).stack
            .filter((r: any) => r.route)
            .map((r: any) => ({
                path: r.route.path,
                methods: Object.keys(r.route.methods || {})
            }))
    });
});

// Get summary for date range (All management roles)
router.get('/summary', requireRole(['AUTHORISER', 'CASHIER', 'ACCOUNTANT', 'ADMIN']), getCashbookSummary);

// Reconcile cash (Cashier, Admin)
router.post('/reconcile', requireRole(['CASHIER', 'ADMIN']), reconcileCash);

// Return excess cash (Cashier, Admin)
router.post('/return', requireRole(['CASHIER', 'ADMIN']), returnExcessCash);

// Log cash inflow (Cashier, Accountant, Admin)
router.post('/inflow', requireRole(['CASHIER', 'ACCOUNTANT', 'ADMIN']), logCashInflow);

// Record a manual (cash / mobile money / bank) product sale (Requestor, Cashier, Accountant, Admin)
router.post('/manual-entry', requireRole(['REQUESTOR', 'CASHIER', 'ACCOUNTANT', 'ADMIN']), recordManualEntry);
router.post('/manual-sale', requireRole(['REQUESTOR', 'CASHIER', 'ACCOUNTANT', 'ADMIN']), recordManualSale);

// Log wallet deposit intent (Cashier, Accountant, Admin)
router.post('/wallet-deposit-intent', requireRole(['CASHIER', 'ACCOUNTANT', 'ADMIN']), logWalletDepositIntent);
// Pull-to-refresh: ask Lenco directly about this org's recent PENDING deposits and book the paid ones.
router.post('/settle-pending', async (req: any, res: any) => {
    const orgId = req.user?.organization_id;
    if (!orgId) return res.status(400).json({ error: 'User organization context missing' });
    try {
        // Pull-to-refresh: verify every recent pending deposit with Lenco — book the paid ones, drop the dead ones.
        const result = await sweepPendingDeposits(10_000, orgId, 0, { discardAfterMs: 3 * 60 * 1000, lookbackMs: 30 * 24 * 3600 * 1000 });
        // Personal accounts: catch up any deposit that landed uncategorised.
        const classified = (await classifyRecentPersonalInflows(orgId).catch(() => 0)) + (await classifyRecentSavingsEntries(orgId).catch(() => 0));
        res.json({ ...result, classified });
    } catch (error: any) {
        console.error('[Cashbook] settle-pending', error);
        res.status(500).json({ error: 'Could not check pending deposits' });
    }
});

// Close book (Cashier, Accountant, Admin)
router.post('/close', requireRole(['CASHIER', 'ACCOUNTANT', 'ADMIN']), closeBook);

// Bulk classify transactions (Cashier, Accountant, Admin)
router.post('/classify-bulk', requireRole(['CASHIER', 'ACCOUNTANT', 'ADMIN']), classifyBulk);

// Post to QuickBooks (Cashier, Accountant, Admin)
router.post('/post-to-qb', requireRole(['CASHIER', 'ACCOUNTANT', 'ADMIN']), postEntryToQuickBooks);

// Create a new QuickBooks account for an existing local chart-of-accounts row (Admin only)
router.post('/create-qb-account', requireRole(['ADMIN']), createQbAccount);

// Update entry account (Cashier, Accountant, Admin)
// "Auto Classify" on one entry (deposit or payment): AI picks from the org's own chart of accounts.
router.post('/:entryId/classify', requireRole(['CASHIER', 'ACCOUNTANT', 'ADMIN']), async (req: any, res: any) => {
    const orgId = req.user?.organization_id;
    if (!orgId) return res.status(400).json({ error: 'User organization context missing' });
    try {
        res.json(await classifyOneEntry(orgId, req.params.entryId));
    } catch (error: any) {
        console.error('[Cashbook] classify entry', error);
        res.status(500).json({ error: 'Could not classify this transaction' });
    }
});
router.patch('/:entryId/account', requireRole(['CASHIER', 'ACCOUNTANT', 'ADMIN']), updateEntryAccount);
router.get('/held-money', requireRole(['CASHIER', 'ACCOUNTANT', 'ADMIN']), getHeldMoney);
router.post('/:entryId/pass-through', requireRole(['CASHIER', 'ACCOUNTANT', 'ADMIN']), markPassThrough);
// Money moved between the organisation's own accounts
router.get('/:entryId/transfer-options', requireRole(['CASHIER', 'ACCOUNTANT', 'ADMIN']), getTransferOptions);
router.post('/:entryId/transfer', requireRole(['CASHIER', 'ACCOUNTANT', 'ADMIN']), markEntryTransfer);
router.delete('/:entryId/transfer', requireRole(['CASHIER', 'ACCOUNTANT', 'ADMIN']), undoEntryTransfer);

// Narrate entry (Cashier, Accountant, Admin)
// Only the wording (a note); the category and status stay as they are.
router.patch('/:entryId/description', requireRole(['CASHIER', 'ACCOUNTANT', 'ADMIN']), describeEntry);
router.patch('/:entryId/narrate', requireRole(['CASHIER', 'ACCOUNTANT', 'ADMIN']), narrateEntry);

export default router;
