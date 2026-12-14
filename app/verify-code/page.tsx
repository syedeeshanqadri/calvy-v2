import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import AuthShell, { inputClass, primaryBtn, secondaryBtn } from "@/components/auth/AuthShell";
import { formCsrfToken, returnPath } from "@/lib/formPage";

export const metadata: Metadata = { title: "Verify your email | Calvy", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

// The answers of /api/form/verify-code (fixed texts, picked by a short code).
const MESSAGES: Record<string, { ok: boolean; text: string }> = {
  sent: { ok: true, text: "We sent a 6-digit code to your email. It lasts 15 minutes." },
  wrong: { ok: false, text: "That code is not right. Check the email and try again." },
  expired: { ok: false, text: "That code has expired. Send a new one." },
  locked: { ok: false, text: "Too many wrong tries. Send a new code." },
  none: { ok: false, text: "Send a code to your email first." },
  wait: { ok: false, text: "Please wait a few minutes before trying again." },
  fail: { ok: false, text: "Could not send the email. Try again." },
  csrf: { ok: false, text: "Your page was out of date. Please try again." },
};

/** The 6-digit email code, as plain forms (works without JavaScript). Where a sign-up without scripts lands, and where "Verify your email" can send you. */
export default async function VerifyEmailPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const session = await getServerSession(authOptions);
  const uid = session?.user?.id;
  if (!uid || session.user.kind === "customer") redirect("/login");
  const user = await prisma.user.findUnique({ where: { id: uid }, select: { email: true, emailVerified: true } });
  if (!user) redirect("/login");
  const m = typeof sp.m === "string" ? sp.m : "";
  const verified = !!user.emailVerified || m === "done";
  const csrf = await formCsrfToken(returnPath("/verify-code", sp));
  const msg = MESSAGES[m];
  return (
    <AuthShell className="text-center">
      {verified ? (
        <div data-testid="verify-done">
          <h1 className="font-syne font-bold text-2xl text-[#0f0f1a] mb-2">Email verified</h1>
          <p className="text-sm text-[#6b6b80] mb-6">Thank you. Your account is ready.</p>
          <Link href="/dashboard" className={primaryBtn}>Continue to your dashboard</Link>
        </div>
      ) : (
        <div data-testid="verify-page">
          <h1 className="font-syne font-bold text-2xl text-[#0f0f1a] mb-2">Verify your email</h1>
          <p className="text-sm text-[#6b6b80] mb-1">We confirm your address with a 6-digit code.</p>
          <p className="text-sm font-semibold text-[#0f0f1a] mb-5 break-all">{user.email}</p>
          {msg && <p role="status" data-testid="verify-message" className={`mb-4 text-sm rounded-xl px-4 py-3 ${msg.ok ? "text-green-700 bg-green-50" : "text-red-600 bg-red-50"}`}>{msg.text}</p>}
          <form method="post" action="/api/form/verify-code" className="mb-4">
            <input type="hidden" name="csrf" value={csrf} />
            <input type="hidden" name="action" value="send" />
            <button type="submit" className={secondaryBtn}>{m === "sent" ? "Send a new code" : "Email me a 6-digit code"}</button>
          </form>
          <form method="post" action="/api/form/verify-code" className="space-y-3 text-left">
            <input type="hidden" name="csrf" value={csrf} />
            <input type="hidden" name="action" value="check" />
            <label htmlFor="verify-code" className="text-sm font-medium text-[#0f0f1a] block">6-digit code</label>
            <input id="verify-code" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} required placeholder="123456" className={inputClass} />
            <button type="submit" className={primaryBtn}>Verify</button>
          </form>
          <p className="text-xs text-[#6b6b80] mt-5">Setting up your site needs JavaScript. <Link href="/onboarding" className="underline">Continue</Link></p>
        </div>
      )}
    </AuthShell>
  );
}
