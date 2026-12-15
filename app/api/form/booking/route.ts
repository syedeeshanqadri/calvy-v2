import { NextRequest, NextResponse } from "next/server";
import { safeRoute } from "@/lib/api";
import { readFormPost } from "@/lib/formCsrf";
import { forwardHeaders } from "@/lib/formAuth";
import { publicOrigin } from "@/lib/publicUrl";
import { siteBase } from "@/lib/siteBase";
import { DATE_RE, ID_RE, SIMPLE_DRAFT_COOKIE, TIME_RE, encodeSimpleDraft, signDoneTicket } from "@/lib/simpleBooking";
import { POST as createBooking } from "@/app/api/bookings/route";

export const dynamic = "force-dynamic";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/**
 * The simple booking form's submit. Everything is decided by /api/bookings (same handler, same rules); this builds its JSON from the form and turns the answer
 * into a redirect: to the payment page for a pending payment, to the confirmation page for a booking, or back to the form with the typed details kept
 * in a short-lived cookie (never in the URL) and the server's own message.
 */
async function POST_handler(req: NextRequest) {
  const origin = publicOrigin(req.headers.get("host"));
  const redirect = (path: string) => { const r = NextResponse.redirect(new URL(path, origin), 303); r.headers.set("Cache-Control", "private, no-store"); return r; };
  const form = await readFormPost(req);
  const slug = String(form?.get("slug") ?? "");
  if (!/^[a-z0-9-]{1,80}$/.test(slug)) return redirect("/");
  const sb = siteBase(req.headers.get("host"), slug, process.env.NEXT_PUBLIC_ROOT_DOMAIN ?? "calvy.io");
  const base = `${sb}/book/simple`;
  if (!form) return redirect(`${base}?step=service&e=csrf`);

  const text = (k: string) => String(form.get(k) ?? "").trim();
  const serviceIds = form.getAll("s").map(String).filter((x) => ID_RE.test(x)).slice(0, 10);
  const date = text("date"), time = text("time"), session = text("session"), vt = text("vt");
  const qs = new URLSearchParams({ step: "details" });
  serviceIds.forEach((s) => qs.append("s", s));
  if (DATE_RE.test(date)) qs.set("date", date);
  if (TIME_RE.test(time)) qs.set("time", time);
  if (ID_RE.test(session)) qs.set("session", session);
  if (vt && vt.length < 800) qs.set("vt", vt);
  qs.set("e", "1");
  const backWith = (error: string) => {
    const r = redirect(`${base}?${qs.toString()}`);
    r.cookies.set(SIMPLE_DRAFT_COOKIE, encodeSimpleDraft({ name: text("name"), email: text("email"), phone: text("phone"), notes: text("notes"), coupon: text("coupon"), error }), { httpOnly: true, sameSite: "lax", path: "/", maxAge: 300, secure: origin.startsWith("https:") });
    return r;
  };

  const body = {
    businessSlug: slug, serviceIds, date,
    ...(TIME_RE.test(time) ? { time } : {}), ...(ID_RE.test(session) ? { tokenSessionId: session } : {}),
    clientName: text("name"), clientEmail: text("email"), clientPhone: text("phone"),
    ...(text("notes") ? { notes: text("notes") } : {}), ...(text("coupon") ? { couponCode: text("coupon") } : {}), ...(vt ? { verifiedTicket: vt } : {}),
  };
  const res = await createBooking(new NextRequest(`${origin}/api/bookings`, { method: "POST", headers: forwardHeaders(req, { "content-type": "application/json" }), body: JSON.stringify(body) }));
  const data = (await res.json().catch(() => ({}))) as { error?: string; details?: { message?: string }[]; success?: boolean; appointmentId?: string; pendingPayment?: boolean; checkout?: { provider: string; orderId: string; sessionId: string; redirect?: boolean; payUrl?: string; post?: { url: string; fields: Record<string, string> } } };
  if (!res.ok || !data.success) {
    const detail = data.details?.map((d) => d.message).filter(Boolean)[0];
    return backWith(res.status === 429 ? "Too many attempts. Please wait a moment and try again." : (detail ?? data.error ?? "Something went wrong. Please check your details and try again."));
  }
  // The set-cookie headers of the booking (the remembered-device cookie) belong to the customer's browser too.
  const carry = (r: NextResponse) => { for (const c of res.headers.getSetCookie()) r.headers.append("set-cookie", c); return r; };

  if (data.pendingPayment && data.checkout) {
    const c = data.checkout;
    if (c.payUrl) return carry(redirect(c.payUrl));
    if (c.redirect && /^https:\/\//.test(c.sessionId)) return carry(redirect(c.sessionId));
    if (c.provider === "MOCK") return carry(redirect(`/booking/mock-checkout?order_id=${encodeURIComponent(c.orderId)}`));
    if (c.post && /^https:\/\//.test(c.post.url)) {
      const fields = Object.entries(c.post.fields).map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`).join("");
      const html = `<!doctype html><meta charset="utf-8"><meta name="robots" content="noindex"><title>Continue to payment</title><body style="font-family:system-ui;text-align:center;padding:48px"><h1 style="font-size:20px">Your time is held</h1><p>Press the button to pay securely.</p><form method="post" action="${esc(c.post.url)}">${fields}<button type="submit" style="padding:12px 20px;font-size:16px;border-radius:12px;background:#0f0f1a;color:#fff;border:0">Continue to payment</button></form></body>`;
      return carry(new NextResponse(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "private, no-store" } }) as NextResponse);
    }
    return backWith("This payment method needs JavaScript. Please use the main booking page for this business.");
  }
  if (!data.appointmentId) return backWith("Something went wrong. Please try again.");
  const done = new URLSearchParams({ step: "done", done: signDoneTicket(data.appointmentId) });
  return carry(redirect(`${base}?${done.toString()}`));
}

export const POST = safeRoute(POST_handler);
