# Rentals (التأجير) for Salla

Merchants rent out products by the day. On the product page the customer picks the days, sees the price and books. The merchant tracks what's out, what's late and what came back, inside the Salla dashboard.

It is also a complete example of **keeping feature access in sync with billing**: a monthly or yearly plan with a trial, two one-time add-ons, every billing event stored as state, and a reconcile job that repairs drift in both directions.

![The merchant's page in the Salla dashboard](screenshot.png)

## What you need

- Node.js 22 or later
- A Salla Partners account with a demo store
- A public HTTPS address for your computer while you test, for example `cloudflared tunnel --protocol http2 --url http://localhost:3000`

## Set up the app in the Partners Portal

1. Create an app (type: General app).
2. **App Scope**: Basic Information `read`, Orders `read`, Products `read`, Webhooks `read_write`.
3. **App Keys**: keep **Easy Mode**.
4. **Webhooks**: URL `https://YOUR-ADDRESS/webhooks/salla`, security strategy **Signature**. Copy the Webhook Secret. Subscribe to **Order Created** and **Order Cancelled**.
5. **Embedded Pages**: add a page with the route `rentals` and the URL `https://YOUR-ADDRESS/app`.
6. **App Snippets**: add `snippet.js`, placed before `</body>`. Change `BASE` in it to `https://YOUR-ADDRESS`.
7. **Pricing**: a recurring monthly plan and a yearly plan with a 7-day trial, and two one-time add-ons with the slugs `more-items` and `deposits`.

## Run it

```bash
npm install
cp .env.example .env   # then fill in the values
npm start
```

The server listens on port 3000 (change it with `PORT`) and keeps its data in `rentals.db`.

## Test it

Test Plans in the Portal sends the trial and plan events to your webhook. Nothing there sends add-on or cancel events, so add this small script to your project. It signs an event with your webhook secret, exactly as Salla does, and sends it to your server:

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

1. **Install.** Start the server and the tunnel, then install the app on your demo store. Open the app in the dashboard: the plan shows **غير مشترك** and you can't add products yet.
2. **A trial.** In the Portal, use **Test Plans** (see [Pricing Plans and Trials](https://docs.salla.dev/doc-2472803)) and press **Install** on **Install Trial**. Reload the app: the plan shows **تجربة** with its end date. Under **منتجات التأجير**, add 5 products. The add button stops at **5 / 5**.
3. **Rent something.** Open one of those products on your demo store. Pick three days and press **احجز هذه الأيام**. The cart has the product with quantity 3. Complete the order. In the app, the booking is under **الحجوزات**. Open the product page again: those days are listed as fully booked if the product has one unit.
4. **The add-ons.** Test Plans sends the trial and plan events. For add-ons, use the script above (your store's id is the `merchant` in any event your server received):

   ```bash
   node send-test-event.mjs <merchant_id> app.subscription.started more-items
   ```

   Add a sixth product. Then send it for `deposits`: the late fee and deposit fields unlock.
5. **Cancel, then expire.** Press **Subscribe** on a plan in Test Plans, then cancel it with the script:

   ```bash
   node send-test-event.mjs <merchant_id> app.subscription.canceled
   ```

   The app shows **ملغى · يعمل حتى** with the end date, and customers can still book. Press **End** on the plan in Test Plans: the notice appears, and the product pages go back to the theme's normal add-to-cart.
6. **Drift on purpose.** Stop your server, start the plan again with Test Plans, and start the server. The event never arrived, so the app still says the plan ended. Press **تحقق من اشتراكك**: Rentals asks Salla, turns the plan back on, and logs the fix in the card.

The tutorial has the full walkthrough: https://docs.salla.dev/doc-2472739

## Files

| File | What it does |
| --- | --- |
| `billing.js` | Billing events to stored state, the access check (`canUse`), and the reconcile job |
| `rentals.js` | Availability, 30-minute holds, bookings from orders, returns and late fees |
| `salla.js` | Calls the Salla API with each store's token, refreshing it safely |
| `db.js` | The SQLite tables |
| `server.js` | Webhooks, the merchant API, the store API and the embedded page |
| `snippet.js` | The date picker on the product page |
| `app.html` | The merchant's page inside the Salla dashboard |

## Good to know

- Access is never decided by an event. Events are stored, and every paid feature checks the stored state at that moment, so a cancelled plan keeps working until its paid period ends.
- Older events never overwrite newer ones, so late or retried deliveries are harmless.
- Each booked day is one unit of the product, so Salla's checkout charges the right total.
