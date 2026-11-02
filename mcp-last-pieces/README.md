# Last Pieces for Salla

"Only 2 left!" is one of the oldest tricks in retail, and one of the most effective. What if every product in a Salla store said it by itself, at exactly the right moment, without the merchant lifting a finger?

This is the finished code of the tutorial **Ship an App Function with the Partners MCP**: https://docs.salla.dev/doc-2482645

## Set up the app

Follow the setup step of the tutorial in the Partners Portal.

## Files

- `last-pieces.ts`: an App Function: paste it into **App Functions** in your app, on the trigger the tutorial names

## Test it

1. Install the app with the link your agent gave you.
2. In your demo store, create a product with quantity **4** (or use one you have).
3. Create an order that buys **1** of it. Open the product: its promotion title now says **"آخر 3 قطع"**.
4. Create an order that buys the last **3**. The badge is gone, because there's nothing left to sell.

The tutorial has the full walkthrough: https://docs.salla.dev/doc-2482645
