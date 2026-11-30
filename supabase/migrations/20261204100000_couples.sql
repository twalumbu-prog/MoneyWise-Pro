-- Couples: two people connected, not merged. Each keeps their own private workspace; a Couple sits on top and shows only
-- what each person chooses to share. This first slice is the Couple itself (invite code, two members) and each member's
-- sharing level for their spending: HIDDEN (nothing), TOTALS (this month's totals only, no line items). A shared "Home"
-- workspace with full visibility comes next and reuses the existing workspaces, Debts, Schedules and Grow.
--
-- Access model matches the other API-only tables: RLS on, no policies.

CREATE TABLE IF NOT EXISTS public.couples (
    id          UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    invite_code TEXT NOT NULL UNIQUE,
    status      TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'ENDED')),
    created_by  UUID NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.couple_members (
    id              UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    couple_id       UUID NOT NULL REFERENCES public.couples(id) ON DELETE CASCADE,
    user_id         UUID NOT NULL,
    organization_id UUID NOT NULL,
    display_name    TEXT,
    share_level     TEXT NOT NULL DEFAULT 'HIDDEN' CHECK (share_level IN ('HIDDEN', 'TOTALS')),
    joined_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (couple_id, user_id),
    -- A person is in one Couple at a time.
    UNIQUE (user_id)
);
CREATE INDEX IF NOT EXISTS idx_couple_members_couple ON public.couple_members (couple_id);

ALTER TABLE public.couples ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.couple_members ENABLE ROW LEVEL SECURITY;

NOTIFY pgrst, 'reload schema';
