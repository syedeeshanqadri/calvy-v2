# Payments pre-live hardening (branch fix/payments-prelive)

1. **Apex checkout.** The customer-facing Cashfree checkout runs on `https://calvy.io/pay/<orderId>` (signed, 15-minute, one-order link: `lib/payments/payLaunch.ts`), then returns to `/booking/return` and back to the tenant site. Whitelist **only `https://calvy.io`** in Cashfree (Developers → Whitelisted domains). `pay` is a reserved slug.
2. **Refunds.** A refund made in a gateway dashboard now reaches Calvy: `Payment.refundedMinor` (absolute, read back from the gateway), status `PARTIALLY_REFUNDED` / `REFUNDED`, a `REFUNDED` entry in the fee ledger for the part of the Rs 10 that went back (Admin fee revenue nets it out), plan invoices get `refundedMinor`. Admin → Revenue shows a Refunds table. Refunds never change a plan by themselves.
   Register these events (same URLs as before):
   - Cashfree → Developers → Webhooks → **Payment** tab, URL `https://calvy.io/api/payments/cashfree/webhook`: add **Refund Status** and **Auto Refund Status**.
   - Cashfree → Subscriptions webhooks, URL `https://calvy.io/api/subscriptions/webhook`: add **Subscription Refund Status**.
   - Razorpay → Webhooks, URL `https://calvy.io/api/billing/razorpay/webhook`: add **refund.processed**.
3. **Reconciliation.** Every 15 minutes on the production cron (inside `notifications-cron`): payments still pending after 10 minutes and plan subscriptions still PENDING are checked at the gateway and brought up to date with the same transitions as the webhooks. Once a day the refunds of the last 30 days of Calvy-fee payments are re-read. Every correction is logged (`[Reconcile] corrected ...`); `CronRun` job `reconcile` keeps the counts; the daily summary is logged and emailed to the team only when something was corrected or failed.
4. **Staging guard.** Live Cashfree (`CASHFREE_ENV=production` or a production secret) and live Razorpay (`rzp_live_`) refuse to start unless `NEXT_PUBLIC_APP_URL` is exactly `https://calvy.io` (`lib/payments/envGuard.ts`, called from `instrumentation.ts`).
5. **Strict env.** `CASHFREE_ENV` must be exactly `sandbox` or `production` once any Cashfree variable is set; key prefixes must match the mode. The error names the variable, never a value.

Migration `20261210090000_refund_tracking` is additive (new enum value, two invoice columns).
