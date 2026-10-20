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

Use **Test Plans** on your demo store to start, renew, cancel and expire the plan and each add-on.

1. Install the app and start the trial. Open the app: **الباقة** shows **تجربة**.
2. Under **منتجات التأجير**, add a product with 2 units.
3. Open the product on the store, pick three days and press **احجز هذه الأيام**. Complete the order: the booking shows under **الحجوزات**.
4. Buy the `deposits` add-on: the deposit and late fee fields open.
5. Expire the plan: the product page is a normal product page again, and your bookings are kept.
6. Stop the server, run `sqlite3 rentals.db "UPDATE subscriptions SET status = 'inactive' WHERE item_type = 'plan'"`, start it, and press **تحقق من اشتراكك**: the plan is active again.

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
