// Same browser, same person: when the account's password is set (or the email verified) in the browser that created the account, the sign-up-ticket
// session it holds is replaced by a normal one instead of being revoked (lib/auth.ts revokes a ticket session whose account password changed after
// sign-in). Other devices' ticket sessions still end. The new token is the same session minus `ticketAuthAt`, with a fresh expiry.
import { encode, getToken, type JWT } from "next-auth/jwt";
import type { NextRequest, NextResponse } from "next/server";

export const SESSION_MAX_AGE_S = 7 * 24 * 60 * 60; // matches authOptions.session.maxAge

/** Pure: the rotated token, or null when there is nothing to rotate (not this user's session, or already a normal session). */
export function rotatedToken(token: JWT | null, userId: string): JWT | null {
  if (!token || token.uid !== userId || typeof token.ticketAuthAt !== "number") return null;
  const next: JWT = { ...token };
  delete next.ticketAuthAt;
  delete next.iat; delete next.exp; delete next.jti;
  return next;
}

/** NextAuth's session cookie name: secure-prefixed whenever the app runs on https. */
export const sessionCookieName = (nextauthUrl = process.env.NEXTAUTH_URL ?? "") => (nextauthUrl.startsWith("https://") ? "__Secure-" : "") + "next-auth.session-token";

/** Replace the request's ticket session by a normal one on `res`. Returns true when a new session cookie was issued. Never throws. */
export async function rotateSessionCookie(req: NextRequest, res: NextResponse, userId: string): Promise<boolean> {
  try {
    const secret = process.env.NEXTAUTH_SECRET;
    if (!secret) return false;
    const next = rotatedToken(await getToken({ req, secret }), userId);
    if (!next) return false;
    const name = sessionCookieName();
    res.cookies.set(name, await encode({ token: next, secret, maxAge: SESSION_MAX_AGE_S }), { httpOnly: true, sameSite: "lax", path: "/", secure: name.startsWith("__Secure-"), maxAge: SESSION_MAX_AGE_S });
    return true;
  } catch {
    return false;
  }
}
