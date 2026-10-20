# Name Printing for Salla

A mug with "نورة" on it. A graduation shirt with a name on the back. A necklace that spells "جود". Gift stores sell these every day, and every order starts the same way: the customer writes the name in the order notes, the merchant guesses the font, sends a photo on WhatsApp, waits for "yes", and sometimes reprints because the customer imagined something else.

This is the finished code of the tutorial **Unlock a Premium Feature with an Add-on**: https://docs.salla.dev/doc-2472805

## What you need

- Node.js 22 or later
- A Salla Partners account with a demo store
- A public HTTPS address for your computer while you test, for example `cloudflared tunnel --protocol http2 --url http://localhost:3000`

## Set up the app

With the [Salla Partners MCP](https://docs.salla.dev/doc-2228620) connected, send your AI agent this prompt, with your own brand and address:

```text
Using the Salla Partners MCP, create a public app called "<Your brand> Name Printing" in the
Manage Store category. Give it read access to Basic Information, Products and Orders, and read
and write access to Webhooks. Set the webhook URL to https://YOUR-ADDRESS/webhooks/salla with
the Signature strategy, and subscribe to order.created and order.cancelled. Turn on embedded
mode and add a default embedded page with the route "name-printing" and the URL
https://YOUR-ADDRESS/app. In the pricing section, choose recurring with a 7-day trial, add a
monthly plan at 29 SAR, and a one-time add-on "More fonts and colors" with the slug
"fonts-colors" at 39 SAR. Then add the snippet below to the app and give me the install link
for my demo store.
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
| `SALLA_APP_ID` | your app in the Partners Portal |
| `SALLA_CLIENT_ID` | your app in the Partners Portal |
| `SALLA_CLIENT_SECRET` | your app in the Partners Portal |
| `SALLA_WEBHOOK_SECRET` | your app in the Partners Portal |

## Test it

Follow the "Test it" steps of the tutorial: https://docs.salla.dev/doc-2472805
