# WhatsApp capture: Meta setup

What this switches on: a business connects its WhatsApp Business number once (from the web app, Settings → Integrations → WhatsApp) and keeps using the WhatsApp Business app as normal. Every message and screenshot a customer sends reaches MoneyWise; proofs of payment are read by the AI and wait in **Captured** for someone to approve. Business workspaces only. Nothing is booked without approval unless the business turns auto-post on.

Already done in MoneyWise (code, database and schedules are live): the webhook `https://moneywise.blueopus.cloud/api/integrations/meta/webhook`, the connect button, the worker (every minute), the daily digest, token health and the 90-day clean-up. What's missing is Meta's side and five server settings.

## 1. Meta Business account and verification

1. Go to business.facebook.com and create (or open) the **Blue Opus** business portfolio.
2. **Business verification**: Business settings → Security Centre → Start verification. Upload the PACRA certificate and a proof of address (utility bill or bank statement in the business's name). Usually 2–10 working days.
3. **Domain**: Business settings → Brand safety → Domains → add `blueopus.cloud` and verify it (a DNS TXT record).

## 2. The Meta app

1. developers.facebook.com → My Apps → **Create app** → type **Business**, linked to the Blue Opus portfolio.
2. Add the products **WhatsApp** and **Facebook Login for Business**.
3. App settings → Basic:
   - App domains: `moneywise.blueopus.cloud`
   - Privacy policy URL and Terms URL: the MoneyWise pages (the drafts in the app need a legal read first).
   - Data deletion: **callback URL** `https://moneywise.blueopus.cloud/api/integrations/meta/data-deletion`
   - Note the **App ID** and **App secret**.
4. Facebook Login for Business → Settings: add `https://moneywise.blueopus.cloud` to *Allowed domains for the JavaScript SDK*.
5. Facebook Login for Business → **Configurations** → Create → login variation **WhatsApp Embedded Signup**. Permissions: `whatsapp_business_management`, `whatsapp_business_messaging`, `business_management`. Turn on onboarding for **WhatsApp Business app users** (coexistence), so a business keeps using its WhatsApp Business app. Note the **Configuration ID**.
6. WhatsApp → Configuration → **Webhook**:
   - Callback URL: `https://moneywise.blueopus.cloud/api/integrations/meta/webhook`
   - Verify token: any long random string (the same one goes on the server, below).
   - Subscribe to the field **messages**.

## 3. Server settings (Vercel → money-wise-pro-api → Settings → Environment Variables, Production)

| Name | Value |
|---|---|
| `META_APP_ID` | App ID from step 2.3 |
| `META_APP_SECRET` | App secret from step 2.3 |
| `META_WA_CONFIG_ID` | Configuration ID from step 2.5 |
| `META_WEBHOOK_VERIFY_TOKEN` | The verify token from step 2.6 |
| `MESSAGING_TOKEN_KEY` | 64 hex characters (32 bytes) that encrypt each business's WhatsApp token. Make one with `openssl rand -hex 32` (or PowerShell: `-join ((1..32) \| % { '{0:x2}' -f (Get-Random -Max 256) })`). Keep a copy safe: losing it means every business reconnects. |
| `API_PUBLIC_URL` | `https://moneywise.blueopus.cloud/api` |

Then redeploy the API. Until all of the first five are set, the Connect button says "not configured yet".

## 4. Test before Meta's review

While the app is in Development mode, anyone with a role on it (admin, developer, tester) can connect. So:

1. Add yourself and one tester as app roles.
2. In MoneyWise web, in a **business** workspace, Settings → Integrations → WhatsApp → Connect, and finish Meta's sign-up with a WhatsApp Business number you own.
3. From another phone, send that number a mobile money or bank payment screenshot.
4. Within about a minute: a "Payment to review" push on the phone, and the payment in **Needs your Attention → Approve payments** and in **Captured**. Approve it and check it lands in the right wallet and category.

## 5. Meta App Review (to open it to all businesses)

1. App Review → Permissions and features → request **Advanced access** for `whatsapp_business_messaging`, `whatsapp_business_management` and `business_management`.
2. For each, record a short screencast of the step-4 test (connect, a customer sends a screenshot, it appears, it is approved) and explain: *"MoneyWise reads payment confirmations customers send to the business, so the business can approve them into its books. We don't send marketing messages."*
3. Apply for **Tech Provider** status if Meta asks (needed to onboard other businesses through Embedded Signup).
4. Review usually takes 1–4 weeks; Meta may ask questions in the App Dashboard.

## Notes

- **Cost**: messages customers send in are free. MoneyWise only replies if the business turns replies on.
- **Coexistence** (keeping the WhatsApp Business app) is offered by Meta in most countries; confirm Zambia (+260) numbers can use it during the step-4 test.
- **A personal WhatsApp number** can't be connected; it must be a WhatsApp Business app number (free to switch in the WhatsApp Business app).
