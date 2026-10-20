# Hayy Courier for Salla

Picture a small Riyadh courier, **Hayy Courier (مندوب الحي)**. Its drivers deliver the same day inside the city, collect cash on delivery, and only hand over a parcel when the customer reads out a 4-digit PIN. In this tutorial you connect that courier to Salla with **Salla AWB**:

- The merchant opens an order, chooses **Create shipping label** and picks Hayy Courier.
- Salla runs your `shipment.creating` App Function. It asks your courier server for an AWB number and gets back a printable **PDF label**, a tracking link and the price.
- The customer opens the tracking link and sees their delivery PIN.
- Your drivers move each parcel along on a small dispatch board, and every step shows on the Salla order.
- Once a driver has the parcel, `shipment.cancelling` refuses to cancel it, with a clear reason.

This is the finished code of the tutorial **Connect a Local Courier with Salla AWB**: https://docs.salla.dev/doc-2472802

## What you need

- Node.js 22 or later
- A Salla Partners account with a demo store
- A public HTTPS address for your computer while you test, for example `cloudflared tunnel --protocol http2 --url http://localhost:3000`

## Set up the app

With the [Salla Partners MCP](https://docs.salla.dev/doc-2228620) connected, send your AI agent this prompt, with your own brand and address:

```text
Using the Salla Partners MCP, create a shipping app called "<Your brand> Courier" in the
Other shipping category. Give it read and write access to shipping and webhooks. Set its
webhook to https://YOUR-PUBLIC-URL/webhooks/salla with the signature strategy. Replace its
shipping zones with one zone: Saudi Arabia, the city Riyadh, a fixed fee of 25 SAR, cash on
delivery on with a 10 SAR fee. Then save the first function below on shipment.creating and the
second on shipment.cancelling, and give me the webhook secret, client ID and client secret.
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
| `BASE_PRICE` | see the tutorial |
| `BRAND_NAME` | see the tutorial |
| `COD_FEE` | see the tutorial |
| `COURIER_API_KEY` | see the tutorial |
| `COVERED_CITIES` | see the tutorial |
| `OPS_PASSWORD` | see the tutorial |
| `PUBLIC_URL` | your server's public address |
| `SALLA_API_BASE` | your app in the Partners Portal |
| `SALLA_CLIENT_ID` | your app in the Partners Portal |
| `SALLA_CLIENT_SECRET` | your app in the Partners Portal |
| `SALLA_WEBHOOK_SECRET` | your app in the Partners Portal |
| `SAME_DAY_CUTOFF_HOUR` | see the tutorial |

## Test it

Follow the "Test it" steps of the tutorial: https://docs.salla.dev/doc-2472802
