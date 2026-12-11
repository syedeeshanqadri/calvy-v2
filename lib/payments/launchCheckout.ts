// Browser side of checkout: open the gateway's hosted payment page for a pending booking.
import type { CheckoutInfo } from "@/lib/onlinePayment";
import { loadPaymentScript, notStarted } from "@/lib/loadPaymentScript";
import { RAZORPAY_SDK, razorpayFeeOptions, type RazorpayFeeCheckout } from "@/lib/payments/razorpayCheckout";

const CASHFREE_SDK = "https://sdk.cashfree.com/js/v3/cashfree.js";

type CashfreeFactory = (opts: { mode: "sandbox" | "production" }) => {
  checkout(opts: { paymentSessionId: string; redirectTarget: "_self" }): Promise<unknown>;
};

/** Sends the customer to pay; they come back to /booking/return?order_id=... */
export async function launchCheckout(c: CheckoutInfo): Promise<void> {
  if (c.provider === "MOCK") {
    window.location.assign(new URL(`/booking/mock-checkout?order_id=${encodeURIComponent(c.orderId)}`, window.location.origin).href);
    return;
  }
  // PayU, CCAvenue and Paytm take the customer over with a form POST to their page.
  if (c.post) {
    const form = document.createElement("form");
    form.method = "POST";
    form.action = c.post.url;
    for (const [name, value] of Object.entries(c.post.fields)) {
      const input = document.createElement("input");
      input.type = "hidden"; input.name = name; input.value = value;
      form.appendChild(input);
    }
    document.body.appendChild(form);
    form.submit();
    return;
  }
  // Razorpay, PhonePe, Stripe and PayPal send the customer to their hosted payment page.
  if (c.redirect) {
    window.location.assign(c.sessionId);
    return;
  }
  // Cashfree and Calvy's own Razorpay: the checkout only runs on the platform address (a whitelisted domain), never on a tenant subdomain. The booking page navigates
  // to https://calvy.io/pay/<order>, which opens the SDK (launchCashfreeSdk or launchRazorpayFee) and returns to /booking/return.
  if (c.payUrl) {
    window.location.assign(c.payUrl);
    return;
  }
  await launchCashfreeSdk(c.sessionId, c.env);
}

/** Opens Cashfree's hosted checkout from THIS page: only the platform's /pay page calls it. */
export async function launchCashfreeSdk(sessionId: string, env: "sandbox" | "production"): Promise<void> {
  await loadPaymentScript(CASHFREE_SDK, "Cashfree");
  const factory = (window as unknown as { Cashfree?: CashfreeFactory }).Cashfree;
  if (!factory) throw notStarted("Cashfree", CASHFREE_SDK);
  await factory({ mode: env }).checkout({ paymentSessionId: sessionId, redirectTarget: "_self" });
}

/** Opens Razorpay Checkout for the booking fee from THIS page (only /pay calls it). `onClose` runs when the customer closes the window. */
export async function launchRazorpayFee(c: RazorpayFeeCheckout, onClose: () => void): Promise<void> {
  await loadPaymentScript(RAZORPAY_SDK, "Razorpay");
  const Ctor = (window as unknown as { Razorpay?: new (o: unknown) => { open(): void } }).Razorpay;
  if (!Ctor) throw notStarted("Razorpay", RAZORPAY_SDK);
  new Ctor({ ...razorpayFeeOptions(c), modal: { ondismiss: onClose } }).open();
}
