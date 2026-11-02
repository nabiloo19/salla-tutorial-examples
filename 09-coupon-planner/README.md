# Coupon Planner (مخطط الكوبونات)

A Salla embedded app that helps a merchant plan coupons for the Saudi seasons: National Day, Founding Day, Flag Day, Ramadan, Eid al-Fitr, Eid al-Adha, White Friday and back to school.
It runs inside the Salla dashboard with three views (Overview, Coupons, Calendar) in the dashboard's own sub-navigation, and creates real coupons in the store through the Merchant API.

![Coupon Planner overview](screenshot.png)

This is the example app of the Salla docs tutorial **Build a Multi-Page Embedded App**.

## What it shows

- Several views in one embedded page, routed with the URL hash and shown as tabs in the dashboard's sub-navigation.
- A top bar button that changes per view (**New coupon**, then **Create coupon** with a **Cancel** dropdown).
- Native toasts, loading and a danger confirm dialog from the Embedded SDK.
- The dashboard token verified once on the server (introspect), then a short signed session for every call.
- Create, read and delete coupons through the Merchant API, with SQLite for tokens, seasons and an activity log.

## Prerequisites

- Node.js 22 or later.
- A Salla Partners account and a demo store.
- A public HTTPS address for your laptop, for example `cloudflared tunnel --protocol http2 --url http://localhost:3000`.

## Set up the app in the Partners Portal

1. Create a **Public App** in the [Partners Portal](https://portal.salla.partners), category **Manage Store**.
2. **App Scope:** keep **Basic Information: Read** and set **Marketing: Read and Write** (coupons live under Marketing).
3. **Webhook URL:** `https://YOUR_TUNNEL_URL/webhooks/salla`, security strategy **Signature**, authorization mode **Easy Mode**. No store events are needed: `app.store.authorize` and `app.uninstalled` arrive on their own.
4. **Embedded Pages:** add a page with the route `coupon-planner` and the URL `https://YOUR_TUNNEL_URL/app`, marked as the default page.
5. Copy the **App ID** and the **Webhook Secret**.

No App Settings, App Functions or snippets are used.

## Run it

```bash
npm install
cp .env.example .env   # then fill in your App ID, Webhook Secret and a random SESSION_SECRET
npm start
```

You should see `Coupon Planner is running on port 3000`. Set `PORT` in `.env` to use another port.

## Test it

1. **Install the app.** Install the app on your demo store. Your server receives `app.store.authorize` and saves the store's access token.
2. **Open the app.** In the demo store dashboard, open Coupon Planner. Three tabs appear in the sub-navigation, with Overview highlighted and **New coupon** in the top bar.
3. **Plan a coupon.** On Overview, click **Plan a coupon** next to White Friday. The form opens with the dates and the code filled in, and the top bar button says **Create coupon**. Click it. A toast confirms, and the coupon appears on the Coupons tab and on your store's own Coupons page in the dashboard.
4. **Try a Hijri occasion.** Click **New coupon** and pick Ramadan. The dates stay empty with a note. Click **Create coupon** without dates: an error toast asks for them.
5. **Switch tabs and reload.** Open Calendar, then reload the page. It opens on Calendar, with Calendar highlighted. The log shows the coupon you created.
6. **Delete.** On Coupons, click **Delete**. The red dialog appears. Cancel keeps the coupon; Delete removes it from your store and adds a line to the log.
7. **Language and theme.** Switch the dashboard to English, then to dark mode. Tabs, buttons, dialogs, toasts and dates follow.

The tutorial has the full walkthrough: https://docs.salla.dev/doc-2480614

## Files

| File | What it does |
|---|---|
| `server.js` | Webhooks, token check and sessions, the coupons API, serves the page |
| `public/seasons.js` | The Saudi occasions and date helpers, shared by the page and the server |
| `public/app.html` | The page shell and styles (light and dark, RTL) |
| `public/app.js` | Embedded SDK, tabs, routing, top bar button and the three views |
