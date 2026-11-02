# Dropship Bridge for Salla

A store in Jeddah sells abayas from a factory in Riyadh and perfumes from a supplier in Dammam. It never touches either. Every order means a screenshot on WhatsApp to the right supplier, an address typed by hand, a day of waiting for a tracking number, and the merchant copying it into the order so the customer stops asking "where is my order?".

This is the finished code of the tutorial **Building an Order Fulfillment App**: https://docs.salla.dev/doc-2472726

## What you need

- Node.js 22 or later
- A Salla Partners account with a demo store
- A public HTTPS address for your computer while you test, for example `cloudflared tunnel --protocol http2 --url http://localhost:3000`

## Set up the app

With the [Salla Partners MCP](https://docs.salla.dev/doc-2228620) connected, send your AI agent this prompt, with your own brand and address:

```text
Using the Salla Partners MCP, create a shipping app called "<Your brand> Dropship Bridge" in the
Drop-shipping category. Give it read access to Basic Information, Orders and Products, and read
and write access to Shipping and Webhooks. Set the webhook URL to
https://YOUR-ADDRESS/webhooks/salla with the Signature strategy, and subscribe to
order.created and order.cancelled, keeping the shipping app's default shipment events. Turn on embedded mode and add a default embedded page with
the route "dropship" and the URL https://YOUR-ADDRESS/app. Then give me the webhook secret and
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
| `PUBLIC_URL` | your server's public address |
| `SALLA_APP_ID` | your app in the Partners Portal |
| `SALLA_CLIENT_ID` | your app in the Partners Portal |
| `SALLA_CLIENT_SECRET` | your app in the Partners Portal |
| `SALLA_WEBHOOK_SECRET` | your app in the Partners Portal |

## Test it

1. **Install and set up.** Start the server and the tunnel, then install the app on your demo store. Open the app and add a supplier with your own WhatsApp number, and link two products to them.
2. **Order.** Create an order in your store dashboard (**الطلبات** → **طلب جديد**) with one linked product and one product that isn't linked, and choose shipping and delivery for it. The linked product must need shipping. The app shows one purchase order with only the linked product, and the profit.
3. **Be the supplier.** Press **أرسل واتساب** and open the link on your phone. You see the product, the size and the address, and no prices. Press **استلمت الطلب**, then enter a courier and a tracking number and press **تم الشحن**.
4. **The customer's side.** Open the order in the store dashboard: it has a shipment under your app's name with the tracking number. In the app, the purchase order says the tracking is on the order.
5. **Cancel.** Place another order and cancel it before the supplier ships. The supplier's link now says not to ship it.

The tutorial has the full walkthrough: https://docs.salla.dev/doc-2472726
