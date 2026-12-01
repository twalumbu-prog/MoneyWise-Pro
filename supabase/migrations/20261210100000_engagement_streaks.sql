-- Daily money check-in streaks. Days are Lusaka days (UTC+2). One row per person; one row per person per active day.
CREATE TABLE IF NOT EXISTS public.user_streaks (
    user_id UUID PRIMARY KEY,
    current_streak INTEGER NOT NULL DEFAULT 0,
    longest_streak INTEGER NOT NULL DEFAULT 0,
    total_days INTEGER NOT NULL DEFAULT 0,
    last_day DATE,
    -- A freeze covers one missed day, keeping the streak alive. One to start with, one more earned every 7 days, at most 2.
    freezes INTEGER NOT NULL DEFAULT 1 CHECK (freezes BETWEEN 0 AND 2),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.user_streaks ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.engagement_days (
    user_id UUID NOT NULL,
    day DATE NOT NULL,
    kinds TEXT[] NOT NULL DEFAULT '{}',
    actions INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (user_id, day)
);
ALTER TABLE public.engagement_days ENABLE ROW LEVEL SECURITY;

-- 18:00 Lusaka (16:00 UTC): a gentle reminder to anyone with a streak of 2 or more who hasn't checked in today.
INSERT INTO public.internal_cron_jobs (job, path, schedule, timeout_ms, skip_if_running, expected_interval_seconds, active, note)
VALUES ('streak-reminder', '/cron/streak-reminder', '0 16 * * *', 55000, TRUE, 86400, TRUE, 'Evening nudge to keep a streak going')
ON CONFLICT (job) DO NOTHING;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'cron') THEN
        PERFORM cron.schedule('internal:streak-reminder', '0 16 * * *', 'SELECT public.internal_cron_call(''streak-reminder'')');
    END IF;
END $$;

NOTIFY pgrst, 'reload schema';
