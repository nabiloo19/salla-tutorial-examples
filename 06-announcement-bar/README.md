# Announcement Bar for Salla

A bar at the top of every store page with the merchant's message, in Arabic and English, in their color. The merchant turns it on and off and edits it from the app's settings.

It is also a complete example of **letting merchants configure your app**: a settings form, `app.settings.updated` saved on your server, a snippet that reads public settings, and a Validation URL that refuses a message with a link.

## What you need

- Node.js 22 or later
- A Salla Partners account with a demo store
- A public HTTPS address for your computer while you test, for example `cloudflared tunnel --protocol http2 --url http://localhost:3000`

## Set up the app in the Partners Portal

1. Create an app (type: General app).
2. **Webhooks**: URL `https://YOUR-ADDRESS/webhooks/salla`, security strategy **Signature**. Copy the Webhook Secret.
3. **App Settings**: three public fields: `bar_enabled` (switch, on), `bar_message` (text, Arabic and English, required, at most 120 characters), `bar_color` (color, `#004d5a`). Set the **Validation URL** to `https://YOUR-ADDRESS/settings/validate`.
4. **App Snippets**: add `snippet.js`.

## Run it

```bash
npm install
cp .env.example .env   # then fill in the value
npm start
```

## Test it

1. **Update the app on your demo store.** Reinstall or update the app on your demo store so it picks up the new settings form and snippet.
2. **Fill in the form.** In the demo store dashboard, open your app's settings. Turn the bar on, type "شحن مجاني للطلبات فوق 200 ريال" in Arabic and "Free shipping over 200 riyals" in English, pick a color and save. The form shown during install has only one box for the message; the English box appears when you open the app's settings afterwards.
3. **Check your server.** Your terminal prints `Settings saved for store …` with the values.
4. **Check the store.** Open the demo store. The bar appears at the top in your color. If your store has English turned on, switch the language and the message switches too.
5. **Turn it off.** Switch **Show the bar** off and save. Reload the store: the bar is gone. If it is still there, wait a few minutes and reload, or open the store in a private window: the store picks up saved settings with a delay.

The tutorial has the full walkthrough: https://docs.salla.dev/doc-2472780
