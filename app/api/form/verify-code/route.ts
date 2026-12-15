import { NextRequest } from "next/server";
import { safeRoute } from "@/lib/api";
import { readFormPost } from "@/lib/formCsrf";
import { formRedirect, forwardHeaders } from "@/lib/formAuth";
import { publicOrigin } from "@/lib/publicUrl";
import { POST as sendCode, PUT as checkCode } from "@/app/api/account/verify/code/route";

export const dynamic = "force-dynamic";

/** The 6-digit email code from plain forms: "send" and "check". Both call the same handlers as the JavaScript box (same limits, same messages by code). */
async function POST_handler(req: NextRequest) {
  const form = await readFormPost(req);
  if (!form) return formRedirect(req, "/verify-code", { m: "csrf" });
  const url = `${publicOrigin(req.headers.get("host"))}/api/account/verify/code`;
  if (form.get("action") === "send") {
    const res = await sendCode();
    if (res.status === 401) return formRedirect(req, "/login");
    if (res.status === 429) return formRedirect(req, "/verify-code", { m: "wait" });
    return formRedirect(req, "/verify-code", { m: res.ok ? "sent" : "fail" });
  }
  const code = String(form.get("code") ?? "").replace(/\s+/g, "");
  const res = await checkCode(new NextRequest(url, { method: "PUT", headers: forwardHeaders(req, { "content-type": "application/json" }), body: JSON.stringify({ code }) }));
  if (res.status === 401) return formRedirect(req, "/login");
  if (res.ok) return formRedirect(req, "/verify-code", { m: "done" });
  if (res.status === 429) return formRedirect(req, "/verify-code", { m: "wait" });
  const body = (await res.json().catch(() => ({}))) as { code?: string };
  const map: Record<string, string> = { "code-wrong": "wrong", "code-expired": "expired", "code-locked": "locked", "code-none": "none" };
  return formRedirect(req, "/verify-code", { m: map[body.code ?? ""] ?? "wrong" });
}

export const POST = safeRoute(POST_handler);
