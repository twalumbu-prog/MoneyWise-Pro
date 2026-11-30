-- Couples: per-account sharing. Each person chooses, account by account, what their partner can see:
--   no row   = HIDDEN (the default; nothing shared)
--   TOTALS   = the account's balance and this month's money in / out, no line items
--   FULL     = TOTALS plus the account's recent transactions
-- account_key is 'W:<organization_wallets.id>' (a MoneyWise wallet) or 'E:<external_wallets.id>' (a bank, mobile money, cash...).
-- The member-level share_level on couple_members stays: it controls the monthly spending total.
--
-- Access model matches the other API-only tables: RLS on, no policies.

CREATE TABLE IF NOT EXISTS public.couple_account_shares (
    id          UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    couple_id   UUID NOT NULL REFERENCES public.couples(id) ON DELETE CASCADE,
    user_id     UUID NOT NULL,
    account_key TEXT NOT NULL,
    level       TEXT NOT NULL CHECK (level IN ('TOTALS', 'FULL')),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (couple_id, user_id, account_key)
);
CREATE INDEX IF NOT EXISTS idx_couple_account_shares_couple ON public.couple_account_shares (couple_id, user_id);

ALTER TABLE public.couple_account_shares ENABLE ROW LEVEL SECURITY;

NOTIFY pgrst, 'reload schema';
