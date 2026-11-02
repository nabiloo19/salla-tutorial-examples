# COD Risk Check for Salla

Two parts of Salla billing need code on your side: **add-ons that renew on your call**, and **Pay As You Go balances**. Get either wrong and a merchant either loses something they paid for, or uses something they didn't pay for.

This is the finished code of the tutorial **Renew Add-ons and Meter Pay As You Go**: https://docs.salla.dev/doc-2472743

## What you need

- Node.js 22 or later
- A Salla Partners account with a demo store
- A public HTTPS address for your computer while you test, for example `cloudflared tunnel --protocol http2 --url http://localhost:3000`

## Set up the app

With the [Salla Partners MCP](https://docs.salla.dev/doc-2228620) connected, send your AI agent this prompt, with your own brand and address:

```text
Using the Salla Partners MCP, create a public app called "<Your brand> COD Risk Check" in the
OMS category. Give it read access to orders and read and write access to webhooks. Set its
webhook to https://YOUR-URL/webhooks/salla with the signature strategy and subscribe it to
order.created. Turn on embedded mode and add a default embedded page with the route
"risk-check" and the URL https://YOUR-URL/app. In the pricing section, choose Pay As You Go,
per transaction, with a plan "100 checks" at 49 SAR and a balance of 100, and an add-on
"Blocklist Shield, renews monthly" (Arabic "درع الأرقام المحظورة يتجدد شهريا") with the slug
"blocklist-monthly" at 29 SAR that supports renewal. Then give me the app ID, client ID,
client secret, webhook secret and the install link for my demo store.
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
| `DEMO_CHECKS` | optional: free test checks for a store without a plan |
| `SALLA_APP_ID` | your app in the Partners Portal |
| `SALLA_CLIENT_ID` | your app in the Partners Portal |
| `SALLA_CLIENT_SECRET` | your app in the Partners Portal |
| `SALLA_WEBHOOK_SECRET` | your app in the Partners Portal |

## Test it

1. **Install the app.** Install the app on your demo store. The terminal shows `Store 123456789 connected`. Note this number: it's your merchant id. Your demo store has no Pay As You Go plan, so it gets the 20 test checks from `DEMO_CHECKS`.

2. **Open the page.** In the store dashboard, open the app. You see **20 test checks left**, the Blocklist Shield card marked **Off**, and no orders yet.

3. **Place a cash on delivery order.** Place an order in your demo store and choose cash on delivery. The terminal shows `Order 12345: charged`. Click **Refresh** at the top of the page: the order has a score of 40 (cash on delivery), and 19 test checks are left.

4. **Turn on the add-on.** Run `node simulate-addon.mjs 123456789` with your merchant id. Refresh the page: Blocklist Shield is **Active** and shows the next renewal date, one month from today.

5. **Block a number.** Type the mobile number you used for the order, with its country code if it isn't Saudi (the app reads `05…` and `5…` as Saudi numbers), and click **Block number**. Place another cash on delivery order with that number. Its score is 100, with the reason **Blocked number**.

> **What a demo store can't show:** Your demo store has no paid plan, so the real `POST /apps/balance` write, the `POST .../renew` call and the `app.subscription.renewed` event only happen once a merchant pays for your published app. Test those paths with signed test webhooks against your server, as the helper above does.

The tutorial has the full walkthrough: https://docs.salla.dev/doc-2472743
