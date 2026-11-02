# CRM Sync for Salla

In this tutorial you keep a CRM up to date with a store's customers. When someone signs up, edits their profile or logs in, Salla sends a customer Store Event and your app passes the change on. Your CRM always knows who the store's customers are and when they were last active.

This is the finished code of the tutorial **Sync Customers to Your CRM**: https://docs.salla.dev/doc-2478124

## What you need

- Node.js 22 or later
- A Salla Partners account with a demo store
- A public HTTPS address for your computer while you test, for example `cloudflared tunnel --protocol http2 --url http://localhost:3000`

## Set up the app

With the [Salla Partners MCP](https://docs.salla.dev/doc-2228620) connected, send your AI agent this prompt, with your own brand and address:

```text
Using the Salla Partners MCP, create a public app called "<Your brand> CRM Sync" in the Manage
Store category. Give it read access to customers and read and write access to webhooks. Set
its webhook to https://YOUR_TUNNEL/webhooks/salla with the signature strategy and subscribe it
to customer.created, customer.updated and customer.login. Then give me the webhook secret and
the install link for my demo store.
```

Or follow the setup step of the tutorial in the Partners Portal by hand.

## Run it

```bash
npm install
cp .env.example .env   # then fill in the values
npm start
```

The server listens on port 3000.

| Variable | Where it comes from |
| --- | --- |
| `CRM_KEY` | see the tutorial |
| `CRM_URL` | your CRM's address |
| `SALLA_WEBHOOK_SECRET` | your app in the Partners Portal |

## Test it

1. **Add a customer.** In the demo store's dashboard, open **Customers**, add a customer with a name, phone and email, and save. Open `http://localhost:4000/contacts`: the contact is there, with the phone number joined into one.
2. **Edit the customer.** Change the customer's name and save. The same contact updates; no duplicate appears.
3. **Log in as the customer.** Log in to the store as that customer. The contact gets a `last_seen_at`.

The tutorial has the full walkthrough: https://docs.salla.dev/doc-2478124
