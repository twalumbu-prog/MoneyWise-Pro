-- Bill payments (airtime etc.) bought through Lenco's v2 bills API. One row per attempt, keyed by an idempotency key so a retry can't pay twice.
create table if not exists public.lenco_bill_payments (
    id uuid primary key default gen_random_uuid(),
    idempotency_key text not null unique,
    organization_id uuid references public.organizations(id) on delete set null,
    created_by uuid,
    product_id text not null,
    product_name text,
    category text,
    account_number text not null,
    amount numeric(14,2) not null,
    reference text not null unique,
    lenco_id text,
    lenco_reference text,
    status text not null default 'CREATED', -- CREATED | PENDING | SUCCESSFUL | FAILED | UNKNOWN
    failed_reason text,
    last_response jsonb,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

alter table public.lenco_bill_payments enable row level security;
-- No policies: only the API (service role) reads or writes this table.
