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

/**
 * Test-only hook: when AUTH_TEST_RETURN_TOKEN=1, the auth routes add the raw
 * token (or 6-digit code) to their JSON response so end-to-end checks can run
 * without a mailbox. Active in development, and in a production build only
 * inside GitHub Actions (the CI smoke job runs `npm start` against a throwaway
 * Postgres). Never on Vercel, and no deployment sets AUTH_TEST_RETURN_TOKEN.
 */
export function testTokenHookEnabled(env: Record<string, string | undefined> = process.env): boolean {
  if (env.AUTH_TEST_RETURN_TOKEN !== "1") return false;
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
