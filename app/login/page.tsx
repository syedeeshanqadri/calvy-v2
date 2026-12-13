"use client";
import { useState, useEffect } from "react";
import { signIn } from "next-auth/react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import SocialAuthButtons from "@/components/auth/SocialAuthButtons";
import AuthShell, { inputClass, primaryBtn, secondaryBtn, linkClass } from "@/components/auth/AuthShell";
import PasswordInput from "@/components/auth/PasswordInput";
import { postAuth } from "@/components/auth/authApi";

const ACCOUNT_DELETED_MESSAGE = "This account was deleted because its email was not verified within 7 days. If this was a mistake, write to support@calvy.io within 30 days of the deletion and we will restore it.";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [loading, setLoading] = useState(false);
  const [canResend, setCanResend] = useState(false);
  const [resending, setResending] = useState(false);
  const [resendMsg, setResendMsg] = useState("");
  const [resendError, setResendError] = useState("");
  const [emailError, setEmailError] = useState("");
  const [magicBusy, setMagicBusy] = useState(false);
  const [magicMsg, setMagicMsg] = useState("");
  const [signedOut, setSignedOut] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("session") === "ended") {
      setSignedOut(true);
      const m = document.cookie.match(/(?:^|; )calvy_signed_out_hint=([^;]*)/);
      if (m) { try { setEmail(decodeURIComponent(decodeURIComponent(m[1]))); } catch { /* leave it empty */ } }
      document.cookie = "calvy_signed_out_hint=; Max-Age=0; Path=/login";
    }
    if (params.get("verified") === "1") setSuccess("Email verified! You can now sign in.");
    if (params.get("reset") === "1") setSuccess("Your password was changed. Sign in with your new password.");
    if (params.get("error") === "GoogleLinkRequired") {
      setError("An account with this email already exists. Sign in with your email and password first, then choose \"Link Google\" in Settings.");
    }
    if (params.get("error") === "AccountDeleted") setError(ACCOUNT_DELETED_MESSAGE);
    if (params.get("error") === "GoogleDenied" || params.get("error") === "AccessDenied") {
      setError("We could not sign you in with Google. Make sure your Google email is verified, or use your email and password.");
    }
    if (params.get("error") === "expired-token") {
      setError("Your verification link has expired. Enter your email below and choose Resend verification email.");
      setCanResend(true);
    }
    if (params.get("error") === "invalid-token") {
      setError("Invalid verification link. Enter your email below and choose Resend verification email.");
      setCanResend(true);
    }
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setSuccess("");
    setResendMsg("");
    setResendError("");
    setEmailError("");
    setCanResend(false);
    setLoading(true);
    const result = await signIn("credentials", { email, password, redirect: false });
    setLoading(false);
    if (result?.error === "EmailNotVerified") {
      setError("Your email is not verified yet. Choose \"Email me a sign-in link\" below: it signs you in and verifies your email.");
      setCanResend(true);
    } else if (result?.error === "AccountDeleted") {
      setError(ACCOUNT_DELETED_MESSAGE);
    } else if (result?.error === "TooManyAttempts") {
      setError("Too many attempts. Please wait a minute and try again.");
    } else if (result?.error) {
      setError("Invalid email or password.");
    } else {
      router.push("/dashboard");
      router.refresh();
    }
  }

  async function handleResend() {
    setResendMsg("");
    setResendError("");
    setEmailError("");
    if (!email.trim()) {
      setEmailError("Enter your email address first.");
      document.getElementById("login-email")?.focus();
      return;
    }
    setResending(true);
    const r = await postAuth("/api/auth/resend-verification", { email: email.trim() });
    setResending(false);
    if (r.ok) setResendMsg("If that account is not verified yet, we've sent a new link.");
    else setResendError(r.message);
  }

  async function handleMagic() {
    setMagicMsg(""); setError(""); setEmailError("");
    if (!email.trim()) { setEmailError("Enter your email address first."); document.getElementById("login-email")?.focus(); return; }
    setMagicBusy(true);
    const r = await postAuth("/api/auth/magic-link", { email: email.trim() });
    setMagicBusy(false);
    if (r.ok) setMagicMsg("If that email has an account, we have sent a sign-in link. It works once and lasts 15 minutes.");
    else setError(r.message);
  }

  return (
    <AuthShell>
      <h1 className="font-syne font-bold text-2xl text-[#0f0f1a] mb-1">Welcome back</h1>
      <p className="text-[#6b6b80] text-sm mb-7">Sign in to your business dashboard</p>

      {signedOut && (
        <div role="status" className="mb-5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-sm px-4 py-3 space-y-3">
          <p>For your security we signed you out because your email was verified on another device.</p>
          <button type="button" onClick={handleMagic} disabled={magicBusy} aria-busy={magicBusy || undefined} className={secondaryBtn}>{magicBusy ? "Sending…" : "Send me a sign-in link"}</button>
        </div>
      )}

      <form method="post" action="/api/form/needs-js" onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label htmlFor="login-email" className="text-sm font-medium text-[#0f0f1a] block mb-1.5">Email</label>
          <input
            id="login-email"
            type="email"
            required
            autoComplete="username"
            value={email}
            onChange={e => { setEmail(e.target.value); setEmailError(""); }}
            placeholder="you@business.com"
            aria-invalid={emailError ? true : undefined}
            aria-describedby={emailError ? "login-email-error" : undefined}
            className={inputClass}
          />
          {emailError && <p id="login-email-error" role="alert" className="text-sm text-red-600 mt-1.5">{emailError}</p>}
        </div>
        <PasswordInput
          id="login-password"
          label="Password"
          autoComplete="current-password"
          value={password}
          onChange={setPassword}
          placeholder="••••••••"
          labelAction={
            <Link href="/forgot-password" className={`${linkClass} text-sm min-h-11 inline-flex items-center`}>
              Forgot password?
            </Link>
          }
        />

        <div aria-live="polite">
          {success && <p className="text-sm text-green-700 bg-green-50 rounded-xl px-4 py-3">{success}</p>}
        </div>
        <div role="alert">
          {error && <p className="text-sm text-red-600 bg-red-50 rounded-xl px-4 py-3">{error}</p>}
        </div>

        {canResend && (
          <div className="space-y-2">
            <button type="button" onClick={handleResend} disabled={resending} className={secondaryBtn}>
              {resending ? "Sending…" : "Resend verification email"}
            </button>
            <div role="status">
              {resendMsg && <p className="text-sm text-green-700 bg-green-50 rounded-xl px-4 py-3">{resendMsg}</p>}
            </div>
            <div role="alert">
              {resendError && <p className="text-sm text-red-600 bg-red-50 rounded-xl px-4 py-3">{resendError}</p>}
            </div>
          </div>
        )}

        <button type="submit" disabled={loading} className={primaryBtn}>
          {loading ? "Signing in…" : "Sign in"}
        </button>
      </form>

      <div className="mt-3 space-y-2">
        <button type="button" onClick={handleMagic} disabled={magicBusy} aria-busy={magicBusy || undefined} className={secondaryBtn}>{magicBusy ? "Sending…" : "Email me a sign-in link"}</button>
        <div role="status">{magicMsg && <p className="text-sm text-green-700 bg-green-50 rounded-xl px-4 py-3">{magicMsg}</p>}</div>
      </div>

      <SocialAuthButtons callbackUrl="/dashboard" />

      <p className="text-center text-sm text-[#6b6b80] mt-6">
        No account?{" "}
        <Link href="/signup" className={linkClass}>Get started free</Link>
      </p>
    </AuthShell>
  );
}
