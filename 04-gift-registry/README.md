# Gift Registry (قائمة الهدايا) for Salla

A couple getting married, or new parents, make a gift list from the store's products and share one link. Friends open the link, see what's still needed, and buy a gift. The list shows what's already bought, so nobody buys the same gift twice. For the merchant, one list brings many buyers.

It is also a complete example of **Custom Mode OAuth**: the merchant connects the store through your own `/connect` and `/callback`, your server swaps the code for tokens, finds the store with `user/info`, saves the tokens per store, and refreshes them one caller at a time (each refresh token works once).

![A gift list on the store](screenshot.png)

> **Note:** Custom Mode is for development and testing, or for a published app with a clear reason to need it. An app for the Salla App Store should use Easy Mode, where tokens arrive in the `app.store.authorize` webhook.

## What you need

- Node.js 22 or later
- A Salla Partners account with a demo store
- A public HTTPS address for your computer while you test, for example `cloudflared tunnel --url http://localhost:3000`

## Set up the app in the Partners Portal

1. Create an app (type: General app).
2. **App Scope**: Products `read`, Orders `read`, Webhooks `read and write` (Basic Information `read` is there by default). They must match `SCOPES` in `salla.js`.
3. **App Keys**: choose **Custom Mode** and set the callback URL to `https://YOUR-ADDRESS/callback`. Start the server first: Salla sends merchants there as soon as it is saved.
4. **Webhooks**: URL `https://YOUR-ADDRESS/webhooks/salla`, security strategy **Signature**, and subscribe to the store event `order.created`.
5. **App Snippets**: add a snippet and paste the contents of `snippet.js`. First change `BASE` at the top to `https://YOUR-ADDRESS`.
6. Copy the Client ID, Client Secret and Webhook Secret.

## Run it

```bash
npm install
cp .env.example .env   # then fill in the values from the Portal and your address
npm start
```

The server listens on port 3000 (change it with `PORT`) and keeps its data in `registry.db`.

## Test it

1. **Connect from your app.** Open `/connect`, sign in to your demo store and approve. You see "تم ربط" and your store's name, and the `stores` table in `registry.db` has its tokens.
2. **Refresh the callback page.** Reload the success page. The page says "متجرك مربوط مسبقاً" (Your store is already connected). Salla rejected the reused code with `invalid_grant`, and the callback recognised it.
3. **Install from Salla's side.** Uninstall the app from the demo store, then install it from the Portal's demo store list. If the store won't let you reinstall straight away, wait a few minutes. The callback has no cookie this time, and the store still connects.
4. **Make a gift list.** On the store, log in as a customer and open a product without options. Under the add-to-cart button, pick زواج or مولود جديد, type a name and press **أنشئ القائمة وأضف هذا المنتج**. Add one more product from its page, then press **عرض قائمتي** and copy the link with **انسخ الرابط**.
5. **Buy a gift as a friend.** Open the link in a private window and log in as a second customer. Press **اشترِ هذه الهدية**: the product lands in the cart with the `#GL-` note. Complete the order. Open the link again: the gift shows **تم شراؤها** (Bought) and the count goes up.

The tutorial has the full walkthrough: https://docs.salla.dev/doc-2480611

## Files

| File | What it does |
| --- | --- |
| `server.js` | `/connect`, `/callback`, the webhook, and the store API routes |
| `salla.js` | Everything that talks to Salla: the OAuth flow, `user/info`, the token refresh with a lock, Merchant API calls, checking a customer |
| `db.js` | The SQLite tables: stores and tokens, lists, items, holds |
| `registry.js` | The store API the snippet calls, and what happens on `order.created` |
| `snippet.js` | The box on product pages and the gift list page (paste it into the Portal) |

## How a purchase is tied to a list

When a friend presses **Buy this gift**, the server holds one piece for them for 30 minutes and returns a short code. The snippet adds the product to the cart with a note such as `#GL-1A2B3C4D هدية لقائمة: ...`. Salla keeps the note on the order item and sends it back in the `order.created` webhook (`items[].notes`), where the server finds the code and marks the gift bought. The merchant also sees the note on the order.

## Good to know

- Customers are checked with `GET https://api.salla.dev/store/v1/auth/user` and the customer's login token. The Twilight SDK uses this endpoint, but it is not in Salla's public docs.
- Products with options (size, color) can't be added in this version.
- A cancelled order doesn't put the gift back on the list.
- Tokens are stored in plain text in SQLite to keep the example short. Encrypt them at rest in production.
