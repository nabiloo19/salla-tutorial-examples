# Free Shipping Bar for Salla

Customers add one more item when they can see how close they are to free shipping. In this tutorial you build an App Snippet that shows a progress bar on every store page and updates live as the cart changes:

This is the finished code of the tutorial **A Free Shipping Progress Bar**: https://docs.salla.dev/doc-2472796

## Set up the app

With the [Salla Partners MCP](https://docs.salla.dev/doc-2228620) connected, send your AI agent this prompt, with your own brand and address:

```text
Using the Salla Partners MCP, add a public, required integer setting "free_shipping_goal" to my
app "<Your app>", labelled "قيمة الطلب للشحن المجاني (ريال)", minimum 1, default 200. Then
add the snippet below to the same app.
```

Or follow the setup step of the tutorial in the Partners Portal by hand.

## Files

- `snippet.js`: paste it into **App Snippets** in your app

## Test it

1. **Set the goal.** On your demo store, open your app's settings, set the goal to 200 and save.
2. **Open the store.** Visit the store. The bar shows "Add 200 SAR more".
3. **Add products.** Add a product to the cart. The bar fills and the amount drops straight away, without reloading.
4. **Reach the goal.** Keep adding until the subtotal passes 200. The message changes to "You've got free shipping!".
5. **Check the console.** Open the browser developer tools. There should be no red errors, and only one `#fsb-progress` element on the page.

The tutorial has the full walkthrough: https://docs.salla.dev/doc-2472796
