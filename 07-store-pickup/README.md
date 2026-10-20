# Store Pickup

A Salla app that lets a merchant offer store pickup. Its settings form uses every core field type (switch, text, email, link, secret, whole number, decimal, time, date, multi choice, single choice, dropdown, colour, image), and the server turns Salla's raw values into one clean, typed config.

An embedded page in the Salla dashboard, **Pickup settings check**, shows that config to the merchant: whether pickup is open right now, the pickup days and hours, the fee, the contact details, and how the pickup badge looks to customers.

![Pickup settings check](screenshot.png)

## What you need

- Node.js 22 or later
- A Salla Partners account with a demo store
- A public HTTPS address for your computer while you test, for example a Cloudflare tunnel:
  `cloudflared tunnel --url http://localhost:3000`

## Set up the app in the Partners Portal

1. Create an app (type **App**).
2. **App Scopes:** keep the default **Basic Information: read**. Nothing else is needed.
3. **Webhooks:** set the URL to `https://YOUR-TUNNEL/webhooks/salla` and the security strategy to **Signature**. Copy the **Webhook Secret**. You don't subscribe to any store events: `app.store.authorize`, `app.settings.updated` and `app.uninstalled` are sent to every app.
4. **App Settings:** paste the contents of `settings-form.json` into the form builder's JSON editor and save.
5. **App Pages:** turn on embedded mode and add a page with the route `pickup-check` and the iframe URL `https://YOUR-TUNNEL/app`.

## Run it

```bash
npm install
cp .env.example .env   # then fill in SALLA_APP_ID and SALLA_WEBHOOK_SECRET
npm start
```

The server listens on port 3000 (set `PORT` to change it).

Run the settings tests:

```bash
npm test
```

## Test it

1. Install the app on your demo store. Salla sends `app.store.authorize` and the server logs `Saved tokens for store ...`.
2. Open the app's settings in the store dashboard, fill in every field and save. The server logs `Saved pickup settings for store ...`.
3. Open the app's page in the dashboard. You see whether pickup is open now, your days and hours, the fee, the contact details and a preview of the pickup badge.
4. Untick every pickup day and save. Click **Refresh** on the page: it shows a warning that customers can't use pickup.

## Files

| File | What it does |
|---|---|
| `server.js` | Receives signed webhooks, saves tokens and settings per store, verifies the dashboard token, serves the page |
| `settings.js` | `normalizeSettings` (raw values to a typed config), `pickupStatus` (open now?) and `settingsChecks` |
| `app.html` | The embedded page, built with the Salla Embedded SDK |
| `settings-form.json` | The settings form to paste into the Partners Portal |
| `test/settings.test.js` | Tests for `settings.js` |
