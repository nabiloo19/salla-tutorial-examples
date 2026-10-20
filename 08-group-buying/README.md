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

1. With the server running, run the attack test in a second terminal:

   ```bash
   npm run attack
   ```

   Every line should say `PASS`. It tries a made-up Salla token, an edited session, an expired session, another store's data, a made-up customer token and a customer id in the request body.
2. Install the app on your demo store, open it from the dashboard menu and create a group deal.
3. Open the product on the store while logged in as a customer, press **ابدأ مجموعة**, and open the group link in another browser with a second customer account to join.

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
