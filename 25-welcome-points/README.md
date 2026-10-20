# Welcome Points for Salla

A loyalty program starts the moment someone signs up. In this tutorial you build **Welcome Points**: when a customer creates an account in the store, an App Function sends them to your server, your server records them once, and the function adds **100 welcome points** to the customer's balance in the store's own loyalty program.

This is the finished code of the tutorial **Send New Customers to Your Backend**: https://docs.salla.dev/doc-2480618

## What you need

- Node.js 22 or later
- A Salla Partners account with a demo store
- A public HTTPS address for your computer while you test, for example `cloudflared tunnel --protocol http2 --url http://localhost:3000`

## Set up the app

With the [Salla Partners MCP](https://docs.salla.dev/doc-2228620) connected, send your AI agent this prompt, with your own brand and address:

```text
Using the Salla Partners MCP, create a public app called "<Your brand> Welcome Points" in the
Manage Store category. Give it read and write access to customers. Set its webhook to
https://YOUR_SERVER/webhooks/salla with the signature strategy. Add one setting "sync_secret":
a password field that isn't public and isn't required, labelled
"مفتاح المزامنة (اتركه فارغًا، يُضبط تلقائيًا)". Then save the App Function below on the
customer.created trigger, named "Send new customers", and give me the webhook secret and the
install link for my demo store.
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

Follow the "Test it" steps of the tutorial: https://docs.salla.dev/doc-2480618
