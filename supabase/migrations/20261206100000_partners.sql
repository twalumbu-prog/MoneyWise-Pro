-- Accountability partners: the Couple tables now hold any one-to-one partnership. A person can have one Couple and any number of
-- friends, each its own row in public.couples, with its own sharing choices. Adds income sharing, a monthly check-in, and a
-- weekly nudge job for shared savings goals that have gone quiet.
--
-- Access model matches the other API-only tables: RLS on, no policies.

ALTER TABLE public.couples
    ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'COUPLE' CHECK (kind IN ('COUPLE', 'FRIEND'));

-- A person can now be in several partnerships (one Couple, many friends); the API keeps it to one Couple.
ALTER TABLE public.couple_members DROP CONSTRAINT IF EXISTS couple_members_user_id_key;
CREATE INDEX IF NOT EXISTS idx_couple_members_user ON public.couple_members (user_id);

ALTER TABLE public.couple_members
    ADD COLUMN IF NOT EXISTS income_level TEXT NOT NULL DEFAULT 'HIDDEN' CHECK (income_level IN ('HIDDEN', 'TOTALS'));

-- The monthly check-in: each person's answer for the month and the one thing they will do next.
CREATE TABLE IF NOT EXISTS public.couple_checkins (
    id         UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    couple_id  UUID NOT NULL REFERENCES public.couples(id) ON DELETE CASCADE,
    month      TEXT NOT NULL,
    user_id    UUID NOT NULL,
    response   TEXT NOT NULL CHECK (response IN ('AGREE', 'DISCUSS')),
    action     TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (couple_id, month, user_id)
);
ALTER TABLE public.couple_checkins ENABLE ROW LEVEL SECURITY;

-- Mondays 09:00 Lusaka (07:00 UTC): nudge partners about shared savings goals with no money added for three weeks.
INSERT INTO public.internal_cron_jobs (job, path, schedule, timeout_ms, skip_if_running, expected_interval_seconds, active, note)
VALUES ('partner-nudges', '/cron/partner-nudges', '0 7 * * 1', 55000, TRUE, 604800, TRUE, 'Gentle nudge to a partner about a quiet shared savings goal')
ON CONFLICT (job) DO NOTHING;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'cron') THEN
        PERFORM cron.schedule('internal:partner-nudges', '0 7 * * 1', 'SELECT public.internal_cron_call(''partner-nudges'')');
    END IF;
END $$;

NOTIFY pgrst, 'reload schema';
