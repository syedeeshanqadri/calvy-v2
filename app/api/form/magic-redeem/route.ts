import { NextRequest } from "next/server";
import { safeRoute } from "@/lib/api";
import { readFormPost } from "@/lib/formCsrf";
import { formRedirect, signInWithNextAuth, withCookies } from "@/lib/formAuth";

export const dynamic = "force-dynamic";

/** The button on the emailed sign-in link's page, as a plain form. The one-time token is spent by the real "magic-link" provider, only on this post. */
async function POST_handler(req: NextRequest) {
  const form = await readFormPost(req);
  const token = String(form?.get("token") ?? "");
  if (!form || !token) return formRedirect(req, "/login", { e: "csrf" });
  const r = await signInWithNextAuth(req, "magic-link", { token });
  if (r.ok) return withCookies(formRedirect(req, "/dashboard"), r.setCookies);
  return formRedirect(req, "/login", { e: "link" });
}

export const POST = safeRoute(POST_handler);
