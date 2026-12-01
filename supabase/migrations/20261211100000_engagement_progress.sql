-- Progress on top of streaks: XP and levels, badges, tiny-start challenges, and showing a streak to a partner (off until chosen).
ALTER TABLE public.user_streaks
    ADD COLUMN IF NOT EXISTS xp INTEGER NOT NULL DEFAULT 0,
    -- How many of each kind of action the person has ever done, e.g. {"LOG": 12, "SAVE": 3}. Badges read from this.
    ADD COLUMN IF NOT EXISTS counts JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.engagement_days
    ADD COLUMN IF NOT EXISTS xp INTEGER NOT NULL DEFAULT 0,
    -- The day's surprise bonus has been given (at most one a day).
    ADD COLUMN IF NOT EXISTS bonus_given BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS public.user_badges (
    user_id UUID NOT NULL,
    badge TEXT NOT NULL,
    earned_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, badge)
);
ALTER TABLE public.user_badges ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.user_challenges (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL,
    kind TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'DONE', 'ABANDONED')),
    goal_days INTEGER NOT NULL,
    days_done INTEGER NOT NULL DEFAULT 0,
    last_day DATE,
    started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    completed_at TIMESTAMPTZ
);
-- One active challenge of a kind at a time.
CREATE UNIQUE INDEX IF NOT EXISTS user_challenges_active_uq ON public.user_challenges (user_id, kind) WHERE status = 'ACTIVE';
ALTER TABLE public.user_challenges ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.couple_members
    ADD COLUMN IF NOT EXISTS streak_shared BOOLEAN NOT NULL DEFAULT FALSE;

NOTIFY pgrst, 'reload schema';
