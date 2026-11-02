# Store SMS for Salla

An SMS communication app takes over a store's text messages: order updates, cart reminders, campaigns, and the one-time codes customers use to log in. In this tutorial you build one with a single App Function on `communication.sms.send`. It sends login codes with one fast try, gives store messages a second chance, picks the right sender name for Saudi and international numbers, counts how many SMS parts each message costs, and never logs a phone number or a code.

This is the finished code of the tutorial **Send Store SMS and Login Codes**: https://docs.salla.dev/doc-2480622

## What you need

- Node.js 22 or later
- A Salla Partners account with a demo store
- A public HTTPS address for your computer while you test, for example `cloudflared tunnel --protocol http2 --url http://localhost:3000`

## Set up the app

With the [Salla Partners MCP](https://docs.salla.dev/doc-2228620) connected, send your AI agent this prompt, with your own brand and address:

```text
Using the Salla Partners MCP, create a communication app called "<Your brand> Store SMS".
Declare local SMS and international SMS as its supported features. Set its settings form to
exactly the JSON below. Then save the function below on communication.sms.send, named
"Store SMS and login codes", with PROVIDER_URL set to my SMS provider's send endpoint, and give
me the install link for my demo store.
```

Or follow the setup step of the tutorial in the Partners Portal by hand.

## Run it

```bash
npm install
cp .env.example .env   # then fill in the values
npm start
```

The server listens on port 3000 (change it with `PORT`).

| Variable | Where it comes from |
| --- | --- |
| `SANDBOX_API_KEY` | see the tutorial |

## Test it

1. **Install and fill the settings.** Install the app on your demo store. In the settings form, paste the same value you put in `SANDBOX_API_KEY` as the API key, and type a sender name such as `MyStore`. Save.
2. **Preview in the editor.** In the function editor's right panel, choose your demo store, enter the ID of any customer, and click **Save and Preview**. The panel shows `"success": true` with the `type`, `sent` and `parts`, and the message appears in your inbox at `http://localhost:3000`.
3. **Make it the store's SMS app.** In the demo store dashboard, go to **Apps → Settings → Customize**, choose your app for SMS and save. Change an order's status: the update appears in your inbox, with its parts count.
4. **Break it on purpose.** Change the API key in the app settings to a wrong value and preview again. The function returns `SMS delivery failed (0 of 1 sent)`, the inbox stays the same, and the log shows only the type and the counts.

> **Login codes on demo stores:** Check that login codes arrive through your app on a real store before you rely on it.

The tutorial has the full walkthrough: https://docs.salla.dev/doc-2480622
