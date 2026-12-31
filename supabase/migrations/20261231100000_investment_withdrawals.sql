-- Requests to take money out of a fund. The investment company is emailed; it pays the investor directly, outside MoneyWise.
CREATE TABLE IF NOT EXISTS public.investment_withdrawals (
    id                       UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    investor_organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    investment_target_id     UUID NOT NULL REFERENCES public.investment_targets(id) ON DELETE CASCADE,
    fund_id                  UUID NOT NULL REFERENCES public.fund_products(id) ON DELETE CASCADE,
    user_id                  UUID NOT NULL,
    account_number           TEXT NOT NULL,
    amount                   NUMERIC(14,2) NOT NULL CHECK (amount > 0),
    everything               BOOLEAN NOT NULL DEFAULT false,
    -- The bank account registered with the company: { bankName, accountNumber, accountName }, or {} when MoneyWise doesn't hold it.
    payout                   JSONB NOT NULL DEFAULT '{}'::jsonb,
    -- PENDING until the money shows up in the investor's bank records (or they say it has).
    status                   TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'CONFIRMED', 'CANCELLED')),
    units_redeemed           NUMERIC(20,6),
    received_amount          NUMERIC(14,2),
    received_on              DATE,
    received_via             TEXT CHECK (received_via IN ('TRANSACTION', 'STATEMENT', 'MANUAL')),
    received_ref             UUID,
    received_account         TEXT,
    previous_account_id      UUID,
    -- Arrivals the investor said were something else; never matched again.
    rejected_refs            TEXT[] NOT NULL DEFAULT '{}',
    sent_to                  TEXT,
    created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at               TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- One open request per fund, so a double tap can't ask twice.
CREATE UNIQUE INDEX IF NOT EXISTS uq_investment_withdrawals_open
    ON public.investment_withdrawals (investor_organization_id, fund_id) WHERE status = 'PENDING';
-- One arrival confirms one withdrawal.
CREATE UNIQUE INDEX IF NOT EXISTS uq_investment_withdrawals_arrival ON public.investment_withdrawals (received_ref) WHERE received_ref IS NOT NULL;
ALTER TABLE public.investment_withdrawals ENABLE ROW LEVEL SECURITY;
