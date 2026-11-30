"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { signIn } from "next-auth/react";
import SocialAuthButtons from "@/components/auth/SocialAuthButtons";
import AuthShell, { inputClass, primaryBtn, linkClass } from "@/components/auth/AuthShell";
import { useTurnstile, reportTurnstileFailure } from "@/components/auth/TurnstileField";
import { TURNSTILE_MESSAGES, failureCode } from "@/lib/turnstileMessages";
import { detectRegion } from "@/lib/onboarding";
import { Check } from "lucide-react";

function SignupAside() {
  return (
    <>
      <div className="absolute -top-16 -right-10 w-56 h-56 rounded-full bg-white/10 blur-2xl" aria-hidden />
      <h2 className="relative font-syne font-extrabold text-3xl text-white leading-tight text-balance">Your website and booking page, ready in minutes</h2>
      <p className="relative mt-3 text-sky-100">Start free. No password needed now, and no credit card.</p>
      <ul className="relative mt-7 space-y-3 text-sky-50">
        {["Time slots or token queues", "Reminders that go out on their own", "Your own words for your kind of business"].map((t) => (
          <li key={t} className="flex items-start gap-3"><span className="mt-0.5 w-5 h-5 rounded-full bg-white/20 flex items-center justify-center shrink-0"><Check size={12} strokeWidth={3} aria-hidden /></span>{t}</li>
        ))}
      </ul>
    </>
  );
}

/** Passwordless sign-up: name, business name, email, phone (required in India). No password and no email step: the owner is signed in at once. */
export default function SignupForm({ turnstileSiteKey }: { turnstileSiteKey: string | null }) {
  const { host: turnstileHost, getToken: getTurnstileToken, reset: resetTurnstile, isReady: turnstileReady, interactive: turnstileInteractive } = useTurnstile(turnstileSiteKey);
  const router = useRouter();
  const [form, setForm] = useState({ name: "", businessName: "", email: "", phone: "" });
  const [phoneRequired, setPhoneRequired] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [checking, setChecking] = useState(false); // waiting for the bot check ("Checking you're human…")
  const [retryable, setRetryable] = useState(false); // the last failure was the bot check: show Retry
  const [done, setDone] = useState(false); // account made, but the automatic sign-in failed: fall back to "check your email"

  useEffect(() => {
    setPhoneRequired(detectRegion(Intl.DateTimeFormat().resolvedOptions().timeZone) === "IN");
  }, []);

  function set(field: string, value: string) {
    setForm((prev) => ({ ...prev, [field]: value }));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    await submit();
  }

  async function submit() {
    setError("");
    setRetryable(false);
    setLoading(true);
    // The check started when the page opened; normally the token is ready and this does not wait. If it is not, say so, and wait up to 15 s.
    if (!turnstileReady()) setChecking(true);
    const outcome = await getTurnstileToken();
    setChecking(false);
    if ("failure" in outcome) {
      reportTurnstileFailure(outcome.failure, "signup");
      resetTurnstile();
      setLoading(false);
      setRetryable(true);
      setError(TURNSTILE_MESSAGES[failureCode({ client: outcome.failure })]);
      return;
    }
    const turnstileToken = outcome.token;

    let res: Response;
    let data: { error?: string; ticket?: string; code?: string } = {};
    try {
      res = await fetch("/api/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...form, ...(turnstileToken ? { turnstileToken } : {}), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
      });
      data = await res.json().catch(() => ({}));
    } catch {
      setLoading(false);
      setError("We could not reach the server. Check your connection and try again.");
      return;
    }
    if (!res.ok || !data.ticket) {
      resetTurnstile();
      setLoading(false);
      setRetryable(typeof data.code === "string" && data.code.startsWith("turnstile-"));
      setError(data.error ?? "Something went wrong. Try again.");
      return;
    }

    // Straight into the wizard; verifying the email can wait.
    const r = await signIn("signup-ticket", { ticket: data.ticket, redirect: false });
    setLoading(false);
    if (r?.error) { setDone(true); return; }
    router.push("/onboarding");
    router.refresh();
  }

  if (done) {
    return (
      <AuthShell className="text-center">
        <h1 className="font-syne font-bold text-2xl text-[#0f0f1a] mb-2">Check your email</h1>
        <p className="text-[#6b6b80] text-sm mb-1">We sent a link to</p>
        <p className="font-semibold text-[#0f0f1a] text-sm mb-6 break-all">{form.email}</p>
        <p className="text-sm text-[#6b6b80] mb-5">Open it to verify your email and set your password, then sign in.</p>
        <Link href="/login" className={primaryBtn}>Go to sign in</Link>
      </AuthShell>
    );
  }

  return (
    <AuthShell aside={<SignupAside />}>
      <h1 className="font-syne font-bold text-2xl text-[#0f0f1a] mb-1">Create your account</h1>
      <p className="text-[#6b6b80] text-sm mb-7">Get your website in under 10 minutes. No password needed now.</p>

      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="signup-name" className="text-sm font-medium text-[#0f0f1a] block mb-1.5">Your name</label>
          <input id="signup-name" type="text" required autoComplete="name" value={form.name} onChange={(e) => set("name", e.target.value)} placeholder="Alex Johnson" className={inputClass} />
        </div>
        <div>
          <label htmlFor="signup-email" className="text-sm font-medium text-[#0f0f1a] block mb-1.5">Email</label>
          <input id="signup-email" type="email" required autoComplete="email" value={form.email} onChange={(e) => set("email", e.target.value)} placeholder="you@business.com" className={inputClass} />
        </div>
        </div>
        <div>
          <label htmlFor="signup-phone" className="text-sm font-medium text-[#0f0f1a] block mb-1.5">
            Phone number {!phoneRequired && <span className="text-[#6b6b80] font-normal">(optional)</span>}
          </label>
          <input id="signup-phone" type="tel" required={phoneRequired} autoComplete="tel" inputMode="tel" value={form.phone} onChange={(e) => set("phone", e.target.value)} placeholder={phoneRequired ? "+91 98765 43210" : "+1 555 000 0000"} className={inputClass} />
        </div>

        <div>
          <label htmlFor="signup-business" className="text-sm font-medium text-[#0f0f1a] block mb-1.5">Business name</label>
          <input id="signup-business" type="text" required autoComplete="organization" value={form.businessName} onChange={(e) => set("businessName", e.target.value)} placeholder="Glow Salon" className={inputClass} />
        </div>

        <div role="alert">
          {error && (
            <div className="text-sm text-red-600 bg-red-50 rounded-xl px-4 py-3 space-y-2">
              <p>{error}</p>
              {retryable && <button type="button" onClick={() => { void submit(); }} className="font-semibold underline underline-offset-2">Retry</button>}
            </div>
          )}
        </div>
        <div role="status" aria-live="polite" className="sr-only">{checking ? "Checking you're human…" : ""}</div>

        <div ref={turnstileHost} data-testid="turnstile-slot" className={turnstileInteractive ? "flex justify-center min-h-[65px] max-w-full overflow-hidden" : undefined} />
        {turnstileInteractive && <p className="text-xs text-[#6b6b80] text-center -mt-2">Tick the box to continue.</p>}

        <button type="submit" disabled={loading} className={primaryBtn}>{checking ? "Checking you're human…" : loading ? "Creating your account…" : "Get started"}</button>
      </form>

      <SocialAuthButtons callbackUrl="/onboarding" providers={["google"]} />

      <p className="text-center text-xs text-[#6b6b80] mt-4">
        By signing up you agree to our <Link href="/terms" className="underline">Terms</Link> and <Link href="/privacy" className="underline">Privacy Policy</Link>.
      </p>
      <p className="text-center text-sm text-[#6b6b80] mt-5 pt-5 border-t border-[#f0ede8]">
        Already have an account? <Link href="/login" className={linkClass}>Sign in</Link>
      </p>
    </AuthShell>
  );
}
