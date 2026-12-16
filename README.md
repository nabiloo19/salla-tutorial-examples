# Salla tutorial examples

The finished code for the hands-on Salla app tutorials I wrote for the new Salla developer docs. Each folder is one complete app you can run on a demo store: a Node.js server, App Functions, store snippets and embedded pages, with comments that explain each step.

The tutorial pages were written for a new version of docs.salla.dev that was not published before I left Salla, so most titles below have no link. The ones that do open in my [portfolio copy of the Salla tutorials](https://nabil-tutorials.vercel.app).

| Folder | App | Tutorial |
| --- | --- | --- |
| [`00-hello-merchant`](00-hello-merchant) | Hello Merchant | Build an App with Your Own Server |
| [`01-order-spotlight`](01-order-spotlight) | Order Spotlight | Build Your First App |
| [`02b-recent-sales-popup`](02b-recent-sales-popup) | Recent Sales Popup | Show Recent Sales on Your Store |
| [`03-erp-sync`](03-erp-sync) | ERP Sync | Sync a Private App with an ERP |
| [`04-gift-registry`](04-gift-registry) | Gift Registry | Connect a Store with Custom Mode |
| [`05-best-sellers`](05-best-sellers) | Best Sellers | Add a Feature That Needs a New Scope |
| [`06-announcement-bar`](06-announcement-bar) | Announcement Bar | Let Merchants Configure Your App |
| [`07-store-pickup`](07-store-pickup) | Store Pickup | Build a Settings Form with Every Field Type |
| [`08-group-buying`](08-group-buying) | Group Buying | Authenticate an Embedded Page |
| [`09-coupon-planner`](09-coupon-planner) | Coupon Planner | Build a Multi-Page Embedded App |
| [`10-wholesale-quick-order`](10-wholesale-quick-order) | Wholesale Quick Order | Validate a Field in an Onboarding Step |
| [`11-delivery-tracker-onboarding`](11-delivery-tracker-onboarding) | Delivery Tracker Onboarding | Build a Three-Step Onboarding |
| [`12-free-shipping-bar`](12-free-shipping-bar) | Free Shipping Bar | A Free Shipping Progress Bar |
| [`13-countdown-offer-bar`](13-countdown-offer-bar) | Countdown Offer Bar | A Countdown Offer Bar |
| [`14-sales-reports`](14-sales-reports) | Sales Reports | A Sales Dashboard with Report Builder |
| [`15-sales-trend`](15-sales-trend) | Sales Trend | [Building a Sales Trend Report](https://nabil-tutorials.vercel.app/developer-tools/building-a-sales-trend-report/) |
| [`16-ai-categories`](16-ai-categories) | AI Categories | Organize Products into Categories with AI |
| [`17-win-back`](17-win-back) | Win Back | Win Back Quiet Customers with AI Messages |
| [`18-order-pings`](18-order-pings) | Order Pings | Receive Your First Webhook |
| [`19-catalog-sync`](19-catalog-sync) | Catalog Sync | Keep a Product Catalog in Sync |
| [`20-order-status-emails`](20-order-status-emails) | Order Status Emails | Track Order Status Changes |
| [`21-cart-reminder`](21-cart-reminder) | Cart Reminder | Recover Abandoned Carts |
| [`22-crm-sync`](22-crm-sync) | CRM Sync | Sync Customers to Your CRM |
| [`23-low-stock-alerts`](23-low-stock-alerts) | Low-Stock Alerts | A Low-Stock Alert App |
| [`24-new-arrival-badge`](24-new-arrival-badge) | New Arrival Badge | Build Your First App Function |
| [`25-welcome-points`](25-welcome-points) | Welcome Points | Send New Customers to Your Backend |
| [`26-search-gaps`](26-search-gaps) | Search Gaps | Track Customer Activity with E-commerce Events |
| [`27-warranty-cards`](27-warranty-cards) | Warranty Cards | Forward Purchases with Cloud Mode |
| [`28-rentals`](28-rentals) | Rentals | Keep Feature Access in Sync with Billing |
| [`29-raffle-drop`](29-raffle-drop) | Raffle Drop | Enforce a Monthly Quota per Plan |
| [`30-name-printing`](30-name-printing) | Name Printing | Unlock a Premium Feature with an Add-on |
| [`31-cod-risk-check`](31-cod-risk-check) | COD Risk Check | Renew Add-ons and Meter Pay As You Go |
| [`32-renewal-desk`](32-renewal-desk) | Renewal Desk | [Building a Recurring Charge Scheduler](https://nabil-tutorials.vercel.app/app-billing-and-subscriptions/building-a-recurring-charge-scheduler/) |
| [`33-vip-club`](33-vip-club) | VIP Club | Sell a Monthly Membership |
| [`34-dropship-bridge`](34-dropship-bridge) | Dropship Bridge | Building an Order Fulfillment App |
| [`35-hayy-courier`](35-hayy-courier) | Hayy Courier | Connect a Local Courier with Salla AWB |
| [`36-whatsapp-confirm`](36-whatsapp-confirm) | WhatsApp Confirm | WhatsApp Order Confirmations |
| [`37-store-sms`](37-store-sms) | Store SMS | Send Store SMS and Login Codes |
| [`38-loyal-rewards`](38-loyal-rewards) | Loyal Rewards | Reward Your Loyal Customers |
| [`mcp-new-customer-welcome`](mcp-new-customer-welcome) | New Customer Welcome | Fix a Broken App with Your AI Agent |
| [`mcp-last-pieces`](mcp-last-pieces) | Last Pieces | Ship an App Function with the Partners MCP |

## Before you start

- Node.js 22 or later.
- A [Salla Partners](https://portal.salla.partners) account and a demo store.
- Every app reads its keys from a `.env` file. Copy `.env.example` to `.env` and fill it in. Never commit `.env`.

## License

MIT, see [LICENSE](LICENSE).
