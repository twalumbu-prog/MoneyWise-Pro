-- Smart Import: draft import sessions, the batches they post, and historical figures.
--
-- import_sessions   one uploaded file being reviewed: the grid read from it, the file map and every edit (state), the change log.
-- import_batches    what one "Import" press wrote (cashbook entries, journals, figures, accounts, wallets, records), so it can be undone.
-- historical_figures balances and period totals from before the books start. Kept BESIDE the ledger, never posted: reports,
--                   net worth and Grow read them for earlier periods and as a comparison column.
--
-- Like every other business table, RLS is on with no policies: only the API (service role) reads or writes these.

CREATE TABLE IF NOT EXISTS public.import_sessions (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    created_by      uuid REFERENCES public.users(id) ON DELETE SET NULL,
    file_name       text NOT NULL,
    file_type       text NOT NULL DEFAULT 'xlsx',          -- xlsx | csv | pdf | image
    file_hash       text,                                  -- sha256 of the grid, to spot the same file twice
    hint            text,                                  -- optional "this is my cash book" / entry point hint
    entry_point     text,                                  -- settings | wallet | coa | crm | products | onboarding
    status          text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('READING','DRAFT','PARTIAL','IMPORTED','DISCARDED')),
    grid            jsonb NOT NULL DEFAULT '{"sheets":[]}'::jsonb,
    state           jsonb NOT NULL DEFAULT '{}'::jsonb,
    log             jsonb NOT NULL DEFAULT '[]'::jsonb,
    chat            jsonb NOT NULL DEFAULT '[]'::jsonb,
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS import_sessions_org_idx ON public.import_sessions (organization_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS import_sessions_hash_idx ON public.import_sessions (organization_id, file_hash);

CREATE TABLE IF NOT EXISTS public.import_batches (
    id              text PRIMARY KEY,                      -- SI-xxxxxxxx, also the reference prefix of everything it wrote
    session_id      uuid NOT NULL REFERENCES public.import_sessions(id) ON DELETE CASCADE,
    organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    created_by      uuid REFERENCES public.users(id) ON DELETE SET NULL,
    created_at      timestamptz NOT NULL DEFAULT now(),
    undone_at       timestamptz,
    undone_by       uuid REFERENCES public.users(id) ON DELETE SET NULL,
    summary         jsonb NOT NULL DEFAULT '{}'::jsonb,    -- counts and the tie-out shown to the person
    refs            jsonb NOT NULL DEFAULT '{}'::jsonb,    -- ids written: cashbook, journals, figures, accounts, wallets, records
    record_keys     text[] NOT NULL DEFAULT '{}'           -- which normalised records this batch posted (partial imports)
);
CREATE INDEX IF NOT EXISTS import_batches_org_idx ON public.import_batches (organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS import_batches_session_idx ON public.import_batches (session_id);

CREATE TABLE IF NOT EXISTS public.historical_figures (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    account_id      uuid REFERENCES public.accounts(id) ON DELETE SET NULL,
    source_account  text NOT NULL,                         -- the name as written in the file
    account_type    text NOT NULL CHECK (account_type IN ('ASSET','LIABILITY','EQUITY','INCOME','EXPENSE')),
    kind            text NOT NULL CHECK (kind IN ('BALANCE','PERIOD_TOTAL')),
    period_start    date,                                  -- PERIOD_TOTAL only
    period_end      date NOT NULL,                         -- the as-at date for a BALANCE
    amount          numeric(18,2) NOT NULL,                -- natural sign: assets/expenses debit-positive, liabilities/equity/income credit-positive
    session_id      uuid REFERENCES public.import_sessions(id) ON DELETE SET NULL,
    batch_id        text REFERENCES public.import_batches(id) ON DELETE CASCADE,
    created_at      timestamptz NOT NULL DEFAULT now(),
    CHECK (kind = 'BALANCE' OR period_start IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS historical_figures_org_idx ON public.historical_figures (organization_id, period_end);

ALTER TABLE public.import_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.import_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.historical_figures ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.import_sessions, public.import_batches, public.historical_figures FROM anon, authenticated;
GRANT ALL ON public.import_sessions, public.import_batches, public.historical_figures TO service_role;

NOTIFY pgrst, 'reload schema';
