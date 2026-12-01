"use client";
import { MailCheck } from "lucide-react";
import { VerifyCodeBox } from "@/components/auth/VerifyCodeBox";

/**
 * "Verify your email to publish your site": for an owner who signed up through the bot-check fallback (Turnstile was blocked in their browser).
 * Their site stays offline, and no customer email/WhatsApp or payment connection works, until they type the 6-digit code we email them.
 */
export function VerifyCodeStep({ email }: { email: string }) {
  return (
    <div role="region" aria-label="Verify your email" data-testid="verify-code-step" className="border-b border-amber-200 bg-amber-50 px-4 py-4 text-sm text-amber-900">
      <div className="mx-auto max-w-xl">
        <p className="font-semibold flex items-center gap-2 text-base"><MailCheck size={18} aria-hidden />Verify your email to publish your site</p>
        <p className="mt-1 mb-3 text-amber-800">Our security check could not run in your browser, so your site is not public yet, and customer emails, WhatsApp and payments stay off until you verify {email}.</p>
        <VerifyCodeBox email={email} onVerified={() => window.setTimeout(() => window.location.reload(), 600)} />
      </div>
    </div>
  );
}
