# Raffle Drop for Salla

"Order before Thursday and enter the draw for a 500 SAR gift card." Stores in Saudi Arabia run giveaways like this every month, on Instagram and in WhatsApp groups. Then comes the hard part: a spreadsheet of order numbers, a random number site, a screenshot as proof, and customers asking whether the draw was real.

This is the finished code of the tutorial **Enforce a Monthly Quota per Plan**: https://docs.salla.dev/doc-2480620

## What you need

- Node.js 22 or later
- A Salla Partners account with a demo store
- A public HTTPS address for your computer while you test, for example `cloudflared tunnel --protocol http2 --url http://localhost:3000`

## Set up the app

With the [Salla Partners MCP](https://docs.salla.dev/doc-2228620) connected, send your AI agent this prompt, with your own brand and address:

```text
Using the Salla Partners MCP, create a public app called "<Your brand> Raffle Drop" in the
Manage Store category. Give it read access to Basic Information and Orders, and read and write
access to Webhooks. Set the webhook URL to https://YOUR-ADDRESS/webhooks/salla with the
Signature strategy, and subscribe to order.created, order.cancelled and order.refunded. Turn on
embedded mode and add a default embedded page with the route "raffle" and the URL
https://YOUR-ADDRESS/app. In the pricing section, choose recurring with a 7-day trial and add
two monthly plans: "Basic" at 49 SAR and "Pro" at 99 SAR. Then add the snippet below to the
app and give me the install link for my demo store.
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
| `SALLA_WEBHOOK_SECRET` | your app in the Partners Portal |

## Test it

1. **A trial.** Start the server and the tunnel, install the app on your demo store, and start a trial with **Test Plans** (see [Pricing Plans and Trials](https://docs.salla.dev/doc-2472803)). Open the app: **0 من 1**, the trial.
2. **Start a raffle.** Fill in a prize, keep 100 SAR per chance, and press **ابدأ السحب**. Open your store: the banner shows on the home page.
3. **Enter.** Place two orders on your demo store, one of 250 SAR and one under 100 SAR. The app lists one entry with 2 chances. Cancel that order from the store dashboard: the entry turns **ملغى**. Place another order of 300 SAR.
4. **Draw.** Press **اسحب الفائز**. The winner card shows the name, phone and the ticket. The bar is full: **1 من 1**. Reload the store: the banner congratulates the winner.
5. **The plan.** Start Basic with Test Plans. The app shows **0 من 2** for the new period. Start a new raffle (a raffle with a winner takes no more entries), place two orders and draw: **1 من 2**. Press **اسحب فائزًا آخر**: the bar turns red at 2 of 2 and suggests Pro. Start Pro: **8** draws, and the warning turns amber from 7.

The tutorial has the full walkthrough: https://docs.salla.dev/doc-2480620
