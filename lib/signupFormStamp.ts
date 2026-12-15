import { signTicket } from "@/lib/signedTicket";

export const SIGNUP_FORM_PURPOSE = "signup-form";

/** A signed "this form was shown at <time>" stamp for the plain sign-up form: the server's own measure of how long it was open (a script-less browser cannot time itself). */
export function signupFormStamp(now = Date.now()): string {
  return signTicket(SIGNUP_FORM_PURPOSE, String(now), process.env.NEXTAUTH_SECRET ?? "", 2 * 3_600_000, now);
}

/** The cookie that brings a refused plain-form sign-up back filled in (only /signup, 5 minutes, never a secret). */
export const SIGNUP_DRAFT_COOKIE = "calvy_signup_draft";

export interface SignupDraft { name: string; businessName: string; email: string; phone: string; timezone: string }

/** Read the draft cookie value defensively: anything that is not the expected shape is ignored. */
export function parseSignupDraft(raw: string | undefined): SignupDraft | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(decodeURIComponent(raw)) as Record<string, unknown>;
    const s = (k: string, max: number) => (typeof v[k] === "string" ? (v[k] as string).slice(0, max) : "");
    return { name: s("name", 120), businessName: s("businessName", 120), email: s("email", 254), phone: s("phone", 30), timezone: s("timezone", 40) };
  } catch { return null; }
}
