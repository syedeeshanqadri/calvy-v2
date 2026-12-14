import { signTicket } from "@/lib/signedTicket";

export const SIGNUP_FORM_PURPOSE = "signup-form";

/** A signed "this form was shown at <time>" stamp for the plain sign-up form: the server's own measure of how long it was open (a script-less browser cannot time itself). */
export function signupFormStamp(now = Date.now()): string {
  return signTicket(SIGNUP_FORM_PURPOSE, String(now), process.env.NEXTAUTH_SECRET ?? "", 2 * 3_600_000, now);
}
