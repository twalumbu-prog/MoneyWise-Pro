import { Router } from 'express';
import {
    autoCompleteSweep,
    healFeesCron,
    cronWatchdog,
    captureWorker,
    captureDigest,
    metaTokenHealth,
    captureRetention,
    importRefresh,
    fundFeeds,
    dailyReconCron,
    mtnPayoutsCron,
    trackingHealthCron,
    businessHealthCron,
    momoConfirmDigest,
    progressWeekly,
    progressDaily,
    nudgeEmails,
    inflowDigest,
    partnerNudges,
    categorizationSweep,
    streakReminder,
    friendStreaks,
    leagueRollover,
    qbTokenRenew,
} from '../controllers/cron.controller';

const router = Router();

// Internal scheduler entry points - secured inside each handler via LENCO_SYNC_SECRET (no requireAuth).
router.post('/auto-sweep', autoCompleteSweep);
router.post('/heal-fees', healFeesCron);
router.post('/watchdog', cronWatchdog);
router.post('/capture-worker', captureWorker);
router.post('/capture-digest', captureDigest);
router.post('/meta-token-health', metaTokenHealth);
router.post('/capture-retention', captureRetention);
router.post('/import-refresh', importRefresh);
router.post('/fund-feeds', fundFeeds);
router.post('/daily-recon', dailyReconCron);
router.post('/mtn-payouts', mtnPayoutsCron);
router.post('/tracking-health', trackingHealthCron);
router.post('/business-health', businessHealthCron);
router.post('/momo-confirm-digest', momoConfirmDigest);
router.post('/progress-weekly', progressWeekly);
router.post('/progress-daily', progressDaily);
router.post('/nudge-emails', nudgeEmails);
router.post('/inflow-digest', inflowDigest);
router.post('/partner-nudges', partnerNudges);
router.post('/categorization-sweep', categorizationSweep);
router.post('/streak-reminder', streakReminder);
router.post('/friend-streaks', friendStreaks);
router.post('/league-rollover', leagueRollover);
router.post('/qb-token-renew', qbTokenRenew);

export default router;
