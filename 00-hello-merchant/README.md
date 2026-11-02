# Today at a Glance (اليوم في متجرك)

A small Salla app that runs on your own server. When a merchant opens it in the Salla dashboard, it greets the store by name and shows today's orders count, today's sales and today's latest five orders.

![Today at a Glance in the Salla dashboard](screenshot.png)

This is the code for the Salla docs tutorial **Build an App with Your Own Server**. It shows the four things almost every Salla app does: receive the store's access token in a webhook (Easy Mode), verify that webhooks really come from Salla, verify who opens the dashboard page (introspect), and call the Merchant API for that store.

## Prerequisites

- Node.js 22 or later
- A verified Salla Partners account and a demo store
- A tunnel to expose your laptop, for example `cloudflared` (`brew install cloudflared`)

## Set up the app in the Partners Portal

1. Create a **Public App** in [portal.salla.partners](https://portal.salla.partners).
2. **App Scope:** choose **Basic Information: Read** and **Orders: Read**. Nothing else.
3. **Webhooks:** set the Webhook URL to `YOUR_TUNNEL_URL/webhooks/salla` and the security strategy to **Signature**. Keep the authorization mode on **Easy Mode**. You don't need to subscribe to any store event: `app.store.authorize` and `app.uninstalled` reach your webhook on their own.
4. **Embedded Pages:** add a page with the route `today`, the URL `YOUR_TUNNEL_URL/app`, and mark it as the default page.
5. Copy the **App ID** and the **Webhook Secret**.

No App Settings, App Functions or snippets are needed.

## Configure and run

```bash
npm install
cp .env.example .env   # then put your App ID and Webhook Secret in .env
npm start              # runs on port 3000, or the PORT in .env
```

In a second terminal:

```bash
cloudflared tunnel --url http://localhost:3000
```

Put the `https://...trycloudflare.com` address it prints in the Webhook URL and the embedded page URL (step 3 and 4 above).

## Test it

1. **Install on your demo store.** In the Partners Portal, open your app, find your demo store in the testing section and click **Install App**. Approve the install in the store dashboard.
2. **Watch your terminal.** You should see `Saved tokens for store 123456789`. That is the `app.store.authorize` webhook arriving.
3. **Open the app.** In the demo store dashboard, open your installed apps and click Hello Merchant. Your page loads inside the dashboard and greets the store by name.

The tutorial has the full walkthrough: https://docs.salla.dev/doc-2483012

## Files

- `server.js`: webhooks, token storage (SQLite in `tokens.db`), introspect check, Merchant API calls.
- `app.html`: the page inside the dashboard, Arabic first, light and dark.

Access tokens expire. This sample doesn't renew them. To keep an installed store working for longer, add token refresh as shown in the "Keep Access Tokens Fresh" tutorial and the [Authorization](https://docs.salla.dev/authorization) guide.
