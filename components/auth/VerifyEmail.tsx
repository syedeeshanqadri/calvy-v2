"use client";
import { useEffect, useState } from "react";
import { useSession } from "next-auth/react";
import { MailWarning, X } from "lucide-react";
import { VerifyCodeBox } from "@/components/auth/VerifyCodeBox";

/** False only when the session says the owner's email is unverified. Older sessions (no flag) and customers count as fine. */
export function useEmailVerified(): boolean {
  const { data } = useSession();
  return data?.user?.emailVerified !== false;
}

/** Signed-in owners verify with the same 6-digit code everywhere (no link, no navigation). After it, reload so the pages and gates see the verified flag. */
function CodeVerify() {
  const { data } = useSession();
  const email = data?.user?.email ?? "your email";
  return <VerifyCodeBox email={email} tone="amber" onVerified={() => window.setTimeout(() => window.location.reload(), 600)} />;
}

/** Inline, in place of a locked control: "Verify your email to continue" with a resend button. Not a redirect. */
export function VerifyEmailInline({ what }: { what?: string }) {
  return (
    <div role="status" data-testid="verify-inline" className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
      <p className="font-semibold flex items-center gap-2"><MailWarning size={16} aria-hidden />Verify your email to continue</p>
      <p className="mt-1 text-amber-800">{what ? `${what} needs a verified email address.` : "This needs a verified email address."} We will email you a 6-digit code.</p>
      <div className="mt-2"><CodeVerify /></div>
    </div>
  );
}

const DISMISS_KEY = "calvy_verify_banner_dismissed_until";

/** The dashboard banner for an owner who has not verified yet. Dismissible for three days; it comes back until they verify. */
export function VerifyEmailBanner() {
  const verified = useEmailVerified();
  const [hidden, setHidden] = useState(true);
  useEffect(() => {
    try { setHidden(Number(localStorage.getItem(DISMISS_KEY) ?? 0) > Date.now()); } catch { setHidden(false); }
  }, []);
  if (verified || hidden) return null;
  function dismiss() {
    setHidden(true);
    try { localStorage.setItem(DISMISS_KEY, String(Date.now() + 3 * 86_400_000)); } catch { /* storage blocked: it just stays hidden this visit */ }
  }
  return (
    <div role="status" data-testid="verify-banner" className="flex items-start gap-3 border-b border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-900">
      <MailWarning size={16} className="mt-0.5 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">
        <span className="font-semibold">Verify your email.</span> <span>It keeps your account safe and unlocks payments, WhatsApp and exports.</span>
        <div className="mt-2"><CodeVerify /></div>
      </div>
      <button type="button" onClick={dismiss} aria-label="Dismiss" className="shrink-0 min-h-11 min-w-11 -my-2 inline-flex items-center justify-center text-amber-700 hover:text-amber-900"><X size={16} aria-hidden /></button>
    </div>
  );
}

/** Shows the inline "Verify your email to continue" only while the owner is unverified; renders nothing otherwise. Put it above a locked control. */
export function VerifyGateNotice({ what }: { what?: string }) {
  return useEmailVerified() ? null : <VerifyEmailInline what={what} />;
}

/** Renders its children for a verified owner and the inline notice for an unverified one (used where a download link would just fail). */
export function VerifiedOnly({ what, children }: { what?: string; children: React.ReactNode }) {
  return useEmailVerified() ? <>{children}</> : <VerifyEmailInline what={what} />;
}
