-- One progress system. The mobile streaks built in 20261210/20261211 now live in the existing user_progress table (progress.service.ts),
-- which already owns the streak, XP, badges, points and fee credit. This adds freezes and action counts to it, carries over anything already
-- recorded, and drops the duplicate streak table. (20261211 also tried to create a "user_badges" table; that name already belongs to the
-- progress system, so that statement did nothing and the existing table is untouched.)
ALTER TABLE public.user_progress
    ADD COLUMN IF NOT EXISTS freezes INTEGER NOT NULL DEFAULT 1 CHECK (freezes BETWEEN 0 AND 2),
    -- How many of each action the person has done, e.g. {"LOG": 12, "SAVE": 3}. The action badges read from this.
    ADD COLUMN IF NOT EXISTS counts JSONB NOT NULL DEFAULT '{}'::jsonb;

-- Activity already recorded in the duplicate table (a day or more recent than the progress table knows) is added to the streak.
UPDATE public.user_progress p SET
    streak = CASE WHEN p.last_active = s.last_day - 1 THEN p.streak + 1 ELSE 1 END,
    best_streak = GREATEST(p.best_streak, CASE WHEN p.last_active = s.last_day - 1 THEN p.streak + 1 ELSE 1 END),
    active_days = p.active_days + 1,
    last_active = s.last_day,
    freezes = s.freezes,
    counts = s.counts
FROM public.user_streaks s
WHERE p.user_id = s.user_id AND (p.last_active IS NULL OR p.last_active < s.last_day);

INSERT INTO public.user_progress (user_id, streak, best_streak, active_days, last_active, freezes, counts)
SELECT s.user_id, s.current_streak, s.longest_streak, s.total_days, s.last_day, s.freezes, s.counts
FROM public.user_streaks s
WHERE NOT EXISTS (SELECT 1 FROM public.user_progress p WHERE p.user_id = s.user_id);

NOTIFY pgrst, 'reload schema';
