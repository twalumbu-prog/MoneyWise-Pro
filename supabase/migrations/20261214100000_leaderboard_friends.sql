-- Streak leaderboard. Who can see a person on it: everyone (the default), only their partners and friends, or nobody.
-- The board shows a first name and last initial, a picture, a streak and a level. Never any money figure.
ALTER TABLE public.user_progress
    ADD COLUMN IF NOT EXISTS leaderboard_visibility TEXT NOT NULL DEFAULT 'EVERYONE' CHECK (leaderboard_visibility IN ('EVERYONE', 'FRIENDS', 'PRIVATE')),
    -- Set once the person has picked (or acknowledged) it, so the app stops showing the notice.
    ADD COLUMN IF NOT EXISTS leaderboard_choice_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS user_progress_streak_idx ON public.user_progress (streak DESC, best_streak DESC) WHERE streak > 0;

-- A nudge from one friend to another: at most one per pair per day.
CREATE TABLE IF NOT EXISTS public.friend_nudges (
    from_user UUID NOT NULL,
    to_user UUID NOT NULL,
    day DATE NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (from_user, to_user, day)
);
CREATE INDEX IF NOT EXISTS friend_nudges_to_idx ON public.friend_nudges (to_user, day);
ALTER TABLE public.friend_nudges ENABLE ROW LEVEL SECURITY;

-- 12:00 Lusaka (10:00 UTC): at most one friend update a week per person.
INSERT INTO public.internal_cron_jobs (job, path, schedule, timeout_ms, skip_if_running, expected_interval_seconds, active, note)
VALUES ('friend-streaks', '/cron/friend-streaks', '0 10 * * *', 55000, TRUE, 86400, TRUE, 'Weekly friend streak updates')
ON CONFLICT (job) DO NOTHING;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'cron') THEN
        PERFORM cron.schedule('internal:friend-streaks', '0 10 * * *', 'SELECT public.internal_cron_call(''friend-streaks'')');
    END IF;
END $$;

NOTIFY pgrst, 'reload schema';
