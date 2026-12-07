import { NextResponse } from "next/server";
import type { ZodTypeAny, z } from "zod";

/** Parse a JSON request body. Malformed JSON yields a 400 response. */
export async function readJsonBody(req: Request): Promise<{ ok: true; data: unknown } | { ok: false; res: NextResponse }> {
  try {
    return { ok: true, data: await req.json() };
  } catch {
    return { ok: false, res: NextResponse.json({ error: "Invalid JSON body." }, { status: 400 }) };
  }
}

export function parseWith<S extends ZodTypeAny>(
  schema: S,
  data: unknown,
):
  | { ok: true; data: z.infer<S> }
  | { ok: false; res: NextResponse; paths: string[] } {
  const r = schema.safeParse(data);
  if (r.success) return { ok: true, data: r.data };
  const details = r.error.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
  return {
    ok: false,
    paths: details.map((d) => d.path),
    res: NextResponse.json({ error: "Invalid input.", details }, { status: 400 }),
  };
}

export function tooManyRequests(retryAfter: number) {
  return NextResponse.json(
    { error: "Too many requests. Please try again later.", retryAfter },
    { status: 429, headers: { "Retry-After": String(retryAfter) } },
  );
}

/** Next inlines NEXT_PUBLIC_* at build time, so this is the URL the running bundle was built for (https://calvy.io in production). */
const BUILT_APP_URL: string | undefined = process.env.NEXT_PUBLIC_APP_URL;

const LOCAL_HOSTNAMES = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Is this an http(s) URL on this machine (localhost, 127.0.0.1, ::1, *.localhost)? Anything else, or unparsable, is not. */
export function isLocalAppUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return false;
    return LOCAL_HOSTNAMES.has(u.hostname) || u.hostname.endsWith(".localhost");
  } catch {
    return false;
  }
}

/**
 * Test-only hook: when AUTH_TEST_RETURN_TOKEN=1, the auth routes add the raw
 * token (or 6-digit code) to their JSON response so end-to-end checks can run
 * without a mailbox.
 *
 * HARD GUARD (checked first, whatever the other variables say): refused unless
 * the app URL is a localhost URL. NEXT_PUBLIC_APP_URL must be set and local,
 * NEXTAUTH_URL (if set) must be local, and the URL the bundle was built with
 * (if any) must be local. So https://calvy.io, staging, or any real host can
 * never return a token, even if AUTH_TEST_RETURN_TOKEN and GITHUB_ACTIONS leak.
 *
 * Then: active in development, and in a production build only inside GitHub
 * Actions (the CI smoke job runs `npm start` on http://localhost:3000 against
 * a throwaway Postgres). Never on Vercel.
 */
export function testTokenHookEnabled(
  env: Record<string, string | undefined> = process.env,
  builtAppUrl: string | null | undefined = BUILT_APP_URL,
): boolean {
  if (env.AUTH_TEST_RETURN_TOKEN !== "1") return false;
  if (!isLocalAppUrl(env.NEXT_PUBLIC_APP_URL)) return false;
  if (env.NEXTAUTH_URL && !isLocalAppUrl(env.NEXTAUTH_URL)) return false;
  if (builtAppUrl && !isLocalAppUrl(builtAppUrl)) return false;
  if (env.NODE_ENV !== "production") return true;
  return env.GITHUB_ACTIONS === "true" && !env.VERCEL && !env.VERCEL_ENV;
}

export function appBaseUrl(req: Request): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL || process.env.NEXTAUTH_URL;
  if (configured) return configured.replace(/\/+$/, "");
  // Never build emailed links from request data in production (reset poisoning).
  if (process.env.NODE_ENV === "production") {
    throw new Error("NEXT_PUBLIC_APP_URL must be set to send auth links");
  }
  return new URL(req.url).origin;
}
