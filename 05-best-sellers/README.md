# Best Sellers (الأكثر مبيعا)

A Salla app that shows, inside the merchant dashboard, this month's top 10 best selling products. Version 2 adds a **Loyal customers** card (customers who bought this month and have 3 or more orders), which needs a new permission: Customers read.

![Best Sellers in the Salla dashboard](screenshot.png)

This is the code for the Salla docs tutorial **Add a Feature That Needs a New Scope**. It shows how to add a feature that needs a scope your live app doesn't have yet, without breaking the stores that haven't approved it. Stores without the new scope see a friendly card that asks the merchant to update the app:

![The Loyal customers card on a store that hasn't updated yet](screenshot-needs-update.png)

## Prerequisites

- Node.js 22 or later
- A verified Salla Partners account and a demo store
- A tunnel to expose your laptop, for example `cloudflared` (`brew install cloudflared`)

## Set up the app in the Partners Portal

1. Create a **Public App** in [portal.salla.partners](https://portal.salla.partners).
2. **App Scope:** choose **Basic Information: Read** and **Orders: Read**. This is version 1, the version your merchants already have.
3. **Webhooks:** set the Webhook URL to `YOUR_TUNNEL_URL/webhooks/salla` and the security strategy to **Signature**. Keep the authorization mode on **Easy Mode**. You don't need to subscribe to any store event: `app.store.authorize`, `app.updated` and `app.uninstalled` reach your webhook on their own.
4. **Embedded Pages:** add a page with the route `best-sellers`, the URL `YOUR_TUNNEL_URL/app`, and mark it as the default page.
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
cloudflared tunnel --protocol http2 --url http://localhost:3000
```

Put the `https://...trycloudflare.com` address it prints in the Webhook URL and the embedded page URL (steps 3 and 4 above).

## Test it

Part 1, a store without the new scope:

1. In the Partners Portal, install the app on your demo store.
2. Your terminal prints `Saved tokens for store <id> (settings.read orders.read offline_access)`.
3. Open the app in the demo store dashboard. You see this month's best sellers, and the **Loyal customers** card asks you to update the app. Nothing fails.

Part 2, add the scope:

4. In the Partners Portal, open **App Scope**, set **Customers** to **Read**, and save.
5. In the demo store dashboard, open your installed apps, choose **Reauthorize** on the app, and approve the new permission.
6. Your terminal prints `Saved tokens for store <id>` with `customers.read` in the scope.
7. Open the app again (or click **Refresh** (تحديث)). The **Loyal customers** card now lists your repeat customers.

Uninstall the app to finish. Your terminal prints `Removed store <id>`.

## Files

- `server.js`: webhooks (tokens and granted scope per store), introspect check, Merchant API calls, best sellers and loyal customers.
- `app.html`: the page inside the dashboard, Arabic first, light and dark.

Access tokens expire. This sample doesn't renew them. To keep an installed store working for longer, add token refresh as shown in the "Keep Access Tokens Fresh" tutorial and the [Authorization](https://docs.salla.dev/authorization) guide.
