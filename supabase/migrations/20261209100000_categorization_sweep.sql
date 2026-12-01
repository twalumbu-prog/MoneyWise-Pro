-- The nightly categorization sweep: every move it makes (or suggests) is logged, so it can be reviewed and undone.
CREATE TABLE IF NOT EXISTS public.categorization_sweep_log (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL,
    entry_id UUID NOT NULL,
    from_account_id UUID,
    to_account_id UUID NOT NULL,
    confidence NUMERIC,
    method TEXT,
    reasoning TEXT,
    -- APPLIED: moved automatically. REVIEW: suggested, waiting for the person. ACCEPTED / DISMISSED / REVERTED: the person's answer.
    status TEXT NOT NULL DEFAULT 'APPLIED' CHECK (status IN ('APPLIED', 'REVIEW', 'ACCEPTED', 'DISMISSED', 'REVERTED')),
    swept_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    resolved_at TIMESTAMPTZ
);
-- An entry is only ever looked at once: whatever happened to it (moved, suggested, undone, dismissed), the sweep leaves it alone after.
CREATE UNIQUE INDEX IF NOT EXISTS categorization_sweep_log_entry_uq ON public.categorization_sweep_log (entry_id);
CREATE INDEX IF NOT EXISTS categorization_sweep_log_org_idx ON public.categorization_sweep_log (organization_id, status, swept_at DESC);
ALTER TABLE public.categorization_sweep_log ENABLE ROW LEVEL SECURITY;

-- Every night at 03:00 Lusaka (01:00 UTC).
INSERT INTO public.internal_cron_jobs (job, path, schedule, timeout_ms, skip_if_running, expected_interval_seconds, active, note)
VALUES ('categorization-sweep', '/cron/categorization-sweep', '0 1 * * *', 55000, TRUE, 86400, TRUE, 'Re-checks Miscellaneous / Other / uncategorised entries in personal workspaces and moves the confident ones')
ON CONFLICT (job) DO NOTHING;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'cron') THEN
        PERFORM cron.schedule('internal:categorization-sweep', '0 1 * * *', 'SELECT public.internal_cron_call(''categorization-sweep'')');
    END IF;
END $$;

NOTIFY pgrst, 'reload schema';
