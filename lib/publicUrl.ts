// The address to put in a redirect. In production the server listens on 0.0.0.0:3000 behind the proxy, so request.url and nextUrl carry THAT
// address: never build a redirect from them. The Host header is used only when it is one of our own addresses (the platform, a business's
// subdomain, this deployment's preview address); anything else gets NEXT_PUBLIC_APP_URL.
import { paymentBaseUrl } from "@/lib/paymentUrls";

type Env = Record<string, string | undefined>;

export function publicOrigin(host: string | null | undefined, env: Env = process.env): string {
  const base = new URL(paymentBaseUrl(env));
  const h = (host ?? "").trim().toLowerCase();
  if (!/^[a-z0-9.-]+(:\d+)?$/.test(h)) return base.origin;
  const name = h.replace(/:\d+$/, "");
  const root = (env.NEXT_PUBLIC_ROOT_DOMAIN || "calvy.io").toLowerCase().replace(/:\d+$/, "");
  const own = [base.hostname, `www.${base.hostname}`, root, `www.${root}`, env.VERCEL_URL, env.VERCEL_BRANCH_URL];
  if (!own.includes(name) && !name.endsWith(`.${root}`)) return base.origin;
  // A real domain is always https with no port; localhost (development and CI) keeps its scheme and port.
  const local = name === "localhost" || name.endsWith(".localhost") || /^[\d.]+$/.test(name);
  return local ? `${base.protocol}//${h}` : `https://${name}`;
}

/** An absolute public URL for `path` (which starts with "/"), for the site this request was made on. */
export function publicUrl(req: { headers: { get(name: string): string | null } }, path: string): URL {
  return new URL(path, publicOrigin(req.headers.get("host")));
}
