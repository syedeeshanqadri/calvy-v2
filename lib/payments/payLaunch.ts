// Apex checkout (pre-live hardening item 1). Cashfree only opens its checkout on a whitelisted domain, so the customer-facing Cashfree
// checkout always runs on the platform's own address (https://calvy.io/pay/<orderId>), never on a tenant subdomain (clinic.calvy.io).
// The booking page, on a tenant site, only navigates there. The link carries a short-lived signed claim:
//   - order-bound: it names one order id, and /pay/<orderId> refuses a token minted for another order;
//   - short-lived: 15 minutes (the booking hold is shorter than that);
//   - signed: HMAC with the server secret (purpose "pay-launch"), so nobody can build a link or change the session or mode inside it.
// The claim holds the Cashfree payment session (the browser already receives it today) and the SDK mode, so the page needs no gateway credentials
// and works for Calvy's own Cashfree and for a business's own Cashfree gateway alike.
import { sign, verifySignature } from "@/lib/notifications/secret";
import { paymentBaseUrl } from "@/lib/paymentUrls";

export const PAY_LINK_TTL_MS = 15 * 60_000;
const PURPOSE = "pay-launch";

export interface PayLaunchClaims { orderId: string; sessionId: string; env: "sandbox" | "production"; expiresAt: number }

const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64url");
const unb64 = (s: string) => Buffer.from(s, "base64url").toString("utf8");

export function signPayLink(c: { orderId: string; sessionId: string; env: "sandbox" | "production" }, now = Date.now()): string {
  const body = b64(JSON.stringify({ o: c.orderId, s: c.sessionId, e: c.env, x: now + PAY_LINK_TTL_MS }));
  return `${body}.${sign(PURPOSE, body)}`;
}

/** The claims, or null when the token is missing, tampered with, expired, or minted for a different order. */
export function verifyPayLink(token: string | null | undefined, orderId: string, now = Date.now()): PayLaunchClaims | null {
  if (!token || token.length > 2000) return null;
  const dot = token.indexOf(".");
  if (dot < 1) return null;
  const body = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  try {
    if (!verifySignature(PURPOSE, body, sig)) return null;
    const j = JSON.parse(unb64(body)) as { o?: unknown; s?: unknown; e?: unknown; x?: unknown };
    if (typeof j.o !== "string" || typeof j.s !== "string" || typeof j.x !== "number" || (j.e !== "sandbox" && j.e !== "production")) return null;
    if (j.o !== orderId) return null;
    if (now >= j.x || j.x - now > PAY_LINK_TTL_MS + 60_000) return null;
    return { orderId: j.o, sessionId: j.s, env: j.e, expiresAt: j.x };
  } catch {
    return null;
  }
}

/** Where the browser goes to pay: the platform address (paymentBaseUrl), whatever site the booking was made on. */
export function payUrlFor(c: { orderId: string; sessionId: string; env: "sandbox" | "production" }, env: Record<string, string | undefined> = process.env, now = Date.now()): string {
  return `${paymentBaseUrl(env)}/pay/${encodeURIComponent(c.orderId)}?t=${signPayLink(c, now)}`;
}
