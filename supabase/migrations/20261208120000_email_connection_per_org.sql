-- A Gmail mailbox can be connected to more than one organisation: one connection row per organisation per mailbox
-- (before, one row per mailbox across all of MoneyWise, so connecting it elsewhere was refused).
-- Each organisation's connection syncs and stores its own copy of the mail; disconnecting in one leaves the others.
-- Existing rows already satisfy the new rule (it is looser). Deploy the API change that upserts on
-- (organization_id, provider, email_address) together with this; the old API's upsert needs the old index.

CREATE UNIQUE INDEX IF NOT EXISTS email_connections_org_provider_address_key
    ON public.email_connections (organization_id, provider, email_address);

DROP INDEX IF EXISTS public.email_connections_provider_address_key;

NOTIFY pgrst, 'reload config';
