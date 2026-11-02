# Countdown Offer Bar for Salla

A deadline sells. In this tutorial you build an App Snippet that shows a bar at the top of every store page with the merchant's offer, a live countdown to when it ends, and a link to the offer. The merchant sets the text, the end time, the link and the colour in your app's settings, and the bar disappears by itself when the offer is over.

This is the finished code of the tutorial **A Countdown Offer Bar**: https://docs.salla.dev/doc-2480616

## Set up the app

With the [Salla Partners MCP](https://docs.salla.dev/doc-2228620) connected, send your AI agent this prompt, with your own brand and address:

```text
Using the Salla Partners MCP, set the settings form of my app "<Your app>" to exactly the JSON
below. Then add the snippet below to the same app.
```

Or follow the setup step of the tutorial in the Partners Portal by hand.

## Files

- `snippet.js`: paste it into **App Snippets** in your app

## Test it

1. **Turn it on.** In your app's settings on the demo store, tick **Show the offer bar**, write the text in Arabic and English, set the end to tomorrow, add a link and save. Then open the store in a **new private window**: pages the store already cached can keep the old settings for a while.
2. **Open the store.** The bar shows at the top with a ticking countdown. Switch the store to English: the text and the link label change.
3. **Close it.** Close the bar and open another page. It stays closed for this visit, and comes back in a new browser session.
4. **End the offer.** Set the end to a few minutes from now and save. In a new private window, watch the countdown: the bar disappears within 30 seconds of the deadline, and new pages don't show it.
5. **Check the console and the phone.** No red errors, only one `#cob-offer-bar` on the page, and on a phone the text, countdown and link wrap neatly.

The tutorial has the full walkthrough: https://docs.salla.dev/doc-2480616
