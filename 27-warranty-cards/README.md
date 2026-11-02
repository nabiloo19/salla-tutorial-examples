# Warranty Cards (بطاقات الضمان) for Salla

Every completed order of a covered product gets a digital warranty card. The buyer opens it from their email, sees how long the warranty has left, and files a claim from the card. The merchant handles claims inside the Salla dashboard: repair, replace or reject, with a reply the customer sees. Refunded products lose their card automatically.

It is also a complete example of **forwarding purchases with Cloud Mode**: two App Functions on e-commerce events send every completed order and every refund from Salla's servers to yours, so nothing depends on the customer's browser.

![The warranty card a customer opens](screenshot.png)

## What you need

- Node.js 22 or later
- A Salla Partners account with a demo store
- A public HTTPS address for your computer while you test, for example `cloudflared tunnel --protocol http2 --url http://localhost:3000`
- Optional: a [Resend](https://resend.com) account to email the cards. Without it, the merchant copies each card link from the dashboard.

## Set up the app in the Partners Portal

1. Create an app (type: General app).
2. **App Scope**: Orders `read` (Basic Information `read` is there by default).
3. **App Keys**: keep **Easy Mode**.
4. **Webhooks**: URL `https://YOUR-ADDRESS/webhooks/salla`, security strategy **Signature**. Copy the Webhook Secret.
5. **App Settings**: three fields:
   - `warranty_months`: number, integer, default `12`, 1 to 60
   - `warranty_categories`: text, not required (category names separated by commas; empty means every product)
   - `sync_secret`: text, format password, not required (your server fills it in)
6. **App Functions**: add `functions/forward-purchase.ts` on **Order Completed** and `functions/forward-refund.ts` on **Order Refunded** (both under e-commerce events). Change `SERVER_URL` in each to `https://YOUR-ADDRESS`.
7. **Embedded Pages**: add a page with the URL `https://YOUR-ADDRESS/app`.

## Run it

```bash
npm install
cp .env.example .env   # then fill in the values
npm start
```

The server listens on port 3000 (change it with `PORT`) and keeps its data in `warranty.db`.

## Test it

1. **Install.** Start the server and the tunnel, then install the app on your demo store. Within seconds your server writes the store's secret. Open the app in the dashboard: there are no cards yet.
2. **A completed order.** Open your demo store in a private window, buy a product and complete the order. In the store dashboard, mark the order **Completed**. Refresh the app: the card is under **البطاقات**.
3. **The customer's side.** Copy the card link and open it on your phone. File a claim. It appears under **طلبات الضمان** in the dashboard.
4. **Decide.** Approve the claim with **قبول: استبدال** and a reply. Reload the card on your phone: the customer sees the decision and your reply.
5. **Refund.** Refund the order. The card now says **ملغى بعد الاسترجاع**, and the claim form is gone.
6. **A forged request.** Send a purchase to `/salla/purchases` with a wrong `Authorization` header. Your server answers `401`.

The tutorial has the full walkthrough: https://docs.salla.dev/doc-2480619

## Files

| File | What it does |
| --- | --- |
| `functions/forward-purchase.ts` | App Function on Order Completed: picks the covered products and sends them to your server |
| `functions/forward-refund.ts` | App Function on Order Refunded: sends the refunded products |
| `server.js` | Install, the two function endpoints, emails, the card page API and the dashboard API |
| `card.html` | The warranty card the customer opens, with the claim form |
| `app.html` | The merchant's page inside the Salla dashboard |

## Good to know

- Only the buyer's first name and email reach your server: the name goes on the card, the email delivers it.
- Card links use 12 random characters, so nobody can guess another customer's card.
- One card per product per order. Salla can deliver an event more than once; the second time makes no new cards.

## License

MIT
