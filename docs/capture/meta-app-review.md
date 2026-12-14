# Meta App Review: answers to paste

App: MoneyWise Pro (1058296739964165). Business: THREE OPUS TECHNOLOGY LIMITED (verified 3 December 2026).
Read each answer before pasting: you are the one declaring it to Meta.

## whatsapp_business_messaging

MoneyWise Pro is bookkeeping software for small businesses. Many of our users agree sales on WhatsApp, and their customers send proof of payment (mobile money or bank screenshots) in the chat. When a business connects its WhatsApp Business number, MoneyWise receives the messages and attachments customers send to that number, identifies payment confirmations, and drafts a transaction. A person at the business reviews and approves it before it is recorded in their books. If the business turns on assisted replies, a reply is drafted and is only sent when a person taps Send. We do not send marketing or bulk messages.

## whatsapp_business_management

Used when a business connects through Embedded Signup. We read the phone numbers on the WhatsApp Business Account the business shared, to confirm that the number they picked belongs to that account and to show its name and number in MoneyWise, and we subscribe our app to that account so incoming messages reach our webhook. When the business disconnects, we unsubscribe.

## business_management

Embedded Signup lets a business choose the business portfolio that owns its WhatsApp Business Account. We need access to that portfolio only to reach the WhatsApp Business Account the business chose to share during sign-up. We do not manage ads, pages, people or other business assets for this use case.

> Check before submitting: MoneyWise makes no direct Business Manager API call for WhatsApp. If your Embedded Signup configuration does not require this permission, leave it out. Meta commonly rejects permissions an app does not visibly use.

## public_profile

Used only by Facebook Login for Business to identify the person completing the sign-up, so the connection is made by someone who controls the business account. We do not show, share or build features on their profile data.

## Data handling (check each is true before declaring it)

- Message text and attachments are processed by AI providers (OpenRouter and Google Gemini) to draft a transaction.
- Messages and files that do not become a transaction are deleted after 90 days. Evidence for a recorded transaction is kept as long as that ledger entry.
- Data deletion callback: https://moneywise.blueopus.cloud/api/integrations/meta/data-deletion
- Access tokens are encrypted (AES-256-GCM) before they are stored.
- We do not sell data.

The privacy policy should say the same. Its "Transaction Capture" section was removed by a merge on 18 November and has to be restored before submitting.

## Screencast script (one recording, 2 to 3 minutes)

1. Sign in to MoneyWise on the web, in a business workspace.
2. Settings, Integrations, Transaction capture: switch it on.
3. Settings, Integrations, WhatsApp: click Connect and complete Embedded Signup.
4. Show the connected number in MoneyWise.
5. From a second phone, send that number a payment screenshot.
6. In MoneyWise, Inbox, Inflows, Captured: show the drafted transaction and the message it came from.
7. Approve it and show the entry in the books.

## Reviewer instructions (paste into the "Reviewer instructions" step)

MoneyWise Pro is a web app at https://moneywise.blueopus.cloud (bookkeeping for small businesses).

How to see the WhatsApp features:
1. Sign in with the test account we provide in the credentials field (a business workspace with WhatsApp already connected).
2. Settings > Integrations > WhatsApp, Facebook & Instagram: the connected WhatsApp Business number is listed. New businesses connect here with Meta Embedded Signup.
3. Settings > Integrations > Transaction capture: capture and assisted replies are switched on.
4. Send a WhatsApp message to the connected test number, for example "I have sent K450 by Airtel Money for 2 chitenge".
5. Within about a minute it appears in Inbox > Inflows > Captured as a transaction to review. Open it and click "View full conversation".
6. Click Draft to have MoneyWise draft a reply, then Send. The reply arrives in WhatsApp. Nothing is sent without a person clicking Send, and only inside the 24-hour customer service window.

whatsapp_business_management is used during Embedded Signup to read the phone numbers of the WhatsApp Business Account the business shared, confirm the chosen number belongs to it, register the number on the Cloud API, and subscribe our app to the account's webhooks. The template video shows creating a message template in WhatsApp Manager for that account.

We do not send marketing or bulk messages, and the AI cannot move money.
