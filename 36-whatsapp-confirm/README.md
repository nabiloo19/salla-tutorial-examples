# WhatsApp Confirm for Salla

A **communication app** takes over how a store sends its messages. Once a merchant picks your app for WhatsApp, every WhatsApp message the store sends (order confirmations, status updates, invoices, abandoned-cart reminders, login codes) goes through your code instead of Salla's default sender.

This is the finished code of the tutorial **WhatsApp Order Confirmations**: https://docs.salla.dev/doc-2472800

## What you need

- Node.js 22 or later
- A Salla Partners account with a demo store
- A public HTTPS address for your computer while you test, for example `cloudflared tunnel --protocol http2 --url http://localhost:3000`

## Set up the app

With the [Salla Partners MCP](https://docs.salla.dev/doc-2228620) connected, send your AI agent this prompt, with your own brand and address:

```text
Using the Salla Partners MCP, create a communication app called "<Your brand> WhatsApp
Confirm". Set its webhook to https://YOUR-APP-HOST/webhooks/salla with the signature strategy.
Declare WhatsApp as its only supported feature. Set its settings form to exactly the JSON
below. Turn on embedded mode and add a default embedded page with the route "inbox" and the URL
https://YOUR-APP-HOST/app. Save the function below on communication.whatsapp.send, named
"WhatsApp sender with preview inbox", with APP_URL and FUNCTION_KEY set to my values. Then give
me the webhook secret and the install link for my demo store.
```

Or follow the setup step of the tutorial in the Partners Portal by hand.

## Run it

```bash
npm install
cp .env.example .env   # then fill in the values
npm start
```

The server listens on port 3000 (change it with `PORT`).

| Variable | Where it comes from |
| --- | --- |
| `FUNCTION_KEY` | a long random string, the same one you put in the App Function |
| `SALLA_APP_ID` | your app in the Partners Portal |
| `SALLA_WEBHOOK_SECRET` | your app in the Partners Portal |

## Test it

Follow the "Test it" steps of the tutorial: https://docs.salla.dev/doc-2472800
