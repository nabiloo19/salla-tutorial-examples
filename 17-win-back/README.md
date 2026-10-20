# Win Back for Salla

An embedded page that finds customers who haven't ordered for 60 days, asks an AI model to draft a short personal message for each one, lets the merchant read and edit every message, and emails the approved ones with a branded email that shows what they bought before.

![The win-back email](screenshot.png)

## What you need

- Node.js 22 or later
- A Salla Partners account with a demo store
- An Anthropic API key and a [Resend](https://resend.com) API key
- A public HTTPS address for your computer while you test, for example `cloudflared tunnel --protocol http2 --url http://localhost:3000`

## Set up the app in the Partners Portal

1. Create an app (type: General app). Keep **Easy Mode**.
2. **App Scope**: Orders and Customers, both `read`.
3. **Webhooks**: URL `https://YOUR-ADDRESS/webhooks/salla`, security strategy **Signature**. Copy the Webhook Secret.
4. **Embedded Pages**: route `home`, URL `https://YOUR-ADDRESS/app`, default page.

## Run it

```bash
npm install
cp .env.example .env   # then fill in the values
npm start
```

While testing, keep `QUIET_DAYS=0` and set `TEST_TO` to your own email, so no real customer is contacted. Remove both before you go live.

## Test it

1. Open the app in the dashboard: one card per quiet customer with a drafted message.
2. Edit a message, click **Send** in the top bar and confirm.
3. Check your inbox. Open the app again: that customer is gone for 90 days.

Only first names and product names are sent to the AI. Say so in your listing and privacy policy.
