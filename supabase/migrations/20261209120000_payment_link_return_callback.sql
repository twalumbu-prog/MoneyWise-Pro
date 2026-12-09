-- =============================================================================
-- Payment links: optional return URL + paid-callback for integrating apps
-- =============================================================================
-- Additive and idempotent. Links created without these fields behave exactly as before.
--   payment_links.redirect_url  - where the hosted checkout sends the payer after PAID
--   payment_links.callback_url  - server-to-server POST (HMAC signed) when the link turns PAID
--   organizations.link_allowed_origins - origins (https://host[:port]) a link's URLs may point at.
--                                        Empty = none allowed (feature off). Managed via
--                                        PUT /developer/payment-link-settings or SQL.
--   organizations.link_callback_secret - per-organisation HMAC signing secret (generated on demand)
-- =============================================================================
ALTER TABLE public.payment_links ADD COLUMN IF NOT EXISTS redirect_url TEXT;
ALTER TABLE public.payment_links ADD COLUMN IF NOT EXISTS callback_url TEXT;
ALTER TABLE public.organizations ADD COLUMN IF NOT EXISTS link_allowed_origins TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE public.organizations ADD COLUMN IF NOT EXISTS link_callback_secret TEXT;

NOTIFY pgrst, 'reload config';
