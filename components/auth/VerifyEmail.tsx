"use client";
import { useSession } from "next-auth/react";
import { MailWarning } from "lucide-react";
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

/** Shows the inline "Verify your email to continue" only while the owner is unverified; renders nothing otherwise. Put it above a locked control. */
export function VerifyGateNotice({ what }: { what?: string }) {
  return useEmailVerified() ? null : <VerifyEmailInline what={what} />;
}

/** Renders its children for a verified owner and the inline notice for an unverified one (used where a download link would just fail). */
export function VerifiedOnly({ what, children }: { what?: string; children: React.ReactNode }) {
  return useEmailVerified() ? <>{children}</> : <VerifyEmailInline what={what} />;
}
