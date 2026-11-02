# ERP Sync for Salla

A merchant runs their warehouse in an ERP system and their shop on Salla. Every day someone copies stock levels by hand, and every week something sells that's already out of stock. In this tutorial you build a **private app** for that one merchant that keeps the two in sync:

- **ERP to Salla:** stock levels flow from the ERP to the store every 15 minutes.
- **Salla to ERP:** every new order is sent to the ERP the moment it's placed.

This is the finished code of the tutorial **Sync a Private App with an ERP**: https://docs.salla.dev/doc-2472815

## What you need

- Node.js 22 or later
- A Salla Partners account with a demo store
- A public HTTPS address for your computer while you test, for example `cloudflared tunnel --protocol http2 --url http://localhost:3000`

## Set up the app

With the [Salla Partners MCP](https://docs.salla.dev/doc-2228620) connected, send your AI agent this prompt, with your own brand and address:

```text
Using the Salla Partners MCP, create a private app called "<Your brand> ERP Sync" in the OMS
category. Give it read and write access to products, read access to orders, and read and write
access to webhooks. Set its webhook to https://YOUR-ADDRESS/webhooks/salla with the signature
strategy and subscribe it to order.created. Add three settings: "erp_url", a required URL
labelled "رابط نظام ERP"; "erp_key", a required password that isn't public, labelled
"مفتاح ERP"; and "erp_branch_id", an optional integer labelled "رقم الفرع في سلة (اختياري)"
with the default 0. Then give me the webhook secret.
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
| `MOCK_ERP_KEY` | see the tutorial |
| `MOCK_ERP_PORT` | see the tutorial |
| `SALLA_CLIENT_ID` | your app in the Partners Portal |
| `SALLA_CLIENT_SECRET` | your app in the Partners Portal |
| `SALLA_WEBHOOK_SECRET` | your app in the Partners Portal |
| `SYNC_EVERY_MINUTES` | see the tutorial |

## Test it

1. **Test on a demo store.** Install the app on a [demo store](https://docs.salla.dev/doc-2472774), point the settings at a test ERP, change stock in the ERP and watch it reach Salla. Place an order and watch it reach the ERP.
2. **Publish the private app.** Send the publish request from your app's page in the Partners Portal.
3. **Install on the merchant's store.** Send the merchant a Merchant Store Access Request from your app's page. They approve it, approve the scopes and fill in the ERP settings.
4. **First full sync.** When the merchant saves the ERP settings, the first sync copies all current stock. The schedule takes over from there.

The tutorial has the full walkthrough: https://docs.salla.dev/doc-2472815
