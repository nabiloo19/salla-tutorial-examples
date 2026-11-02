# Search Gaps (بحث بلا نتائج) for Salla

Shows the merchant the words customers search for in the store and find nothing, grouped across spellings, so they know what to stock next. A "Check catalog" action marks a gap as covered once a product matches.

It is also a complete example of **tracking customer activity with e-commerce events**: an App Function on `products.searched` (Cloud Mode) sends empty searches to your server, and a snippet adds the browser side.

## What you need

- Node.js 22 or later
- A Salla Partners account with a demo store
- A public HTTPS address for your computer while you test, for example `cloudflared tunnel --protocol http2 --url http://localhost:3000`

## Set up the app in the Partners Portal

1. Create an app (type: General app).
2. **App Scope**: Products `read` (Basic Information `read` is there by default).
3. **App Keys**: keep **Easy Mode**.
4. **Webhooks**: URL `https://YOUR-ADDRESS/webhooks/salla`, security strategy **Signature**. Copy the Webhook Secret. No store events needed.
5. **Embedded Pages**: a page with the route `search-gaps` and the URL `https://YOUR-ADDRESS/app`, as the default page.
6. **App Functions**: add `function.ts` on **products.searched**. Replace `YOUR_SERVER` with your address and `YOUR_FUNCTION_KEY` with the `FUNCTION_KEY` from your `.env`.
7. **App Snippets**: add `snippet.js`.

## Run it

```bash
npm install
cp .env.example .env   # then fill in the values
npm start
```

The server listens on port 3000 (change it with `PORT`) and keeps its data in `search-gaps.db`.

## Test it

1. **Install.** Install the app on your demo store. Within seconds your server logs no error, and the `stores` table has a row for the store.
2. **Search for something the store doesn't sell.** Open the store, and search for a product it doesn't have, for example `عباية سوداء`. Search again as `عبايه سوداء`. In the Portal, the function's logs show two runs, and the server's `gaps` table has one row with `searches = 2`.
3. **Open the dashboard.** In the store's dashboard, open the app. "عباية سوداء" is at the top of **يبحثون عنها ولا يجدونها** with **2 مرة**.
4. **Close the gap.** Add a product named "عباية سوداء" to the store, then press **افحص الكتالوج**. The search moves to **صار لها منتج** with a link to the product.
5. **A forged request.** Send the same body to `/salla/searches` with a wrong `Authorization` header. Your server answers `401`.

The tutorial has the full walkthrough: https://docs.salla.dev/doc-2472722

## Files

| File | What it does |
| --- | --- |
| `function.ts` | App Function on products.searched: sends empty searches to your server |
| `snippet.js` | The browser side and a custom event for analytics tools |
| `server.js` | Install, the searches endpoint and the dashboard API |
| `public/app.html` | The merchant's page inside the Salla dashboard |
