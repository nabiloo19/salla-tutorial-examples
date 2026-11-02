# Name Printing for Salla

A mug with "نورة" on it. A graduation shirt with a name on the back. A necklace that spells "جود". Gift stores sell these every day, and every order starts the same way: the customer writes the name in the order notes, the merchant guesses the font, sends a photo on WhatsApp, waits for "yes", and sometimes reprints because the customer imagined something else.

This is the finished code of the tutorial **Unlock a Premium Feature with an Add-on**: https://docs.salla.dev/doc-2472805

## What you need

- Node.js 22 or later
- A Salla Partners account with a demo store
- A public HTTPS address for your computer while you test, for example `cloudflared tunnel --protocol http2 --url http://localhost:3000`

## Set up the app

With the [Salla Partners MCP](https://docs.salla.dev/doc-2228620) connected, send your AI agent this prompt, with your own brand and address:

```text
Using the Salla Partners MCP, create a public app called "<Your brand> Name Printing" in the
Manage Store category. Give it read access to Basic Information, Products and Orders, and read
and write access to Webhooks. Set the webhook URL to https://YOUR-ADDRESS/webhooks/salla with
the Signature strategy, and subscribe to order.created and order.cancelled. Turn on embedded
mode and add a default embedded page with the route "name-printing" and the URL
https://YOUR-ADDRESS/app. In the pricing section, choose recurring with a 7-day trial, add a
monthly plan at 29 SAR, and a one-time add-on "More fonts and colors" with the slug
"fonts-colors" at 39 SAR. Then add the snippet below to the app and give me the install link
for my demo store.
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

Test Plans in the Portal sends the trial and plan events to your webhook, but no add-on events. Add this small script to try the add-on running out. It signs an event with your webhook secret, exactly as Salla does, and sends it to your server:

```javascript title="send-test-event.mjs"
// Sends one signed billing event to your local server, signed the way Salla signs webhooks.
// Test Plans covers the trial and the plans. Use this for add-ons and cancellations.
//   node send-test-event.mjs <merchant_id> app.subscription.started more-items
//   node send-test-event.mjs <merchant_id> app.subscription.canceled
import "dotenv/config";
import crypto from "node:crypto";

const [merchant, event, addon] = process.argv.slice(2);
if (!merchant || !event) throw new Error("Usage: node send-test-event.mjs <merchant_id> <event> [add-on slug]");

// Salla's created_at is Riyadh time, "YYYY-MM-DD HH:mm:ss". Ours must match so event order still works.
const now = new Date().toLocaleString("sv-SE", { timeZone: "Asia/Riyadh" });
const body = JSON.stringify({
  event,
  merchant: Number(merchant),
  created_at: now,
  data: addon
    ? { item_type: "addon", item_slug: addon, plan_type: "once", start_date: now, end_date: null, features: [] }
    : { item_type: "plan", item_slug: null, features: [] }, // a cancel without end_date keeps the stored one
});
const signature = crypto.createHmac("sha256", process.env.SALLA_WEBHOOK_SECRET).update(body).digest("hex");

const res = await fetch(`http://localhost:${process.env.PORT || 3000}/webhooks/salla`, {
  method: "POST",
  headers: { "Content-Type": "application/json", "X-Salla-Signature": signature },
  body,
});
console.log(event, addon || "plan", "->", res.status, await res.text());
```

1. **Install.** Start the server and the tunnel, install the app on your demo store, and press **Subscribe** on **Monthly** in **Test Plans** (see [Pricing Plans and Trials](https://docs.salla.dev/doc-2472803)).
2. **Set up a product.** Under **المنتجات**, add a product with a photo, such as a mug. Move the sliders until the sample name sits where it would be printed, and save.
3. **Order a name.** Open the product on your demo store. Type a name, pick black or white, and press **أضف للسلة مع الاسم**. Complete the order. The order is in **قائمة الطباعة**, drawn on the mug.
4. **Buy the add-on.** Open **الخطوط والألوان** and press **اشترِ الإضافة**. Salla's checkout opens over the dashboard. Pay, and watch the page go from **نفعّل الإضافة…** to every font unlocked. Reload the product page: the customer now chooses from 7 fonts and 10 colors.
5. **A forged note.** Test Plans sends plan events only, so expire the add-on with the script above:

   ```bash
   node send-test-event.mjs <merchant_id> app.subscription.expired fonts-colors
   ```

   Then place an order whose note asks for `#PRINT:amiri:gold`. The job uses the store's own font and color, and it is flagged in the queue.

The tutorial has the full walkthrough: https://docs.salla.dev/doc-2472805
