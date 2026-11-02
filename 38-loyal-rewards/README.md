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

1. **Install.** Install the app on your demo store. In the dashboard, add a new customer with an email you can open.
2. **The first two orders.** Create an order for that customer and set it to **Completed**. Do it again. Nothing happens: these are their 1st and 2nd orders. Check with `GET /customers/loyalty/points?customer_id=<id>`: no new entries.
3. **The 3rd order.** Create a third order and set it to **Completed**. Within seconds the history shows `50` with the note `مكافأة الطلب المكتمل رقم 3 (الطلب #<order number>)`, and the customer gets an email: **أضيفت نقاط ولاء جديدة إلى حسابك**.
4. **Cancel it.** Set that 3rd order to **Canceled**. The history shows `-50` with `استرداد مكافأة (الطلب #<order number>)`, and the customer gets **خصمت نقاط ولاء من حسابك**.
5. **Complete it again.** Set it back to **Completed**: `+50` again. Cancel it once more: `-50`. The balance from this app ends at 0.
6. **An earlier order.** Set the customer's 2nd order to **In progress** and back to **Completed**. Nothing happens: it's still their 2nd order, even though three orders are now done.

The tutorial has the full walkthrough: https://docs.salla.dev/doc-2501021
