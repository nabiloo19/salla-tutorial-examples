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

1. On your demo store, add three products with no category, for example a perfume, a phone cover and a coffee mug.
2. Open the app in the dashboard. The products appear in one card per suggested category.
3. Untick one product, rename one new category on its card, then click **Apply** in the top bar and confirm.
4. Open **Products** in the dashboard. The ticked products have their category, the new categories exist under **Categories** with your new name, and the unticked product is unchanged.
5. Open the app again. Only the unticked product is left.

The tutorial has the full walkthrough: https://docs.salla.dev/doc-2472798
