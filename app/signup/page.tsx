import SignupForm from "./SignupForm";
import { turnstileSiteKey } from "@/lib/turnstile";
import { formCsrfToken, returnPath } from "@/lib/formPage";
import { signupFormStamp, parseSignupDraft, SIGNUP_DRAFT_COOKIE } from "@/lib/signupFormStamp";
import { cookies } from "next/headers";

export const dynamic = "force-dynamic"; // the Turnstile site key is read from the environment at request time; the form token is per browser

// What /api/form/signup answers with. Fixed texts only.
const MESSAGES: Record<string, string> = {
  csrf: "Your page was out of date. Please try again.",
  exists: "An account with this email already exists. Sign in with Google, or choose \"Email me a sign-in link\" on the sign-in page.",
  rate: "Too many sign-ups from this connection. Please try again later.",
  bot: "Please check your details and press the button again.",
  invalid: "Please check your details (all fields, a valid email, and a phone number for India) and try again.",
};

export default async function SignupPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const e = typeof sp.e === "string" ? sp.e : "";
  const csrf = await formCsrfToken(returnPath("/signup", sp));
  const draft = e ? parseSignupDraft((await cookies()).get(SIGNUP_DRAFT_COOKIE)?.value) : null;
  return <SignupForm turnstileSiteKey={turnstileSiteKey()} csrf={csrf} stamp={signupFormStamp()} initialError={MESSAGES[e]} draft={draft} />;
}
