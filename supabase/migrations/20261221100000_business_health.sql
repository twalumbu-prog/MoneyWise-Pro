-- Customer success for business workspaces.
-- 1. bank_reconciliations: the outcome of each statement import (does the closing balance agree with the books?).
-- 2. The daily business health snapshot job (API: POST /cron/business-health). Several runs each morning because one
--    function call may not get through every business; each business is sent once a day.
-- Apply after the API with the /cron/business-health route is deployed.

CREATE TABLE IF NOT EXISTS public.bank_reconciliations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    external_wallet_id uuid NOT NULL REFERENCES public.external_wallets(id) ON DELETE CASCADE,
    statement_date date NOT NULL,
    statement_balance numeric(18, 2) NOT NULL,
    ledger_balance numeric(18, 2) NOT NULL,
    difference numeric(18, 2) NOT NULL,
    matched boolean NOT NULL,
    created_by uuid,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS bank_reconciliations_org_idx ON public.bank_reconciliations (organization_id, created_at DESC);
-- API (service role) only.
ALTER TABLE public.bank_reconciliations ENABLE ROW LEVEL SECURITY;

INSERT INTO public.internal_cron_jobs (job, path, schedule, timeout_ms, skip_if_running, expected_interval_seconds, active, note)
VALUES ('business-health', '/cron/business-health', '*/10 3-4 * * *', 55000, TRUE, 86400, TRUE,
        'Daily customer-success snapshot of each business, sent to PostHog')
ON CONFLICT (job) DO UPDATE SET path = EXCLUDED.path, schedule = EXCLUDED.schedule, timeout_ms = EXCLUDED.timeout_ms,
    expected_interval_seconds = EXCLUDED.expected_interval_seconds, note = EXCLUDED.note;

DO $$ BEGIN PERFORM cron.unschedule('internal:business-health'); EXCEPTION WHEN OTHERS THEN NULL; END $$;
SELECT cron.schedule('internal:business-health', '*/10 3-4 * * *', $$SELECT public.internal_cron_call('business-health')$$);
