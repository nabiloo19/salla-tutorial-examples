# Sales Trend report for Salla

A Report Builder data source: a Plot report in the merchant's Reports dashboard with the last 30 days of sales, the total, and the change against the 30 days before. The numbers come from a daily rollup the server builds ahead of time, so every report call answers fast.

## What you need

- Node.js 22 or later
- A Salla Partners account with a demo store
- A public HTTPS address for your computer while you test, for example `cloudflared tunnel --protocol http2 --url http://localhost:3000`

## Set up the app in the Partners Portal

1. Create an app (type: General app). Keep **Easy Mode**.
2. **App Scope**: Orders `read`.
3. **Webhooks**: URL `https://YOUR-ADDRESS/webhooks/salla`, security strategy **Signature**. Copy the Webhook Secret.
4. **Report Creator**: a **Plot** report with the URL `https://YOUR-ADDRESS/reports/sales-trend?store_id={store_id}` and the map `@.{value: data.value, change: data.change, unit: data.unit, plot: data.plot}`.

## Run it

```bash
npm install
cp .env.example .env   # then fill in the values
npm start
```

## Test it

In your app's **Report Creator**, create a report with display type **Plot**. Enter the URL with the `{store_id}` placeholder, `https://your-app.com/reports/sales-trend?store_id={store_id}`: Salla fills it in and only then sends the token. Put the expression above in the **map** field, pick a demo store to preview, and save. The preview fetches again only when you pick a store.

Merchants see the report in their dashboard once your app is published. Until then, the preview is where you check it.

The tutorial has the full walkthrough: https://docs.salla.dev/doc-2472756
