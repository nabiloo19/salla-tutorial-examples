# AI Categories for Salla

An embedded page that finds the store's products with no category, asks an AI model which category each belongs in, lets the merchant check and rename the suggestions, then creates the new categories and assigns the products with one click.

## What you need

- Node.js 22 or later
- A Salla Partners account with a demo store
- An Anthropic API key
- A public HTTPS address for your computer while you test, for example `cloudflared tunnel --protocol http2 --url http://localhost:3000`

## Set up the app in the Partners Portal

1. Create an app (type: General app). Keep **Easy Mode**.
2. **App Scope**: Products and Categories, both `read and write`.
3. **Webhooks**: URL `https://YOUR-ADDRESS/webhooks/salla`, security strategy **Signature**. Copy the Webhook Secret.
4. **Embedded Pages**: route `home`, URL `https://YOUR-ADDRESS/app`, default page.

## Run it

```bash
npm install
cp .env.example .env   # then fill in the values
npm start
```

## Test it

1. On your demo store, add three products with no category.
2. Open the app in the dashboard: one card per suggested category.
3. Untick one product, click **Apply** in the top bar and confirm. The ticked products now have their category.

Only product names are sent to the AI. Say so in your listing and privacy policy.
