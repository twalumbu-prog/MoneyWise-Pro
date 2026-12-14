-- Business onboarding v2, phases 3–4: activation milestones, lifecycle messages, and the owner-approval rule.
--
-- onboarding_milestones: one row per (organization, key), written once. Keys:
--   store_shared, campaign_sent, activation_reached          — facts the Getting Started card can't read from other tables
--   msg:<name>[:<period>]                                     — a lifecycle message that was sent (so it is never sent twice)
-- organizations.owner_approval_above: spending requests above this amount need an ADMIN (the owner) to approve them.
-- Null means no rule. Set from onboarding's team step or Settings.

CREATE TABLE IF NOT EXISTS public.onboarding_milestones (
    organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    key             TEXT NOT NULL CHECK (char_length(key) BETWEEN 1 AND 80),
    data            JSONB,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (organization_id, key)
);

-- API (service role) only, like the rest of the app's tables.
ALTER TABLE public.onboarding_milestones ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "service_role_all_onboarding_milestones" ON public.onboarding_milestones;
CREATE POLICY "service_role_all_onboarding_milestones" ON public.onboarding_milestones
    FOR ALL TO service_role USING (true) WITH CHECK (true);

ALTER TABLE public.organizations
    ADD COLUMN IF NOT EXISTS owner_approval_above NUMERIC(14,2) CHECK (owner_approval_above IS NULL OR owner_approval_above > 0);
