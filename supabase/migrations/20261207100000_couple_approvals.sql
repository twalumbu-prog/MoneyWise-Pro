-- Couples / partners: a savings goal can be protected, so every withdrawal from it needs the partner's approval.
--
--   couple_protections  one row per protected goal: who owns it, which connection guards it. A goal has one guard.
--   couple_approvals    a request the partner approves or declines (from the push, the email link, or the app):
--                         WITHDRAW   take money out of a protected goal
--                         UNPROTECT  take the protection off a goal
--                         LEAVE      leave the connection while goals are protected
--                       A request expires 15 minutes after it is made; once approved it can be used once, within 15 minutes.
--
-- Access model matches the other API-only tables: RLS on, no policies.

CREATE TABLE IF NOT EXISTS public.couple_protections (
    id         UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    couple_id  UUID NOT NULL REFERENCES public.couples(id) ON DELETE CASCADE,
    user_id    UUID NOT NULL,
    goal_id    UUID NOT NULL REFERENCES public.savings_goals(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (goal_id)
);
CREATE INDEX IF NOT EXISTS idx_couple_protections_couple ON public.couple_protections (couple_id, user_id);

CREATE TABLE IF NOT EXISTS public.couple_approvals (
    id                    UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    couple_id             UUID NOT NULL REFERENCES public.couples(id) ON DELETE CASCADE,
    kind                  TEXT NOT NULL CHECK (kind IN ('WITHDRAW', 'UNPROTECT', 'LEAVE')),
    requester_id          UUID NOT NULL,
    approver_id           UUID NOT NULL,
    goal_id               UUID,
    amount                NUMERIC(15, 2),
    destination_wallet_id UUID,
    status                TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'DECLINED', 'USED')),
    expires_at            TIMESTAMPTZ NOT NULL,
    decided_at            TIMESTAMPTZ,
    created_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_couple_approvals_approver ON public.couple_approvals (approver_id, status);
CREATE INDEX IF NOT EXISTS idx_couple_approvals_requester ON public.couple_approvals (requester_id, status);

ALTER TABLE public.couple_protections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.couple_approvals ENABLE ROW LEVEL SECURITY;

NOTIFY pgrst, 'reload schema';
