# Cart Reminder for Salla

In this tutorial you react to abandoned carts. When a customer leaves items in the cart, Salla sends your app an `abandoned.cart` event with the cart, the customer and a link back to checkout. You schedule one friendly reminder email with a **Complete your order** button, and you cancel it if the customer orders first.

This is the finished code of the tutorial **Recover Abandoned Carts**: https://docs.salla.dev/doc-2478123

## What you need

- Node.js 22 or later
- A Salla Partners account with a demo store
- A public HTTPS address for your computer while you test, for example `cloudflared tunnel --protocol http2 --url http://localhost:3000`

## Set up the app

With the [Salla Partners MCP](https://docs.salla.dev/doc-2228620) connected, send your AI agent this prompt, with your own brand and address:

```text
Using the Salla Partners MCP, create a public app called "<Your brand> Cart Reminder" in the
Manage Store category. Give it read access to carts and orders, and read and write access to
webhooks. Set its webhook to https://YOUR_TUNNEL/webhooks/salla with the signature strategy
and subscribe it to abandoned.cart and order.created. Then give me the webhook secret and the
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
| `FROM_EMAIL` | the address your emails are sent from (verified in Resend) |
| `RESEND_API_KEY` | your key from resend.com |
| `SALLA_WEBHOOK_SECRET` | your app in the Partners Portal |
| `WAIT_MINUTES` | see the tutorial |

## Test it

Follow the "Test it" steps of the tutorial: https://docs.salla.dev/doc-2478123
