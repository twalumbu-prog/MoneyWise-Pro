-- Partners can choose to show their Grow (net-worth plan) to a partner. Off until they turn it on.
alter table public.couple_members
    add column if not exists grow_shared boolean not null default false;
