# Order Pings for Salla

In this tutorial you build a small webhook receiver that sends you a Telegram message every time your demo store gets an order:

This is the finished code of the tutorial **Receive Your First Webhook**: https://docs.salla.dev/doc-2473089

## What you need

- Node.js 22 or later
- A Salla Partners account with a demo store
- A public HTTPS address for your computer while you test, for example `cloudflared tunnel --protocol http2 --url http://localhost:3000`

## Set up the app

With the [Salla Partners MCP](https://docs.salla.dev/doc-2228620) connected, send your AI agent this prompt, with your own brand and address:

```text
Using the Salla Partners MCP, create a public app called "<Your brand> Order Pings" in the
Manage Store category. Give it read access to orders and read and write access to webhooks.
Set its webhook to https://YOUR_TUNNEL/webhooks/salla with the signature strategy and
subscribe it to order.created. Then give me the webhook secret and the install link for my
demo store.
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
| `TELEGRAM_BOT_TOKEN` | your bot token from @BotFather |
| `TELEGRAM_CHAT_ID` | the chat that receives the messages |

## Test it

1. **Place an order.** Open your demo store, add a product to the cart and complete checkout (or create an order from the dashboard).
2. **Watch Telegram.** Your phone buzzes within seconds: the order number, total, customer and products, with an **فتح الطلب في سلة** button that opens the order in the dashboard.
3. **Try a fake request.** ```bash
   curl -X POST https://YOUR_TUNNEL/webhooks/salla -d '{"event":"order.created"}'
   ```

   It's rejected with `401`. Nothing is sent to Telegram.

The tutorial has the full walkthrough: https://docs.salla.dev/doc-2473089
