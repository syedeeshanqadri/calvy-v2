import LoginForm, { ACCOUNT_DELETED_MESSAGE, type LoginInitial } from "./LoginForm";
import { formCsrfToken, returnPath } from "@/lib/formPage";

export const dynamic = "force-dynamic"; // the form token is per browser

// What the plain-form routes and the emailed links answer with (/api/form/login, /api/form/magic-link, ?error= from NextAuth and the old links). Fixed texts only: nothing from the URL is shown.
const MESSAGES: Record<string, string> = {
  csrf: "Your page was out of date. Please try again.",
  bad: "Invalid email or password.",
  unverified: "Your email is not verified yet. Choose \"Email me a sign-in link\" below: it signs you in and verifies your email.",
  deleted: ACCOUNT_DELETED_MESSAGE,
  rate: "Too many attempts. Please wait a minute and try again.",
  email: "Enter your email address first.",
  link: "That sign-in link has expired or was already used. Ask for a new one below.",
  signedup: "Your account was created. Choose \"Email me a sign-in link\" below to sign in.",
  GoogleLinkRequired: "An account with this email already exists. Sign in with your email and password first, then choose \"Link Google\" in Settings.",
  AccountDeleted: ACCOUNT_DELETED_MESSAGE,
  GoogleDenied: "We could not sign you in with Google. Make sure your Google email is verified, or use your email and password.",
  AccessDenied: "We could not sign you in with Google. Make sure your Google email is verified, or use your email and password.",
  "expired-token": "Your verification link has expired. Enter your email below and choose Resend verification email.",
  "invalid-token": "Invalid verification link. Enter your email below and choose Resend verification email.",
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const code = one("e") || one("error");
  const initial: LoginInitial = {
    ...(MESSAGES[code] ? { error: MESSAGES[code] } : {}),
    ...(one("verified") === "1" ? { success: "Email verified! You can now sign in." } : {}),
    ...(one("reset") === "1" ? { success: "Your password was changed. Sign in with your new password." } : {}),
    ...(code === "expired-token" || code === "invalid-token" || code === "unverified" ? { canResend: true } : {}),
    ...(one("sent") === "1" ? { magicSent: true } : {}),
  };
  const csrf = await formCsrfToken(returnPath("/login", sp));
  return <LoginForm csrf={csrf} initial={initial} />;
}
