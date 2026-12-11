import { NextRequest, NextResponse } from "next/server";
import { publicUrl } from "@/lib/publicUrl";
import { PAY_RETURN_COOKIE, PAY_RETURN_MAX_AGE_S } from "@/lib/loginBounce";

export const dynamic = "force-dynamic";

// Where Cashfree sends the owner back after authorising a plan payment. It may come as a GET or as a cross-site POST (a POST from another site
// does not carry the Lax session cookie), so this endpoint needs NO session: it reads nothing from the body, trusts nothing, and answers with a
// 303 to the Billing page. That is a plain top-level GET, where the session cookie is sent normally; the page then asks Cashfree where the
// subscription stands (reconcileSubscription) and activates the plan. Never deletes or sets a session cookie.
const SUB = /^calvy_sub_[A-Za-z0-9_-]{1,240}$/;

function back(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("subscription_id") ?? "";
  const target = publicUrl(req, "/dashboard/billing");
  if (SUB.test(id)) target.searchParams.set("subscription_id", id);
  const res = NextResponse.redirect(target, 303);
  res.headers.set("Cache-Control", "private, no-store");
  // Tells the login-loop guard (proxy.ts) that this visit is a payment return, so it never drops the session cookie for it.
  res.cookies.set(PAY_RETURN_COOKIE, "1", { path: "/", maxAge: PAY_RETURN_MAX_AGE_S, httpOnly: true, sameSite: "lax", secure: target.protocol === "https:" });
  return res;
}

export const POST = back;
export const GET = back;
