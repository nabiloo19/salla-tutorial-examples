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

1. Install the app on your demo store. The server saves the store's access token from the `app.store.authorize` webhook.
2. Open Coupon Planner in the demo store dashboard. Three tabs appear, with **New coupon** in the top bar.
3. On Overview, click **Plan a coupon** next to White Friday, then **Create coupon** in the top bar. A toast confirms and the coupon appears on the Coupons tab and on the store's own Coupons page.
4. Click **New coupon** and pick Ramadan: the dates stay empty, because Hijri occasions move every year. Pick them yourself.
5. Open Calendar and reload: it stays on Calendar. The log lists your changes.
6. On Coupons, click **Delete**: the red dialog appears. Cancel keeps the coupon, Delete removes it from the store.
7. Switch the dashboard to English and to dark mode: everything follows.

## Files

| File | What it does |
|---|---|
| `server.js` | Webhooks, token check and sessions, the coupons API, serves the page |
| `public/seasons.js` | The Saudi occasions and date helpers, shared by the page and the server |
| `public/app.html` | The page shell and styles (light and dark, RTL) |
| `public/app.js` | Embedded SDK, tabs, routing, top bar button and the three views |
