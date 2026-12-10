import { describe, it, expect } from "vitest";
import { NextRequest } from "next/server";
import { GET, POST } from "@/app/api/subscriptions/return/route";
import { csrfBlocked } from "@/lib/apiGuard";
import { PAY_RETURN_COOKIE } from "@/lib/loginBounce";
import { billingNav } from "@/lib/billingAccess";

const req = (method: string, qs: string, headers: Record<string, string> = {}) =>
  new NextRequest(`https://calvy.io/api/subscriptions/return${qs}`, { method, headers, ...(method === "POST" ? { body: "txStatus=SUCCESS&secret=not-read" } : {}) });

describe("/api/subscriptions/return (Cashfree's way back for a plan payment)", () => {
  for (const [name, fn, method] of [["GET", GET, "GET"], ["cross-site POST", POST, "POST"]] as const) {
    it(`${name}: 303 to the Billing page with the subscription id, no session needed, no session cookie touched`, async () => {
      const res = await fn(req(method, "?subscription_id=calvy_sub_abc123_x9", { origin: "https://payments.cashfree.com" }));
      expect(res.status).toBe(303);
      expect(new URL(res.headers.get("location")!).pathname + new URL(res.headers.get("location")!).search).toBe("/dashboard/billing?subscription_id=calvy_sub_abc123_x9");
      const set = res.headers.getSetCookie().join("\n");
      expect(set).toContain(PAY_RETURN_COOKIE);
      expect(set).not.toMatch(/next-auth\.session-token/);
      expect(res.headers.get("cache-control")).toContain("no-store");
    });
  }
  it("an id that is not ours is dropped, never echoed into the redirect", async () => {
    const res = await POST(req("POST", "?subscription_id=%3Cscript%3E&x=1"));
    expect(new URL(res.headers.get("location")!).search).toBe("");
  });
  it("the cross-site POST is not refused by the CSRF guard (it is, for other API routes)", () => {
    const cross = { method: "POST", origin: "https://payments.cashfree.com", secFetchSite: "cross-site", host: "calvy.io", rootDomain: "calvy.io" };
    expect(csrfBlocked({ ...cross, pathname: "/api/subscriptions/return" })).toBe(false);
    expect(csrfBlocked({ ...cross, pathname: "/api/payments/return" })).toBe(false);
    expect(csrfBlocked({ ...cross, pathname: "/api/appointments" })).toBe(true);
  });
});

describe("billingNav (Plan & billing in the dashboard)", () => {
  it("owner: open, with the plan as the badge; Upgrade only on Free", () => {
    expect(billingNav({ plan: "free", isOwner: true })).toEqual({ badge: "Free", isFree: true, available: true, reason: null });
    expect(billingNav({ plan: "professional", isOwner: true })).toMatchObject({ badge: "Pro", isFree: false, available: true });
    expect(billingNav({ plan: "business", isOwner: true })).toMatchObject({ badge: "Business", isFree: false });
    expect(billingNav({ plan: "trial", isOwner: true }).badge).toBe("Free");
  });
  it("team member and view-as: listed, with the reason", () => {
    const m = billingNav({ plan: "professional", isOwner: false });
    expect(m.available).toBe(false);
    expect(m.reason).toMatch(/owner/i);
    expect(billingNav({ plan: "free", isOwner: true, viewingAs: true })).toMatchObject({ available: false });
  });
});
