# Recent Sales Popup (المبيعات الأخيرة) for Salla

A small box slides in at the bottom of the store: "سارة من الرياض اشترت عطر العود الملكي، قبل ساعتين" (Sara from Riyadh bought Royal Oud, two hours ago). It uses only real orders from the last 48 hours, and on a product page that product's own sales come first. When there are no recent sales it shows nothing.

It is the smallest complete Salla app: one webhook, one table, one snippet.

![The popup on a store](screenshot.png)

## What you need

- Node.js 22 or later
- A Salla Partners account with a demo store
- A public HTTPS address for your computer while you test, for example `cloudflared tunnel --protocol http2 --url http://localhost:3000`

## Set up the app in the Partners Portal

1. Create an app (type: General app). See [Create an App in the Partners Portal](https://docs.salla.dev/doc-439059).
2. **App Scope**: Orders `read` and Webhooks `read and write` (Basic Information `read` is there by default).
3. **App Keys**: keep **Easy Mode**.
4. **Webhooks**: URL `https://YOUR-ADDRESS/webhooks/salla`, security strategy **Signature**, and add the store events `order.created` and `order.cancelled`. Copy the Webhook Secret.
5. **App Snippets**: add a snippet, paste `snippet.js`, and change `BASE` at the top to `https://YOUR-ADDRESS`.

## Run it

```bash
npm install
cp .env.example .env   # then paste your Webhook Secret
npm start
```

The server listens on port 3000 (change it with `PORT`) and keeps its data in `sales.db`.

## Test it

1. Install the app on your demo store.
2. Place an order on the store, or create one in the dashboard. Your server log stays quiet: that's normal.
3. Open the store and wait about 8 seconds. The popup shows the order: the customer's first name, the product, and "قبل دقيقة".
4. Open that product's page: its sale comes first.
5. Press ✕, then open another page: no popup. Open the store in a new tab: it's back.
6. Cancel the order in the dashboard and reload the store: the popup is gone.

The tutorial has the full walkthrough: https://docs.salla.dev/doc-2500195

## Files

| File | What it does |
| --- | --- |
| `server.js` | Receives `order.created` and `order.cancelled`, keeps the latest sales, answers the snippet |
| `snippet.js` | The popup on the store (paste it into the Portal) |

## Good to know

- Only a customer's first name, city and gender (for the right Arabic verb, اشترى or اشترت) leave your server. Never a full name, phone number or email.
- A customer with no name shows as "أحد العملاء" (a customer), and no city means no "من ..." part.
- Change the timings at the top of `snippet.js`: first popup after 8 seconds, each one for 6 seconds, at most 4 per page.

## License

MIT
