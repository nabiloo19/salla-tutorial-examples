# Catalog Sync for Salla

In this tutorial you keep a copy of a store's catalog up to date on your own server, using product Store Events. When a merchant adds a product, changes a price, hides a product or runs low on stock, your copy changes within seconds, with no polling.

This is the finished code of the tutorial **Keep a Product Catalog in Sync**: https://docs.salla.dev/doc-2478121

## What you need

- Node.js 22 or later
- A Salla Partners account with a demo store
- A public HTTPS address for your computer while you test, for example `cloudflared tunnel --protocol http2 --url http://localhost:3000`

## Set up the app

With the [Salla Partners MCP](https://docs.salla.dev/doc-2228620) connected, send your AI agent this prompt, with your own brand and address:

```text
Using the Salla Partners MCP, create a public app called "<Your brand> Catalog Sync" in the
Manage Store category. Give it read access to products and read and write access to webhooks.
Set its webhook to https://YOUR_TUNNEL/webhooks/salla with the signature strategy and
subscribe it to product.created, product.price.updated, product.status.updated,
product.quantity.low and product.deleted. Then give me the webhook secret and the install link
for my demo store.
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
| `SALLA_WEBHOOK_SECRET` | your app in the Partners Portal |

## Test it

Follow the "Test it" steps of the tutorial: https://docs.salla.dev/doc-2478121
