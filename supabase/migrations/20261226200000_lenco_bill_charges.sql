-- Bills bought by an ordinary workspace are paid for from that workspace's own MoneyWise wallet, after Lenco confirms the bill.
-- charge_status: NONE (paid from the bills account directly, or the bill failed) | DUE (bill paid, wallet not charged yet) | COLLECTING | COLLECTED | COLLECT_FAILED
alter table public.lenco_bill_payments
    add column if not exists charge_status text not null default 'NONE',
    add column if not exists charge_reference text,
    add column if not exists charge_error text,
    add column if not exists wallet_id uuid;
create index if not exists lenco_bill_payments_charge_idx on public.lenco_bill_payments (organization_id, charge_status);
