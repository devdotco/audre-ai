# Billing

`apps/billing` is a small service for a future hosted Audre. The reader never contacts it. It uses the Stripe account of Nead, LLC, which is shared with other products.

**It has never been connected to Stripe.** Tests run the real Stripe library against a local stand-in.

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
| Buying twice | One open checkout per account, and none if a plan exists |
| Customers seeing another brand | Audre has its own checkout name, card statement text and customer portal |

After a failed payment, a plan lasts 7 more days.

## Settings

`STRIPE_SECRET_KEY`, `STRIPE_ACCOUNT_ID`, `AUDRE_BILLING_TOKEN` (32 characters or more, shared with the hosted service), `AUDRE_BILLING_DATA_DIR`, `AUDRE_BILLING_RETURN_URL`. Optional: `STRIPE_WEBHOOK_SECRET`, `AUDRE_BILLING_HOST`, `AUDRE_BILLING_PORT`, `AUDRE_BILLING_LIVE`, `AUDRE_BILLING_OPEN`.

Use a restricted key with only these permissions: write for Customers, Subscriptions, Products, Prices, Checkout Sessions and Customer portal, and read for Events and the account.

## Connecting it

1. Create a restricted **test** key
2. `node apps/billing/src/main.ts setup` lists what is missing. Add `--apply` to create it
3. `node apps/billing/src/main.ts` starts the service
4. Buy, change, fail and cancel a plan with Stripe's test cards
5. Only then consider a live key

## Not done

Sales tax, refunds, usage limits and receipts. Usage limits belong in the hosted service, which does not exist.
