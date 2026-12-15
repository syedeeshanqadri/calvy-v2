import { safeRoute } from "@/lib/api";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

// Cashfree booking-fee webhook. Calvy's fee runs on Razorpay only (step 34), so this endpoint is dormant for good: nothing is read or applied,
// and a 200 stops Cashfree redelivering old events. Historical Cashfree payments stay readable in the database and in Admin → Payments.
async function POST_handler(_req: Request) {
  return NextResponse.json({ received: true, result: "dormant" });
}

export const POST = safeRoute(POST_handler);
