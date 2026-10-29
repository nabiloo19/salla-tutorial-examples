# Loyal Rewards for Salla

Your best customers are the ones who come back. This app gives a customer bonus loyalty points on their 3rd and 10th completed order, and takes them back if that order is canceled or refunded. It's one **App Function** with no server: Salla runs it, and the customer's loyalty history in Salla is its only record.

This is the finished code of the tutorial **Reward Your Loyal Customers** (App Functions › Tutorials on docs.salla.dev).

## Set up the app

With the [Salla Partners MCP](https://docs.salla.dev/doc-2228620) connected, send your AI agent this prompt, with your own brand, then paste `loyal-rewards.ts` below it:

```text
Using the Salla Partners MCP, create a public app called "<Your brand> Loyal Rewards" in the
Manage Store category. Give it read access to orders and read and write access to customers.
Add four required number settings (integer format): "first_milestone_orders" (default 3),
"first_milestone_points" (default 50), "second_milestone_orders" (default 10) and
"second_milestone_points" (default 200), with Arabic labels. Then save the App Function below
on the order.status.updated trigger, named "Loyal Rewards", and give me the install link for
my demo store.
```

Or follow the setup step of the tutorial in the Partners Portal by hand. The store needs its loyalty program turned on (search the dashboard for **برنامج الولاء**).

## Files

- `loyal-rewards.ts`: the App Function: paste it into **App Functions** in your app, on the **Order Status Updated** trigger
- `settings.json`: the four App Settings fields (milestones and points)

## Test it

Follow the "Test it" steps of the tutorial.
