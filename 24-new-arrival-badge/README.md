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

Follow the "Test it" steps of the tutorial: https://docs.salla.dev/doc-2473090
