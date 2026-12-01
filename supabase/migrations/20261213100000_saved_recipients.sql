-- People you send money to: recents (recorded when a payment goes out) and favourites (the ones you star). Per person, per workspace.
CREATE TABLE IF NOT EXISTS public.saved_recipients (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL,
    organization_id UUID NOT NULL,
    -- MOBILE: a mobile money number. BANK: a bank account. MONEYWISE: another MoneyWise account.
    method TEXT NOT NULL CHECK (method IN ('MOBILE', 'BANK', 'MONEYWISE')),
    name TEXT,
    -- The mobile number (0977…), the bank account number, or the MoneyWise account id.
    account TEXT NOT NULL,
    -- The operator (AIRTEL / MTN / ZAMTEL) or the bank id; empty for MoneyWise.
    bank_code TEXT NOT NULL DEFAULT '',
    swift_code TEXT,
    holder_phone TEXT,
    -- MoneyWise recipients: how to find them again, and their account's own organisation.
    username TEXT,
    moneywise_id TEXT,
    target_organization_id UUID,
    logo_url TEXT,
    favorite BOOLEAN NOT NULL DEFAULT FALSE,
    use_count INTEGER NOT NULL DEFAULT 0,
    last_used_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS saved_recipients_uq ON public.saved_recipients (user_id, organization_id, method, account, bank_code);
CREATE INDEX IF NOT EXISTS saved_recipients_list_idx ON public.saved_recipients (user_id, organization_id, favorite, last_used_at DESC);
ALTER TABLE public.saved_recipients ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.saved_recipients FROM anon, authenticated;
GRANT ALL ON public.saved_recipients TO service_role;

NOTIFY pgrst, 'reload schema';
