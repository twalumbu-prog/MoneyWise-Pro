-- DRAFT — NOT APPLIED. Review, then apply from the SQL editor (this repo applies migrations by hand).
--
-- Links a bank deposit (a ledger entry on an external bank wallet, e.g. Lubu Road's Indo-Zambia account) to the CRM customer(s) it
-- paid for, and optionally to the Master Fees receipt it corresponds to. Purely additive: no existing table or column changes.
--
-- One deposit can cover several students (siblings on one receipt), so the link is one row per (deposit, customer) with the amount
-- allocated to that customer. The deposit's own amount, date and payer are read from the ledger entry / statement line, never copied.
-- `status` lets a proposed match be reviewed before it counts: PROPOSED -> CONFIRMED (or REJECTED). Only CONFIRMED links should be used
-- by the later step that clears the Master Fees collections account against the holding account.

CREATE TABLE IF NOT EXISTS public.bank_deposit_links (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id   UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    ledger_entry_id   UUID NOT NULL REFERENCES public.cashbook_entries(id) ON DELETE CASCADE,   -- the bank deposit
    customer_id       UUID NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,         -- the CRM student
    allocated_amount  NUMERIC(15, 2) NOT NULL CHECK (allocated_amount > 0),
    mf_receipt        TEXT,                                                                      -- e.g. LRS-RCA14938 (base receipt number)
    mf_student_id     TEXT,                                                                      -- Master Fees student_id, = customers.external_id
    confidence        TEXT NOT NULL CHECK (confidence IN ('HIGH', 'MEDIUM', 'LOW', 'MANUAL')),
    status            TEXT NOT NULL DEFAULT 'PROPOSED' CHECK (status IN ('PROPOSED', 'CONFIRMED', 'REJECTED')),
    note              TEXT,
    matched_by        TEXT NOT NULL,                                                             -- 'claude-2026-11-18' or a user id
    decided_by        TEXT,
    decided_at        TIMESTAMPTZ,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (ledger_entry_id, customer_id)
);
CREATE INDEX IF NOT EXISTS idx_bdl_org_status ON public.bank_deposit_links (organization_id, status);
CREATE INDEX IF NOT EXISTS idx_bdl_customer ON public.bank_deposit_links (customer_id);

-- Service-role only, like the other ledger tables (RLS on, no policies).
ALTER TABLE public.bank_deposit_links ENABLE ROW LEVEL SECURITY;

NOTIFY pgrst, 'reload schema';

-- ROLLBACK (only before any data is written): DROP TABLE IF EXISTS public.bank_deposit_links;
