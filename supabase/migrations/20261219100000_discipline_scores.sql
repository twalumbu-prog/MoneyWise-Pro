-- Money discipline: the XP a finished month earned from budgets, the Grow plan and habits. One row per person per month, written once.
CREATE TABLE IF NOT EXISTS public.discipline_scores (
    user_id UUID NOT NULL,
    month TEXT NOT NULL CHECK (month ~ '^\d{4}-\d{2}$'),
    organization_id UUID NOT NULL,
    total_xp INTEGER NOT NULL CHECK (total_xp BETWEEN 0 AND 1300),
    detail JSONB NOT NULL,
    scored_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, month)
);
CREATE INDEX IF NOT EXISTS discipline_scores_scored_idx ON public.discipline_scores (scored_at);
ALTER TABLE public.discipline_scores ENABLE ROW LEVEL SECURITY;

NOTIFY pgrst, 'reload schema';
