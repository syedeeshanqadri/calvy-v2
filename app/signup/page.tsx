import SignupForm from "./SignupForm";
import { turnstileSiteKey } from "@/lib/turnstile";
import { formCsrfToken, returnPath } from "@/lib/formPage";
import { signupFormStamp } from "@/lib/signupFormStamp";

export const dynamic = "force-dynamic"; // the Turnstile site key is read from the environment at request time; the form token is per browser

// What /api/form/signup answers with. Fixed texts only.
const MESSAGES: Record<string, string> = {
  csrf: "Your page was out of date. Please try again.",
  exists: "An account with this email already exists. Sign in with Google, or choose \"Email me a sign-in link\" on the sign-in page.",
  rate: "Too many sign-ups from this connection. Please try again later.",
  bot: "We could not confirm you are not a robot. Please wait a few seconds, reload the page and try again.",
  invalid: "Please check your details (all fields, a valid email, and a phone number for India) and try again.",
};

export default async function SignupPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const e = typeof sp.e === "string" ? sp.e : "";
  const csrf = await formCsrfToken(returnPath("/signup", sp));
  return <SignupForm turnstileSiteKey={turnstileSiteKey()} csrf={csrf} stamp={signupFormStamp()} initialError={MESSAGES[e]} />;
}
