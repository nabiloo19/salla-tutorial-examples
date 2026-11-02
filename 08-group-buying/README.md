# Group Buying (الشراء الجماعي) for Salla

Customers bring their friends, and the store gets new customers for free. The merchant picks a product, a group size, a group price and a time limit. A customer starts a group on the product page and shares it on WhatsApp. If the group fills in time, every member gets a single-use coupon for the group price. If it doesn't, nobody pays anything.

It is also a complete example of how to **authenticate an embedded page**: the dashboard page trades Salla's short-lived token for its own session, and the store id always comes from Salla's answer, never from the browser.

![The Group Buying dashboard inside Salla](screenshot.png)

## What you need

- Node.js 22 or later
- A Salla Partners account with a demo store
- A public HTTPS address for your computer while you test, for example `cloudflared tunnel --url http://localhost:3000`

## Set up the app in the Partners Portal

1. Create an app (type: General app).
2. **App Scopes**: Products `read`, Marketing `read_write` (Basic Information `read` is there by default).
3. **Webhooks**: URL `https://YOUR-ADDRESS/webhooks/salla`, security strategy **Signature**. The app events (`app.store.authorize`, `app.uninstalled`) arrive on their own; no store events are needed.
4. **Embedded App**: turn it on and add a page with route `group-deals` and iframe URL `https://YOUR-ADDRESS/app`.
5. **App Snippets**: add a snippet and paste the contents of `snippet.js`. First change `BASE` at the top to `https://YOUR-ADDRESS`.
6. Copy the App ID, Client ID, Client Secret and Webhook Secret from the app page.

## Run it

```bash
npm install
cp .env.example .env   # then fill in the values from the Portal
npm start
```

The server listens on port 3000 (change it with `PORT`).

## Test it

1. **Run the attack test.** Keep the server running and, in a second terminal, run:

   ```bash
   npm run attack
   ```

   Every line should say `PASS`:

   ```text
   Merchant side (the embedded page)
   PASS  A made-up Salla token gets no session
   PASS  No session: can't read the dashboard data
   PASS  Store A's session edited to say store B is rejected
   PASS  An expired session is rejected
   PASS  Store A sees its own deal and not store B's
   PASS  Store A can't stop store B's deal
   PASS  Store B's deal is still live

   Customer side (the snippet)
   PASS  A made-up customer token can't start a group
   PASS  A customer_id in the body doesn't join anyone
   PASS  Store B's group still has one member
   PASS  Store B's group can't be read through store A
   PASS  A store without the app gets nothing

   All checks passed. Every answer came from Salla, not from the browser.
   ```
2. **Open the app in the dashboard.** Install the app on your demo store and open it from the dashboard menu. You should see the title **الشراء الجماعي**, a **عرض جديد** button at the top, and the empty state.
3. **Create a group deal.** Press **عرض جديد**, search for a product, pick 3 people, a lower group price and 48 hours, then press **ابدأ العرض**. A green message appears and the deal shows under **العروض الحالية**.
4. **Watch the session end.** Stop the server, start it again with `SESSION_MINUTES=1 npm start`, and reopen the app. Press **عرض جديد**, pick a product, wait a little over a minute, then press **ابدأ العرض**. The page reloads with a fresh Salla token, your form is still filled, and a message asks you to press the button again.
5. **Start a group as a customer.** Open the product on your store and log in as a customer. Press **ابدأ مجموعة**. You see 1 of 3 seats taken, the time left, **شارك على واتساب** and **انسخ رابط المجموعة**. Press **انسخ رابط المجموعة** to copy the group link.
6. **Fill the group.** Open the group link in another browser, log in with a second customer account and press **انضم لهذه المجموعة**. Do the same with a third account. The box says **اكتملت المجموعة!** and shows a code. Apply it in the cart: the price drops to the group price. Back in the dashboard, the group is under **اكتملت**.

The tutorial has the full walkthrough: https://docs.salla.dev/doc-2472731

## Files

| File | What it does |
| --- | --- |
| `server.js` | Webhooks, the session exchange, the merchant API and the store API |
| `session.js` | Makes and checks our own signed session |
| `groups.js` | The database and the group rules |
| `app.html` | The embedded dashboard page |
| `snippet.js` | The box on the product page (paste it into the Portal) |
| `attack-test.js` | `npm run attack`: what an attacker tries |

## What is verified and what isn't

- **Merchant**: Salla's introspect endpoint tells the server which store opened the page. The browser never says which store it is.
- **Customer**: the server asks Salla's store API (`GET https://api.salla.dev/store/v1/auth/user` with the customer's login token and the store id) who the customer is. So a join needs a real, logged-in customer account of that store, and each account counts once per group.
- **Not verified**: that the accounts belong to different people. Someone with several phone numbers can make several accounts. The cost to the merchant is capped: one single-use coupon per seat, for this product only.
