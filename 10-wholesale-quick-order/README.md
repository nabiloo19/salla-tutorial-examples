# Wholesale Quick Order (طلب الجملة السريع) for Salla

Wholesale buyers order many products and sizes from one table: type the quantities, watch the total, press **Add all to cart**. No more opening products one by one. Only customers in the merchant's wholesale customer group see the table, and the merchant sets a minimum order (an amount or a number of pieces).

It is also a complete example of an **onboarding step that checks its own fields**: the step's App Function runs the instant checks first, then one bounded check against the store's real customer groups, reports every problem under its own field, and hands the clean values to your server.

![The quick order table on a store](screenshot.png)

## What you need

- Node.js 22 or later
- A Salla Partners account with a demo store
- A public HTTPS address for your computer while you test, for example `cloudflared tunnel --url http://localhost:3000`

## Set up the app in the Partners Portal

1. Create an app (type: General app).
2. **App Scope**: Customers `read` and Products `read` (Basic Information `read` is there by default).
3. **App Keys**: keep **Easy Mode**. The store's tokens arrive in the `app.store.authorize` webhook.
4. **Webhooks**: URL `https://YOUR-ADDRESS/webhooks/salla`, security strategy **Signature**.
5. **App Settings**: one field, id `function_secret`, type text, format password, not public, not required. Your server fills it in for each store.
6. **App Onboarding Steps**: a required step with the slug `wholesale` and three fields:
   - `wholesale_group`: text, required (the group's name as it appears under Customers, Customer Groups)
   - `minimum_type`: radio list, required, options `amount` (مبلغ) and `quantity` (عدد قطع)
   - `minimum_value`: text, required
7. **App Functions**: open the step's function (`app.onboarding.step.creating.wholesale`), paste `functions/wholesale.ts`, change `BACKEND_URL` to `https://YOUR-ADDRESS`, and save.
8. **App Snippets**: add a snippet, paste `snippet.js`, and change `BASE` at the top to `https://YOUR-ADDRESS`.
9. Copy the App ID, Client ID, Client Secret and Webhook Secret.

## Run it

```bash
npm install
cp .env.example .env   # then fill in the values from the Portal
npm start
```

The server listens on port 3000 (change it with `PORT`) and keeps its data in `wholesale.db`.

Check the step's rules on your machine, with no Salla and no server:

```bash
npm run test:step
```

## Test it

1. In your demo store, create a customer group under **Customers, Customer Groups**, for example **عملاء الجملة**, and add a customer to it.
2. Point the webhook URL at your tunnel, install the app on the demo store, and wait for `Store ... connected` in the server log. The onboarding step opens.
3. Type `عملاء جملة` (a group that doesn't exist) and `abc` as the minimum, and save. Both fields show an error together, and the group error lists your store's real groups.
4. Type `عملاء الجملة`, choose **مبلغ**, type `١٠٠٠` and save. The step says it saved, and the server log shows `wholesale rule saved`.
5. On the store, log in as the customer in the group. The **طلب الجملة** button appears. Fill a few quantities: the button stays off until the total reaches 1000. Press it, and every line lands in the cart.
6. Log in as a customer outside the group. There's no button.

The tutorial has the full walkthrough: https://docs.salla.dev/doc-2472733

## Files

| File | What it does |
| --- | --- |
| `functions/wholesale.ts` | The onboarding step's App Function: instant checks, the customer group check, the hand-off to your server |
| `test-step.ts` | Runs that function on your machine against made-up stores |
| `server.js` | The webhook, the endpoint the function calls, and the two routes the snippet calls |
| `salla.js` | Merchant API calls with a token refresh that runs once at a time, the function secret, checking a customer |
| `catalog.js` | Turns products and their variants into rows for the table |
| `db.js` | The SQLite tables: stores and tokens, the wholesale rule |
| `snippet.js` | The button and the quick order table on the store (paste it into the Portal) |

## Good to know

- Salla also has a built-in wholesale **price quote** request. This app is different: customers order at once, at your set prices.
- The App Function calls the Merchant API with no `Authorization` header: Salla signs the call for the store.
- Customers are checked with `GET https://api.salla.dev/store/v1/auth/user` and the customer's login token. The Twilight SDK uses this endpoint, but it is not in Salla's public docs.
- Products with text or file options, and services or digital products, are left out of the table: they need their own page.

## License

MIT
