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

1. Install the app on your demo store, open its settings, turn the bar on, type a message and save. The server prints `Settings saved for store …`.
2. Open the store: the bar is at the top.
3. Put a link in the message and save: the form refuses it.
