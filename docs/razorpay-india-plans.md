# India plan billing on Razorpay (Pro / Business, rupees)

Currency, prices, coupon rules, tax kind (GST) and Billing text follow the **business's region** (`billingCurrencyOf`), never the gateway. An INR invoice paid through Razorpay is a domestic GST invoice, never an export (`taxKindFor(currency, lut)`).

## Start
- **No coupon:** one Razorpay subscription starting now at the full price. The checkout window shows UPI first (`config.display` in BillingClient); whatever else Razorpay offers (cards, e-mandate) stays available, nothing is hard-coded per method.
- **Coupon under 100% (or an upgrade credit): two steps.**
  1. The discounted first period is a one-off **order**, paid on the plain-HTML page `/pay/plan/<subscriptionId>` (same Brave-safe page as the Rs 10 fee: watchdog, then Razorpay's hosted checkout). Razorpay posts the signed result to `/api/subscriptions/razorpay/return`, which verifies it, reads the payment from Razorpay and 303s to Billing (payment-return cookie, owner stays signed in).
  2. **Auto-renew:** a Razorpay subscription with `start_at` = the end of the paid period (₹5 verification, refunded by Razorpay itself; Calvy never refunds it). Add-ons are not used: UPI Autopay has none.
- **100% coupon:** no payment; only step 2, starting at the end of a free first period. The plan switches on when the mandate is authorised.
- Paid first period but no mandate: they keep the paid period; Billing shows "Finish setting up auto-renew" (a plain form post, so it also works with scripts blocked: it lands on Razorpay's own page). If it is never set up the plan ends at the period end (cron, `auto_renew_not_set_up`).

## Mandates
`Subscription.pendingMandateId` is the Razorpay subscription waiting to be authorised; its authentication event (or Billing asking Razorpay) **adopts** it as `rzpSubscriptionId` and cancels the previous one. This is also how "Update payment method" and a **downgrade** work in India (a rupee mandate has a fixed maximum, so the lower plan needs its own new mandate, starting at period end). A downgrade with no new mandate by the last 2 days: the old mandate is stopped at the cycle end instead of charging the old price.

## Columns (migration 20261212120000_inr_razorpay_plans, additive)
`firstOrderId` (the first-period order), `pendingMandateId`, `autoRenewPending`.

## Config
India plan billing is Razorpay only; `CALVY_INDIA_PLAN_GATEWAY` is ignored since step 34. Existing Cashfree subscriptions keep running there until they end.

## Tests
`tests/razorpay-service.test.ts` ("India plans on Razorpay"), `tests/e2e/plan-india-razorpay.spec.ts` (`npm run test:e2e:india-razorpay`, CI step "India Razorpay plan tests").

## Returning from Razorpay's own mandate page
Razorpay's hosted subscription page (`short_url`) cannot redirect back, and its hosted checkout form (`checkout/embedded`) does not support subscriptions (it shows "Amount payable NaN", no UPI). So when the checkout window cannot open (Brave Shields, blockers) or for the plain form post, the owner lands on OUR page `/dashboard/billing/approve?id=<sub>`: it links to Razorpay's page (new tab), re-checks with Razorpay on a 4 s meta refresh (no JavaScript needed) and moves to `/dashboard/billing?mandate=done` the moment the mandate is authorised. Activation is still the server's own check (return/Billing reconcile + webhook).
A 100% coupon creates the Razorpay subscription with `start_at` = end of the free period and no add-on: Razorpay charges nothing but its own verification (checked on a live subscription: paid_count 0, no invoices); its page's "billed for this month" text is the upcoming charge.
