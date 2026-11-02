# Renewal Desk for Salla

With Salla Recurring Payments, Salla does not renew subscriptions on its own. Your app decides when each renewal happens: you call the charge endpoint when a subscription is due, Salla charges the customer's card, creates the renewal order, and tells you the result with a webhook. That scheduler is yours to build.

This is the finished code of the tutorial **Building a Recurring Charge Scheduler**: https://docs.salla.dev/doc-2472736

## What you need

- Node.js 22 or later
- A Salla Partners account with a demo store
- A public HTTPS address for your computer while you test, for example `cloudflared tunnel --protocol http2 --url http://localhost:3000`

## Set up the app

With the [Salla Partners MCP](https://docs.salla.dev/doc-2228620) connected, send your AI agent this prompt, with your own brand and address:

```text
Using the Salla Partners MCP, create a public app called "<Your brand> Renewal Desk" in the
Manage Store category. Give it read and write access to subscriptions, store settings and
webhooks. Set its webhook to https://YOUR-DOMAIN/webhooks/salla with the signature strategy
and subscribe it to subscription.created, subscription.charge.succeeded,
subscription.charge.failed, subscription.updated and subscription.cancelled. Add five required
integer settings: "plan_product_id" (public, default 0, labelled "رقم المنتج الذي يباع كاشتراك"),
"renew_every_days" (public, 1 to 365, default 30, "التجديد كل (بالأيام)"), "charge_hour"
(0 to 23, default 10, "ساعة التحصيل اليومية (بتوقيت الرياض، من 0 إلى 23)"), "grace_days"
(0 to 30, default 5, "مهلة السداد بعد فشل التجديد (بالأيام)") and "payday" (0 to 28,
default 27, "يوم الراتب لإعادة المحاولة (0 لإيقافه)"). Turn on embedded mode and add a default
embedded page with the route "renewal-desk" and the URL https://YOUR-DOMAIN/app. Then add the
snippet below to the app, and give me the app ID, client ID, client secret, webhook secret and
the install link for my demo store.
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

To see a renewal without waiting a month, set **Renew every** to `1` day while you test.

1. **Install and configure.** Install the app on your demo store. In the app settings, enter the ID of the product to sell as a subscription and set **Renew every** to `1`.
2. **Subscribe as a customer.** Open the product page on the demo store. The button reads **اشترك** (Subscribe). Buy it with a card. Your server receives `subscription.created`.
3. **Open Renewal Desk.** In the Salla dashboard, open the app. The subscription appears under **التجديدات القادمة** (Coming up) with tomorrow's date.
4. **Charge it.** The next day, click **شغّل التجديد الآن** (Run renewals now). The toast says one renewal was sent. When `subscription.charge.succeeded` arrives, a new order appears in the store and **آخر العمليات** (Recent activity) shows **تم التحصيل** (Charged).
5. **Check the one-charge rule.** Click **Run renewals now** again. The toast says nothing is due: the subscription now renews the day after.

The tutorial has the full walkthrough: https://docs.salla.dev/doc-2472736
