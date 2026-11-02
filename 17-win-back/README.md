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

1. Demo store orders are all recent, so keep `QUIET_DAYS=0` while you test: every customer with an email counts as quiet. `TEST_TO` sends every email to your own address, so no real customer is contacted. Remove both before you go live.
2. Open the app in the dashboard. Each customer appears on a card with a drafted message that mentions what they bought.
3. Change a word in a message, keep its box ticked, click **Send** in the top bar and confirm.
4. Check your inbox. The email shows the store's logo, your edited text, the products the customer bought (each one links to its page) and a **Shop now** button.
5. Open the app again. The customer is gone from the list: they won't be contacted again for 90 days.

The tutorial has the full walkthrough: https://docs.salla.dev/doc-2480617
