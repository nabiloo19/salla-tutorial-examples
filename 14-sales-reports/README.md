# Sales Reports for Salla

Report Builder lets your app add charts to the merchant's **Reports** dashboard in Salla, with no front-end code. You provide a small API that returns JSON; Salla draws the chart.

This is the finished code of the tutorial **A Sales Dashboard with Report Builder**: https://docs.salla.dev/doc-2472799

## What you need

- Node.js 22 or later
- A Salla Partners account with a demo store
- A public HTTPS address for your computer while you test, for example `cloudflared tunnel --protocol http2 --url http://localhost:3000`

## Set up the app

With the [Salla Partners MCP](https://docs.salla.dev/doc-2228620) connected, send your AI agent this prompt, with your own brand and address:

```text
Using the Salla Partners MCP, create a public app called "<Your brand> Sales Reports" in the
Manage Store category. Give it read access to orders and read and write access to webhooks.
Set its webhook to https://YOUR-ADDRESS/webhooks/salla with the signature strategy and
subscribe it to order.created. Then give me the webhook secret and the install link for my
demo store.
```

Or follow the setup step of the tutorial in the Partners Portal by hand.

## Run it

```bash
npm install
cp .env.example .env   # then fill in the values
npm start
```

The server listens on port 3000 (change it with `PORT`).

| Variable | Where it comes from |
| --- | --- |
| `SALLA_APP_ID` | your app in the Partners Portal |
| `SALLA_WEBHOOK_SECRET` | your app in the Partners Portal |

## Test it

While you build, the **preview** in Report Creator is where you see your reports with a demo store's real data. Place a few test orders at different prices and with different payment methods, then pick the store again to refresh the preview.

Merchants see your reports in their dashboard once your app is published: Salla shows a report on the merchant dashboard after it's published. A demo store with your unpublished app doesn't show them in its Reports page.

The tutorial has the full walkthrough: https://docs.salla.dev/doc-2472799
