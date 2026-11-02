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

1. **Install version 1 on your demo store.** In the Partners Portal, open your app, find your demo store in the testing section and click **Install App**. Approve the install in the store dashboard.
2. **Watch your terminal.** You should see `Saved tokens for store 123456789 (settings.read orders.read offline_access)`. No `customers.read` yet.
3. **Open the app.** In the demo store dashboard, open your installed apps and click Best Sellers. You see this month's orders, items sold and top products. The **Loyal customers** card says **فعّل بطاقة العملاء الأوفياء** (Turn on Loyal customers) and lists the update steps. Nothing on the page fails, and your terminal shows no errors.

This is what every merchant who installed version 1 sees after you ship version 2, until they update.

The tutorial has the full walkthrough: https://docs.salla.dev/doc-2480612

## Files

- `server.js`: webhooks (tokens and granted scope per store), introspect check, Merchant API calls, best sellers and loyal customers.
- `app.html`: the page inside the dashboard, Arabic first, light and dark.

Access tokens expire. This sample doesn't renew them. To keep an installed store working for longer, add token refresh as shown in the "Keep Access Tokens Fresh" tutorial and the [Authorization](https://docs.salla.dev/authorization) guide.
