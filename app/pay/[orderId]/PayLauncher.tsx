"use client";
import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { launchCashfreeSdk, launchRazorpayFee } from "@/lib/payments/launchCheckout";
import type { RazorpayFeeCheckout } from "@/lib/payments/razorpayCheckout";

type Props = { orderId: string } & ({ razorpay: RazorpayFeeCheckout } | { razorpay?: undefined; sessionId: string; env: "sandbox" | "production" });

/** Opens the gateway's checkout for this order as soon as the page loads; the customer ends up on /booking/return. */
export function PayLauncher(props: Props) {
  const [error, setError] = useState("");
  const [closed, setClosed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const started = useRef(-1);

  useEffect(() => {
    if (started.current === attempt) return; // React strict mode runs effects twice in development
    started.current = attempt;
    setError("");
    setClosed(false);
    const open = props.razorpay ? launchRazorpayFee(props.razorpay, () => setClosed(true)) : launchCashfreeSdk(props.sessionId, props.env);
    open.catch(() => setError("We couldn't open the payment page. Check your connection and try again."));
  }, [attempt, props]);

  const again = (label: string) => <button type="button" onClick={() => setAttempt((n) => n + 1)} className="min-h-11 rounded-xl bg-[#0f0f1a] text-white px-5 py-2.5 text-sm font-semibold">{label}</button>;
  const check = <p className="text-xs text-[#6b6b80]">Already paid? <a className="underline" href={`/booking/return?order_id=${encodeURIComponent(props.orderId)}`}>Check your booking</a></p>;

  return (
    <div className="min-h-screen bg-[#f8f7f4] flex items-center justify-center p-4">
      <div className="bg-white rounded-3xl p-8 max-w-sm w-full shadow-xl border border-[#e8e6e0] space-y-4 text-center" data-testid="pay-launcher">
        {error ? (
          <>
            <p role="alert" className="text-sm text-red-600">{error}</p>
            {again("Try again")}
            {check}
          </>
        ) : closed ? (
          <>
            <h1 className="font-syne font-bold text-lg">Payment not completed</h1>
            <p className="text-sm text-[#6b6b80]">Your slot is only held for a short time.</p>
            {again("Pay now")}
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
