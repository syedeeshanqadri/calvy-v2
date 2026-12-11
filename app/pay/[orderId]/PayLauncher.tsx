"use client";
import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { launchCashfreeSdk } from "@/lib/payments/launchCheckout";

/** Opens Cashfree's checkout for this order as soon as the page loads; Cashfree returns the customer to /booking/return. (Razorpay: the plain-HTML page at ./razorpay.) */
export function PayLauncher({ orderId, sessionId, env }: { orderId: string; sessionId: string; env: "sandbox" | "production" }) {
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const started = useRef(-1);

  useEffect(() => {
    if (started.current === attempt) return; // React strict mode runs effects twice in development
    started.current = attempt;
    setError("");
    launchCashfreeSdk(sessionId, env).catch(() => setError("We couldn't open the payment page. Check your connection and try again."));
  }, [attempt, sessionId, env]);

  const again = (label: string) => <button type="button" onClick={() => setAttempt((n) => n + 1)} className="min-h-11 rounded-xl bg-[#0f0f1a] text-white px-5 py-2.5 text-sm font-semibold">{label}</button>;
  const check = <p className="text-xs text-[#6b6b80]">Already paid? <a className="underline" href={`/booking/return?order_id=${encodeURIComponent(orderId)}`}>Check your booking</a></p>;

  return (
    <div className="min-h-screen bg-[#f8f7f4] flex items-center justify-center p-4">
      <div className="bg-white rounded-3xl p-8 max-w-sm w-full shadow-xl border border-[#e8e6e0] space-y-4 text-center" data-testid="pay-launcher">
        {error ? (
          <>
            <p role="alert" className="text-sm text-red-600">{error}</p>
            {again("Try again")}
            {check}
          </>
        ) : (
          <>
            <Loader2 className="h-6 w-6 animate-spin mx-auto text-[#6b6b80]" aria-hidden />
            <h1 className="font-syne font-bold text-lg">Taking you to the secure payment page</h1>
            <p className="text-xs text-[#6b6b80]">Please do not close this window.</p>
          </>
        )}
      </div>
    </div>
  );
}
