// For server-rendered pages with a plain form: the hidden token for this browser, or a redirect to get its cookie first.
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { csrfCookieName, csrfFieldFor } from "@/lib/formCsrf";
import { publicOrigin } from "@/lib/publicUrl";

/** The page's own path plus the query keys it reads (values restricted to letters, digits, dash, underscore), to come back to after the cookie is set. */
export function returnPath(path: string, sp: Record<string, string | string[] | undefined>): string {
  const q = Object.entries(sp).filter(([, v]) => typeof v === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(v)).slice(0, 6).map(([k, v]) => `${encodeURIComponent(k)}=${v}`);
  return q.length ? `${path}?${q.join("&")}` : path;
}

export async function formCsrfToken(returnTo: string): Promise<string> {
  const h = await headers();
  const secure = new URL(publicOrigin(h.get("host"))).protocol === "https:";
  const v = (await cookies()).get(csrfCookieName(secure))?.value;
  // A client-side navigation (a <Link> or a prefetch: a fetch, not a document load) runs scripts, which do not use the token: answer without one rather than send the router through a redirect.
  // A full page load with no cookie yet goes and gets it; if a script-less post ever arrives without a token it is refused and lands on a fresh page.
  const dest = h.get("sec-fetch-dest");
  if (!v && dest !== "document") return ""; // also non-browsers (health checks, crawlers): no cookie jar, so a redirect would loop
  if (!v) redirect(`/api/form/csrf?next=${encodeURIComponent(returnTo)}`);
  return csrfFieldFor(v);
}
