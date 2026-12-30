# Billing

`apps/billing` is a small service for a future hosted Audre. The reader never contacts it. It uses the Stripe account of Nead, LLC, which is shared with other products.

**Open to everyone since 2026-12-30,** at the owner's request, for 20 people at first. **No one had paid through it by then.** The two plans were created in the live Stripe account on 2026-12-28, with prices the owner approved. Buying, switching, failed payments and canceling have only run against a local stand-in, with the real Stripe library.

## Safeguards

| Risk | Defense |
|---|---|
| Charging someone by accident | A live key is refused unless `AUDRE_BILLING_LIVE=1`. Checkout is closed unless `AUDRE_BILLING_OPEN=1`. Live prices need `approved: true` in `src/plans.ts` |
| Using the wrong account | It will not start if the key's account differs from `STRIPE_ACCOUNT_ID` |
| Touching other products | Everything is tagged `app=audre`. Anything without the tag is ignored |
| The account's default API version is old | The version is fixed in code and always sent |
| No free webhook slot | It reads new events every minute. A webhook is optional |
| Events late, repeated or out of order | Each is handled once, and the current state is fetched from Stripe |
| A lost or wrong copy | `reconcile` compares every Audre subscription |
| A price on the website that differs from Stripe | The site, the account page, checkout and `setup` share one list, `src/plans.ts`. Every minute the service compares it with Stripe. A plan whose price there is missing, off or different is withdrawn everywhere |
| Buying twice | One open checkout per account, and none if a plan exists |
| Customers seeing another brand | Audre has its own checkout name and icon, card statement text and portal settings. Stripe's portal still shows the account's name, DEV.co, so Settings and the first message say so |
| More people than the server can carry | `AUDRE_BILLING_PLACES` stops sales at that number. People who have a plan keep it |
| A page for paying that outlives the shop | Closing checkout also closes every open page for paying |
| Paying twice, because the first payment is slow to show | Settings says that no payment has been heard of yet, and not to pay again |

After a failed payment, a plan lasts 7 more days.

## Settings

`STRIPE_SECRET_KEY`, `STRIPE_ACCOUNT_ID`, `AUDRE_BILLING_TOKEN` (32 characters or more, shared with the hosted service), `AUDRE_BILLING_DATA_DIR`, `AUDRE_BILLING_RETURN_URL`. Optional: `STRIPE_WEBHOOK_SECRET`, `AUDRE_BILLING_HOST`, `AUDRE_BILLING_PORT`, `AUDRE_BILLING_LIVE`, `AUDRE_BILLING_OPEN`, `AUDRE_BILLING_TAX`, `AUDRE_BILLING_PLACES`, `AUDRE_BILLING_SELLER`.

Use a restricted key with only these permissions: write for Customers, Subscriptions, Products, Prices, Checkout Sessions and Customer portal, and read for Events and Accounts (`connected_account_read`, which may be listed under Connect). Prices may be listed as Plans.

## What people see

In the hosted service, under Settings, Account: the plans with prices, and once they have one, its renewal date and "Manage plan". Paying, changing cards, switching plans, canceling and invoices happen on Stripe's pages. Audre sends its own message when a plan starts, a payment fails, a plan is canceled and a plan ends. An access key can never change a plan.

The website's pricing page reads `/api/v1/plans` of the hosted service when `AUDRE_CLOUD_URL` is set for the site, such as `https://app.audre.ai`. While no plan is for sale there, or people cannot sign up, the page shows its price and "Not for sale right now".

To change a price: edit `src/plans.ts`, raise `VERSION` there, run `setup --apply`, and publish the service and the site. People who already pay keep their old price until they are moved.

## Connecting it

1. Create a restricted key. One from a Stripe sandbox can be tried with test cards; a sandbox has its own account ID. With a live key, set `AUDRE_BILLING_LIVE=1`. Test cards do not work there, so every test is a real charge
2. `node apps/billing/src/main.ts setup` lists what is missing. Add `--apply` to create it
3. `node apps/billing/src/main.ts` starts the service. In `infra/cloud`, use `docker compose --profile billing up -d` and set `AUDRE_BILLING_URL=http://billing:4760`
4. Buy, change, fail and cancel a plan before opening it to anyone

## Walking through the live checkout

On 2026-12-30 a temporary account went through both plans on app.audre.ai, on a computer and at phone size, up to the last button. **Nothing was paid.** The price and renewal were shown, going back worked, a second page closed the first, three requests at once were answered, and the account was deleted. The problems found were fixed the same day.

To test with a real card, use an account without free hours. With them, a smaller plan changes nothing. **A refund in Stripe does not end the plan:** cancel the subscription there as well.

## Not done

Refunds are made by hand in Stripe. Sales tax is off until `AUDRE_BILLING_TAX=1`, which needs Stripe Tax set up and registration where tax is owed. Usage limits are in the hosted service, `apps/cloud`.
