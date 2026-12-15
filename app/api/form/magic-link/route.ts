import { NextRequest } from "next/server";
import { safeRoute } from "@/lib/api";
import { readFormPost } from "@/lib/formCsrf";
import { formRedirect, forwardHeaders } from "@/lib/formAuth";
import { publicOrigin } from "@/lib/publicUrl";
import { POST as requestMagicLink } from "@/app/api/auth/magic-link/route";

export const dynamic = "force-dynamic";

/** "Email me a sign-in link" from a plain form. It calls the same handler as the JavaScript button (same limits, same always-the-same answer). */
async function POST_handler(req: NextRequest) {
  const form = await readFormPost(req);
  if (!form) return formRedirect(req, "/login", { e: "csrf" });
  const email = String(form.get("email") ?? "").trim();
  if (!email) return formRedirect(req, "/login", { e: "email" });
  const inner = new NextRequest(`${publicOrigin(req.headers.get("host"))}/api/auth/magic-link`, {
    method: "POST", headers: forwardHeaders(req, { "content-type": "application/json" }), body: JSON.stringify({ email }),
  });
  const res = await requestMagicLink(inner);
  if (res.status === 429) return formRedirect(req, "/login", { e: "rate" });
  if (!res.ok) return formRedirect(req, "/login", { e: "email" });
  return formRedirect(req, "/login", { sent: "1" });
}

export const POST = safeRoute(POST_handler);
