-- Weekly leagues, and one person with more than one sign-in counted once.
ALTER TABLE public.user_progress
    -- 0 Bronze, 1 Silver, 2 Gold, 3 Sapphire, 4 Diamond.
    ADD COLUMN IF NOT EXISTS league SMALLINT NOT NULL DEFAULT 0 CHECK (league BETWEEN 0 AND 4),
    ADD COLUMN IF NOT EXISTS best_league SMALLINT NOT NULL DEFAULT 0 CHECK (best_league BETWEEN 0 AND 4),
    -- The Monday of the last week this row was promoted or dropped for, so a rollover never applies twice.
    ADD COLUMN IF NOT EXISTS league_rolled_week DATE;

-- Accounts a person has proved are theirs (by entering, on one, a code made on the other). Rows sharing person_id are one person.
CREATE TABLE IF NOT EXISTS public.linked_accounts (
    user_id UUID PRIMARY KEY,
    person_id UUID NOT NULL,
    linked_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS linked_accounts_person_idx ON public.linked_accounts (person_id);
ALTER TABLE public.linked_accounts ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.account_link_codes (
    code TEXT PRIMARY KEY,
    user_id UUID NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ
);
ALTER TABLE public.account_link_codes ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS engagement_days_day_idx ON public.engagement_days (day);

-- Monday 00:05 Lusaka (Sunday 22:05 UTC): close the week's leagues.
INSERT INTO public.internal_cron_jobs (job, path, schedule, timeout_ms, skip_if_running, expected_interval_seconds, active, note)
VALUES ('league-rollover', '/cron/league-rollover', '5 22 * * 0', 55000, TRUE, 604800, TRUE, 'Weekly league promotion')
ON CONFLICT (job) DO NOTHING;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'cron') THEN
        PERFORM cron.schedule('internal:league-rollover', '5 22 * * 0', 'SELECT public.internal_cron_call(''league-rollover'')');
    END IF;
END $$;

NOTIFY pgrst, 'reload schema';
