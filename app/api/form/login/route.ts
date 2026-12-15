import { NextRequest } from "next/server";
import { safeRoute } from "@/lib/api";
import { readFormPost } from "@/lib/formCsrf";
import { formRedirect, signInWithNextAuth, withCookies } from "@/lib/formAuth";

export const dynamic = "force-dynamic";

const ERRORS: Record<string, string> = { EmailNotVerified: "unverified", AccountDeleted: "deleted", TooManyAttempts: "rate" };

/**
 * Sign in with a password from a plain HTML form (no JavaScript). Same-site and token checks first (lib/formCsrf.ts), then the real NextAuth
 * "credentials" provider, so the rate limits, the checks and the session cookie are exactly the ones the JavaScript page uses. Nothing typed ever goes in a URL.
 */
async function POST_handler(req: NextRequest) {
  const form = await readFormPost(req);
  if (!form) return formRedirect(req, "/login", { e: "csrf" });
  const email = String(form.get("email") ?? "").trim();
  const password = String(form.get("password") ?? "");
  if (!email || !password) return formRedirect(req, "/login", { e: "bad" });
  const r = await signInWithNextAuth(req, "credentials", { email, password });
  if (r.ok) return withCookies(formRedirect(req, "/dashboard"), r.setCookies);
  return formRedirect(req, "/login", { e: ERRORS[r.error ?? ""] ?? "bad" });
}

export const POST = safeRoute(POST_handler);
