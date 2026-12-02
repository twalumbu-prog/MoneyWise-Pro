-- The challenge path: ten quarters of five steps, walked one step at a time. A finished step pays bonus league XP.
CREATE TABLE IF NOT EXISTS public.user_quest (
    user_id UUID PRIMARY KEY,
    -- The step being worked on, counted from 0 across all quarters.
    step INTEGER NOT NULL DEFAULT 0,
    -- The person's totals when this step began: a step counts only what is done after it starts.
    base JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.user_quest ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.quest_rewards (
    user_id UUID NOT NULL,
    step INTEGER NOT NULL,
    xp INTEGER NOT NULL,
    day DATE NOT NULL,
    earned_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- Null until the app has shown the person their win.
    seen_at TIMESTAMPTZ,
    PRIMARY KEY (user_id, step)
);
CREATE INDEX IF NOT EXISTS quest_rewards_day_idx ON public.quest_rewards (day);
ALTER TABLE public.quest_rewards ENABLE ROW LEVEL SECURITY;

NOTIFY pgrst, 'reload schema';
