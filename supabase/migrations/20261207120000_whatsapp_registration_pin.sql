-- WhatsApp numbers added in Embedded Signup (not kept on the WhatsApp Business app) must be registered on the Cloud API,
-- which sets a two-step PIN. The PIN is kept, encrypted with MESSAGING_TOKEN_KEY, so the number can be re-registered.
ALTER TABLE public.messaging_connections ADD COLUMN IF NOT EXISTS registration_pin_enc TEXT;

NOTIFY pgrst, 'reload config';
