-- What MoneyWise suggested for each captured transaction, and what the person then chose.
--
-- One row per captured message (subject_id = momo_captures.id or transaction_captures.id). The suggestion is refreshed
-- until the person decides; chosen_answer is then filled in, so suggested-vs-chosen accuracy can be measured per person.
-- auto_filed rows were filed without asking: they are not treated as the person's own choice unless they changed it.
-- ai keeps the AI's answer so the same message is never sent twice.
--
-- RLS is on with no policies: only the API (service role) reads or writes this.
CREATE TABLE IF NOT EXISTS public.category_predictions (
    subject_id      uuid PRIMARY KEY,
    organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    user_id         uuid REFERENCES public.users(id) ON DELETE CASCADE,
    entry_id        uuid REFERENCES public.cashbook_entries(id) ON DELETE SET NULL,
    answer          text,
    confidence      numeric(4,3) NOT NULL DEFAULT 0,
    source          text CHECK (source IN ('HISTORY','HABIT','MERCHANT','MATCH','AI')),
    reason          text,
    ai              jsonb,
    auto_filed      boolean NOT NULL DEFAULT false,
    undone_at       timestamptz,
    chosen_answer   text,
    chosen_at       timestamptz,
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS category_predictions_person_idx ON public.category_predictions (organization_id, user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS category_predictions_entry_idx ON public.category_predictions (entry_id);
ALTER TABLE public.category_predictions ENABLE ROW LEVEL SECURITY;
