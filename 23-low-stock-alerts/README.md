# Low-Stock Alerts for Salla

Running out of a best-seller costs merchants real money. In this tutorial you build an app that watches stock levels and warns the merchant inside their dashboard before a product sells out. The merchant chooses how low is "low", and the page shows every product at or below it, with its photo and each size or colour that's sold out or nearly gone.

This is the finished code of the tutorial **A Low-Stock Alert App**: https://docs.salla.dev/doc-2472797

## What you need

- Node.js 22 or later
- A Salla Partners account with a demo store
- A public HTTPS address for your computer while you test, for example `cloudflared tunnel --protocol http2 --url http://localhost:3000`

## Set up the app

With the [Salla Partners MCP](https://docs.salla.dev/doc-2228620) connected, send your AI agent this prompt, with your own brand and address:

```text
Using the Salla Partners MCP, create a public app called "<Your brand> Low-Stock Alerts" in the
Manage Store category. Give it read access to products and turn on webhooks. Set its webhook to
https://YOUR_TUNNEL/webhooks/salla with the signature strategy and subscribe it to
product.quantity.low. Add a required number setting "stock_threshold" labelled
"نبهني عندما تصل الكمية إلى", default 5, from 0 to 10000. Add a dashboard page at
https://YOUR_TUNNEL/app. Then give me the webhook secret and the install link for my demo store.
```

Or follow the setup step of the tutorial in the Partners Portal by hand.

## Run it

```bash
npm install
cp .env.example .env   # then fill in the values
npm start
```

The server listens on port 3000.

| Variable | Where it comes from |
| --- | --- |
| `SALLA_APP_ID` | your app in the Partners Portal |
| `SALLA_WEBHOOK_SECRET` | your app in the Partners Portal |

## Test it

Follow the "Test it" steps of the tutorial: https://docs.salla.dev/doc-2472797
