"use client";
import { MailCheck } from "lucide-react";
import { VerifyCodeBox } from "@/components/auth/VerifyCodeBox";

/**
 * The persistent dashboard banner for an owner whose email is not verified (any sign-up path): the site is not public until then. Not
 * dismissible. `line` comes from lib/publicSite.ts unverifiedBannerLine (with the deletion countdown once there is a deadline).
 */
export function VerifyCodeStep({ email, line }: { email: string; line: string }) {
  return (
    <div role="region" aria-label="Verify your email" data-testid="verify-banner" className="border-b border-amber-200 bg-amber-50 px-4 py-4 text-sm text-amber-900">
      <div className="mx-auto max-w-xl">
        <p className="font-semibold flex items-center gap-2 text-base" data-testid="verify-banner-line"><MailCheck size={18} aria-hidden />{line}</p>
        <p className="mt-1 mb-3 text-amber-800">Your site is not public yet, and customer emails, WhatsApp and payments stay off until you verify {email}. Enter the 6-digit code we email you.</p>
        <VerifyCodeBox email={email} onVerified={() => window.setTimeout(() => window.location.reload(), 600)} />
      </div>
    </div>
  );
}
