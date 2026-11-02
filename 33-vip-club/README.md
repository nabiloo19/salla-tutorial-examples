# VIP Club for Salla

Amazon has Prime, Noon has Noon One, and every coffee roaster in Riyadh wishes they had the same: customers who pay a small amount every month, get something for it on every order, and come back to use it. A membership turns one-time buyers into regulars, and it is income the merchant can count on before the month starts.

This is the finished code of the tutorial **Sell a Monthly Membership**: https://docs.salla.dev/doc-2480621

## What you need

- Node.js 22 or later
- A Salla Partners account with a demo store
- A public HTTPS address for your computer while you test, for example `cloudflared tunnel --protocol http2 --url http://localhost:3000`

## Set up the app

With the [Salla Partners MCP](https://docs.salla.dev/doc-2228620) connected, send your AI agent this prompt, with your own brand and address:

```text
Using the Salla Partners MCP, create a public app called "<Your brand> VIP Club" in the Manage
Store category. Give it read access to Basic Information and Products, and read and write
access to Customers, Marketing, Settings, Subscriptions and Webhooks. Set the webhook URL to
https://YOUR-ADDRESS/webhooks/salla with the Signature strategy, and subscribe to
subscription.created, subscription.charge.succeeded, subscription.charge.failed and
subscription.cancelled. Turn on embedded mode and add a default embedded page with the route
"vip-club" and the URL https://YOUR-ADDRESS/app. Then add the snippet below to the app with
APP_ID set to the new app's ID, and give me the app ID and the install link for my demo store.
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
| `SALLA_APP_ID` | your app in the Partners Portal |
| `SALLA_CLIENT_ID` | your app in the Partners Portal |
| `SALLA_CLIENT_SECRET` | your app in the Partners Portal |
| `SALLA_WEBHOOK_SECRET` | your app in the Partners Portal |

## Test it

1. **Install and launch.** Start the server and the tunnel, then install the app on your demo store. Open the app, pick the membership product, keep 10% and free shipping, and press **أطلق النادي**. In the store dashboard, **العملاء** now has the group **نادي VIP**, and **الكوبونات** has the code **VIP**, limited to that group.
2. **Join.** Open the membership product on your demo store in a private window. The button reads **انضم للنادي**. Add it to the cart and pay with a test card. The member shows in the app, and the customer is in the group.
3. **Use the benefits.** As the same customer, buy any product and type **VIP** in the coupon box: 10% off and free shipping. Try the code as a different customer: Salla refuses it.
4. **Renew.** Stop the server and set the member's `valid_till` to yesterday in `vip-club.db`, then start the server. Within seconds it charges the subscription. When `subscription.charge.succeeded` arrives, the member is paid through next month.
5. **Cancel.** Press **إلغاء العضوية**. The member shows **ألغى · المزايا حتى** with the end of the paid month, and the code still works for them until then.

The tutorial has the full walkthrough: https://docs.salla.dev/doc-2480621
