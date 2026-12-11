"use client";
import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { launchRazorpayFee } from "@/lib/payments/launchCheckout";
import {
  CHECKOUT_OPEN_TIMEOUT_MS, HOSTED_LEAVE_TIMEOUT_MS, RAZORPAY_HOSTED, isCheckoutRendered, razorpayHostedFields, type RazorpayFeeCheckout,
} from "@/lib/payments/razorpayCheckout";

type Phase = "opening" | "closed" | "redirecting" | "blocked";
export const BLOCKED_MESSAGE = "Your browser blocked the payment window. Turn off ad-blocking/Brave Shields for calvy.io or try another browser.";

const flagKey = (orderId: string) => `calvy-pay-fallback:${orderId}`;
const flag = {
  get: (id: string) => { try { return sessionStorage.getItem(flagKey(id)) === "1"; } catch { return false; } },
  set: (id: string, on: boolean) => { try { if (on) sessionStorage.setItem(flagKey(id), "1"); else sessionStorage.removeItem(flagKey(id)); } catch { /* private mode: only the loop guard is lost */ } },
};

function report(orderId: string, reason: "script-blocked" | "timeout" | "blocked") {
  try {
    // keepalive: the request finishes even though the page is about to leave for the hosted checkout.
    void fetch("/api/client-errors/checkout-fallback", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orderId, reason }), keepalive: true }).catch(() => undefined);
  } catch { /* logging never gets in the way of paying */ }
}

function submitHosted(fields: Record<string, string>) {
  const form = document.createElement("form");
  form.method = "POST";
  form.action = RAZORPAY_HOSTED;
  for (const [name, value] of Object.entries(fields)) {
    const input = document.createElement("input");
    input.type = "hidden"; input.name = name; input.value = value;
    form.appendChild(input);
  }
  document.body.appendChild(form);
  form.submit();
}

/**
 * The booking fee on Razorpay. Opens the checkout window; when it cannot appear (script or frame blocked) goes to Razorpay's hosted page with a
 * plain form post; when even that cannot happen, says what to do. `cancelled` = the customer came back from the hosted page.
 */
export function RazorpayLauncher({ orderId, checkout, cancelled }: { orderId: string; checkout: RazorpayFeeCheckout; cancelled: boolean }) {
  const [phase, setPhase] = useState<Phase>(cancelled ? "closed" : "opening");
  const [attempt, setAttempt] = useState(0);
  const [now, setNow] = useState<number | null>(null);

  useEffect(() => {
    if (cancelled && attempt === 0) return;
    let done = false; // this attempt has been decided (rendered, fallen back, or torn down)
    let leaveTimer: ReturnType<typeof setTimeout> | undefined;
    let openTimer: ReturnType<typeof setTimeout> | undefined;

    const fallback = (reason: "script-blocked" | "timeout") => {
      if (done) return;
      done = true;
      clearTimeout(openTimer);
      report(orderId, reason);
      document.querySelectorAll(".razorpay-container").forEach((el) => el.remove()); // a half-open window would cover the page
      flag.set(orderId, true);
      setPhase("redirecting");
      const back = new URL(window.location.href);
      back.searchParams.set("back", "1");
      submitHosted(razorpayHostedFields(checkout, back.href));
      leaveTimer = setTimeout(() => { report(orderId, "blocked"); setPhase("blocked"); }, HOSTED_LEAVE_TIMEOUT_MS);
    };
    const onMessage = (e: MessageEvent) => { if (!done && isCheckoutRendered(e)) { done = true; clearTimeout(openTimer); } };
    // Back button from the hosted page, restored from the browser's cache: do not send them away again on their own.
    const onPageShow = (e: PageTransitionEvent) => { if (e.persisted) { clearTimeout(leaveTimer); setPhase("blocked"); } };
    window.addEventListener("message", onMessage);
    window.addEventListener("pageshow", onPageShow);

    // Deferred a tick, so React's double-run in development opens one window, not two.
    const start = setTimeout(() => {
      if (flag.get(orderId)) { done = true; setPhase("blocked"); return; }
      setPhase("opening");
      openTimer = setTimeout(() => fallback("timeout"), CHECKOUT_OPEN_TIMEOUT_MS);
      launchRazorpayFee(checkout, () => { done = true; clearTimeout(openTimer); setPhase("closed"); }).catch(() => fallback("script-blocked"));
    }, 0);

    return () => {
      done = true;
      clearTimeout(start); clearTimeout(openTimer); clearTimeout(leaveTimer);
      window.removeEventListener("message", onMessage);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [attempt, cancelled, checkout, orderId]);

  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const t = setInterval(tick, 1000);
    return () => { clearTimeout(first); clearInterval(t); };
  }, []);

  const expired = !!(checkout.holdExpiresAt && now && now >= checkout.holdExpiresAt);
  // The customer was promised 15 minutes; the real hold has one spare minute.
  const left = checkout.holdExpiresAt && now ? Math.max(0, Math.floor((checkout.holdExpiresAt - 60_000 - now) / 1000)) : null;
  const again = (label: string) => (
    <button type="button" onClick={() => { flag.set(orderId, false); setPhase("opening"); setAttempt((n) => n + 1); }} className="min-h-11 rounded-xl bg-[#0f0f1a] text-white px-5 py-2.5 text-sm font-semibold">{label}</button>
  );
  const timer = left === null ? null : <p className="text-sm text-[#3d3d4d]" data-testid="pay-hold-timer">Your slot is held for <strong>{Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}</strong></p>;
  const check = <p className="text-xs text-[#6b6b80]">Already paid? <a className="underline" href={`/booking/return?order_id=${encodeURIComponent(orderId)}`}>Check your booking</a></p>;

  return (
    <div className="min-h-screen bg-[#f8f7f4] flex items-center justify-center p-4">
      <div className="bg-white rounded-3xl p-8 max-w-sm w-full shadow-xl border border-[#e8e6e0] space-y-4 text-center" data-testid="pay-launcher">
        {expired ? (
          <>
            <h1 className="font-syne font-bold text-lg">Your held slot has expired</h1>
            <p className="text-sm text-[#6b6b80]">Go back to the booking page and choose a time again.</p>
            {check}
          </>
        ) : phase === "blocked" ? (
          <>
            <p role="alert" data-testid="pay-blocked" className="text-sm text-red-700">{BLOCKED_MESSAGE}</p>
            {timer}
            {again("Retry")}
            {check}
          </>
        ) : phase === "closed" ? (
          <>
            <h1 className="font-syne font-bold text-lg">Payment not completed</h1>
            {timer}
            {again("Pay now")}
            {check}
          </>
        ) : (
          <>
            <Loader2 className="h-6 w-6 animate-spin mx-auto text-[#6b6b80]" aria-hidden />
            <h1 className="font-syne font-bold text-lg">{phase === "redirecting" ? "Opening Razorpay's payment page" : "Taking you to the secure payment page"}</h1>
            <p className="text-xs text-[#6b6b80]">Please do not close this window.</p>
          </>
        )}
      </div>
    </div>
  );
}
