# New Arrival Badge for Salla

An **App Function** is code that Salla runs for you, inside Salla, when something happens in a store. There's no server to host, no token to store and no signature to check.

This is the finished code of the tutorial **Build Your First App Function**: https://docs.salla.dev/doc-2473090

## Set up the app

With the [Salla Partners MCP](https://docs.salla.dev/doc-2228620) connected, send your AI agent this prompt, with your own brand and address:

```text
Using the Salla Partners MCP, create a public app called "<Your brand> New Arrivals" in the
Manage Store category. Give it read and write access to products. Add a required text setting
"badge_text" labelled "نص شارة المنتجات الجديدة", default "وصل حديثًا", up to 30 characters.
Then save the App Function below on the product.created trigger, named "New arrival badge",
and give me the install link for my demo store.
```

Or follow the setup step of the tutorial in the Partners Portal by hand.

## Files

- `new-arrival.ts`: an App Function: paste it into **App Functions** in your app, on the trigger the tutorial names

## Test it

1. **Install the app.** Install your app on the demo store. The install screen asks for the badge text; keep "وصل حديثًا".
2. **Preview in the editor.** In the editor's right panel, choose your demo store in **Demo Store**, enter the ID of a product that has no promotion title in **Product**, and click **Save and Preview**. The panel shows the result:

   ```json
   {
     "data": { "badged": true, "product_id": 444825281 },
     "message": "Success",
     "success": true,
     "status": 200
   }
   ```

   That product now has the badge.
3. **Add a real product.** In the demo store's dashboard, add a new product. Within seconds it has the **وصل حديثًا** badge, and customers see it on the product card in the store.

The tutorial has the full walkthrough: https://docs.salla.dev/doc-2473090
