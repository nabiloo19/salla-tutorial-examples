# Delivery Tracker onboarding for Salla

A three-step onboarding that runs when a merchant installs the app: connect their tracking account (required), describe the business (required), and choose notifications (optional). Each step's App Function checks the form and saves it to this server.

It is also a complete example of **securing onboarding steps**: every store gets its own secret on install, and the server only accepts saves that carry that store's secret.

## What you need

- Node.js 22 or later
- A Salla Partners account with a demo store
- A public HTTPS address for your computer while you test, for example `cloudflared tunnel --protocol http2 --url http://localhost:3000`

## Set up the app in the Partners Portal

1. Create an app (type: General app). Keep **Easy Mode**.
2. **Webhooks**: URL `https://YOUR-ADDRESS/webhooks/salla`, security strategy **Signature**. Copy the Webhook Secret. No store events needed.
3. **App Settings**: one field `function_secret`: text, format password, not public, not required. Your server fills it in.
4. **App Onboarding Steps**, in this order:
   - `connectaccount`, required: `account_email` (email), `api_key` (password)
   - `businessdetails`, required: `business_type` (dropdown: retail, food, services), `daily_orders` (integer 1 to 100000)
   - `notifications`, optional: `notify_email` (email), `daily_summary` (checkbox)
5. **App Functions**: add `functions/<slug>.ts` as each step's function. Set `SERVER_URL` in each to `https://YOUR-ADDRESS`.

## Run it

```bash
npm install
cp .env.example .env   # then fill in the values
npm start
```

The server listens on port 3000 (change it with `PORT`) and keeps its data in `onboarding.db`.

## Test it

Start the server with `node server.js`, start your tunnel, and make sure the webhook URL and every `SERVER_URL` use the tunnel's address.

1. **Install.** Under **App Testing**, click **Install App** next to a demo store. Your server prints `Store … connected`, and the onboarding opens with your three steps in order.
2. **A wrong key.** In step 1, enter a key that doesn't start with `dt_`. The error **هذا المفتاح غير صحيح** appears under the key. Then enter `dt_` followed by at least 17 more characters: you move on.
3. **Required steps block.** Try to finish without step 2. You can't activate the app until it's saved.
4. **Skip the optional step.** Leave step 3 empty. The app still activates, and your server prints `-> ready`.
5. **Submit twice.** Open the step again, change the number of orders and save. Your table still has one row for the store, with the new number.
6. **A forged save.** Send `POST /onboarding/connectaccount` with any merchant id and no `Authorization` header. Your server answers `401`.

The tutorial has the full walkthrough: https://docs.salla.dev/doc-2480615

## Files

| File | What it does |
| --- | --- |
| `server.js` | Install (tokens + the store's secret), the three step endpoints, and `onboardingStatus` |
| `salla.js` | Token refresh and writing the secret into the store's settings |
| `db.js` | The SQLite tables |
| `functions/*.ts` | The three onboarding step functions |

`verifyAccount` in `server.js` stands for your own service: replace it with a call to your API.
