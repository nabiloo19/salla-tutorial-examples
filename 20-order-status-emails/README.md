# Order Status Emails for Salla

In this tutorial you follow every order on a store as its status changes, and email the merchant's team the moments that matter: an order completed, cancelled or returned. Each email has a coloured status badge, the order total and a button that opens the order in the dashboard. You also keep a status history for each order, which is the base for any fulfilment dashboard or customer notification.

This is the finished code of the tutorial **Track Order Status Changes**: https://docs.salla.dev/doc-2478122

## What you need

- Node.js 22 or later
- A Salla Partners account with a demo store
- A public HTTPS address for your computer while you test, for example `cloudflared tunnel --protocol http2 --url http://localhost:3000`

## Set up the app

With the [Salla Partners MCP](https://docs.salla.dev/doc-2228620) connected, send your AI agent this prompt, with your own brand and address:

```text
Using the Salla Partners MCP, create a public app called "<Your brand> Order Status" in the
Manage Store category. Give it read access to orders and read and write access to webhooks.
Set its webhook to https://YOUR_TUNNEL/webhooks/salla with the signature strategy and
subscribe it to order.status.updated, order.cancelled and order.refunded. Then give me the
webhook secret and the install link for my demo store.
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
| `TEAM_EMAIL` | the merchant team's inbox that receives the alerts |

## Test it

1. **Place an order.** Place an order on the demo store. No email yet: a new order has no status change.
2. **Complete it.** In the dashboard, set the order's status to **Completed**. An email arrives with a green **تم التنفيذ** badge, the total and an **Open order** button.
3. **Cancel it.** Set the status to **Canceled**. One red **ملغي** email arrives, even though Salla sends two events.
4. **Return it.** Set the status to **Returned**. One amber **مسترجع** email arrives. Open `/orders/<store id>/<order id>/history`: it lists `completed`, `canceled` and `restored`, once each.

The tutorial has the full walkthrough: https://docs.salla.dev/doc-2478122
