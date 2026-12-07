"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import QRCode from "qrcode";
import { CheckCircle2, Copy, Download, ExternalLink, Lock, MessageCircle, Share2 } from "lucide-react";
import { Logo } from "@/components/ui/Logo";
import { publicSiteUrl } from "@/lib/siteBase";
import { ONBOARDING_UPGRADE_COOKIE } from "@/lib/onboardingUpgrade";
import { secondaryBtn, primaryBtn } from "@/components/auth/AuthShell";
import { SecureAccount } from "@/components/auth/SecureAccount";
import { VerifyCodeBox } from "@/components/auth/VerifyCodeBox";
import { UNPUBLISHED_LINE, pendingLinkNote, type PublicSiteState } from "@/lib/publicSite";
import { ownerPreviewHref } from "@/lib/primaryAddress";

const ROOT_DOMAIN = process.env.NEXT_PUBLIC_ROOT_DOMAIN || "calvy.io";

/**
 * The last onboarding screen. It follows the public site's own state (lib/publicSite.ts), so it never says "live" while visitors get a 404:
 * - live: "You're live 🎉" with the booking link (Copy, Share, WhatsApp), the QR code, View my site and Go to dashboard;
 * - unverified (the owner's email is not verified yet, any sign-up path): "Almost live" with the 6-digit code box right here. The link is greyed with
 *   "goes live after verification", every share action is disabled, and Go to dashboard still works. A correct code flips the screen to
 *   "You're live 🎉" in place, without a reload;
 * - unpublished (onboarding not finished; this page normally redirects to the wizard first): "Your site goes public when you finish setup";
 * - suspended: the link and share actions stay disabled, with a line to contact support.
 * While held or unpublished, the owner can preview the site (only they can see it, lib/primaryAddress.ts).
 */
export default function LiveScreen({ name, slug, paidPlanName, secure = false, siteState = "live", email = "" }: { name: string; slug: string; paidPlanName: string | null; secure?: boolean; siteState?: PublicSiteState; email?: string }) {
  const [state, setState] = useState<PublicSiteState>(siteState);
  const live = state === "live";
  const siteUrl = publicSiteUrl(slug, ROOT_DOMAIN);
  const bookingUrl = siteUrl ? `${siteUrl}/book` : "";
  const [copied, setCopied] = useState(false);
  const [qr, setQr] = useState("");
  const dl = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    // The onboarding hand-over is over: forget the "final step" marker so Billing is the normal page again.
    try { document.cookie = `${ONBOARDING_UPGRADE_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax`; } catch { /* cookies blocked */ }
  }, []);
  useEffect(() => {
    // No QR code for a site that is not public yet: a printed code that opens a 404 is worse than none.
    if (!bookingUrl || !live) return;
    QRCode.toDataURL(bookingUrl, { width: 640, margin: 2, errorCorrectionLevel: "M" }).then(setQr).catch(() => setQr(""));
  }, [bookingUrl, live]);

  async function copy() { if (!live) return; try { await navigator.clipboard.writeText(bookingUrl); setCopied(true); setTimeout(() => setCopied(false), 1800); } catch { /* clipboard blocked */ } }
  async function share() {
    if (!live) return;
    if (navigator.share) { try { await navigator.share({ title: name, text: `Book with ${name}`, url: bookingUrl }); return; } catch { return; } }
    void copy();
  }
  const whatsapp = `https://wa.me/?text=${encodeURIComponent(`Book with ${name}: ${bookingUrl}`)}`;
  const off = "opacity-50 cursor-not-allowed pointer-events-none";

  return (
    <div className="min-h-dvh bg-[#0f0f1a] flex items-start sm:items-center justify-center px-4 safe-pt-4 safe-pb-4 py-6">
      <div className="w-full max-w-lg">
        <div className="flex justify-center mb-6"><Logo width={110} className="brightness-0 invert" /></div>
        <div className="bg-white rounded-3xl p-5 sm:p-8 shadow-2xl" data-testid="live-screen" data-site-state={state}>
          <div className="mb-5">
            <p className="text-xs text-[#6b6b80] mb-2">Step 7 of 7</p>
            <div role="progressbar" aria-valuemin={1} aria-valuemax={7} aria-valuenow={7} aria-label="Setup progress" className="h-1.5 rounded-full bg-[#f0ede8] overflow-hidden"><div className="h-full bg-[#0284c7] w-full" /></div>
          </div>
          {live ? (
            <>
              <h1 className="font-syne font-bold text-2xl text-[#0f0f1a] mb-1">You&apos;re live 🎉</h1>
              <p className="text-sm text-[#6b6b80]">{name} is ready to take bookings. Share your link with customers.</p>
            </>
          ) : state === "unverified" ? (
            <>
              <h1 className="font-syne font-bold text-2xl text-[#0f0f1a] mb-1">Almost live — verify your email to publish</h1>
              <p className="text-sm text-[#6b6b80]">{name} is set up. Your site goes public as soon as you enter the 6-digit code we email to {email || "you"}.</p>
              <div className="mt-4 rounded-xl border border-sky-200 bg-sky-50/60 px-4 py-3" data-testid="live-verify">
                <VerifyCodeBox email={email} tone="plain" onVerified={() => setState("live")} />
              </div>
              <a href={ownerPreviewHref(slug)} target="_blank" rel="noreferrer" data-testid="owner-preview" className="mt-2 inline-block text-xs font-semibold text-[#0284c7] underline underline-offset-2">Preview my site (only you can see it)</a>
            </>
          ) : state === "unpublished" ? (
            <>
              <h1 className="font-syne font-bold text-2xl text-[#0f0f1a] mb-1">{UNPUBLISHED_LINE}</h1>
              <p className="text-sm text-[#6b6b80]">{name} is not public yet. Visitors see it once setup is done.</p>
              <div className="mt-3 flex items-center gap-4">
                <Link href="/onboarding" data-testid="finish-setup" className={`${primaryBtn} inline-flex items-center justify-center !px-4`}>Finish setup</Link>
                <a href={ownerPreviewHref(slug)} target="_blank" rel="noreferrer" data-testid="owner-preview" className="text-xs font-semibold text-[#0284c7] underline underline-offset-2">Preview my site</a>
              </div>
            </>
          ) : (
            <>
              <h1 className="font-syne font-bold text-2xl text-[#0f0f1a] mb-1">Your site is paused</h1>
              <p className="text-sm text-[#6b6b80]">{name} is set up, but the account is temporarily suspended, so the site is not public. Please contact Calvy support.</p>
            </>
          )}

          {paidPlanName && (
            <p role="status" data-testid="plan-active" className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-green-50 px-3 py-1 text-xs font-semibold text-green-700"><CheckCircle2 size={14} aria-hidden />{paidPlanName} active</p>
          )}

          <div className={`mt-4 rounded-xl px-3 py-3 text-sm break-all ${live ? "bg-[#f8f7f4]" : "bg-[#f8f7f4] text-[#9a9aab]"}`} data-testid="booking-link" aria-disabled={!live}>
            {bookingUrl}
            {!live && <span className="mt-1 flex items-center gap-1 text-xs font-semibold text-[#6b6b80] break-normal" data-testid="link-pending"><Lock size={12} aria-hidden />{pendingLinkNote(state)}</span>}
          </div>
          <div className="mt-3 grid grid-cols-3 gap-2">
            <button type="button" onClick={copy} disabled={!live} className={`${secondaryBtn} gap-1.5 !px-2 disabled:opacity-50 disabled:cursor-not-allowed`}><Copy size={14} aria-hidden />{copied ? "Copied" : "Copy"}</button>
            <button type="button" onClick={share} disabled={!live} className={`${secondaryBtn} gap-1.5 !px-2 disabled:opacity-50 disabled:cursor-not-allowed`}><Share2 size={14} aria-hidden />Share</button>
            <a href={live ? whatsapp : undefined} target="_blank" rel="noreferrer" aria-disabled={!live} tabIndex={live ? undefined : -1} className={`${secondaryBtn} gap-1.5 !px-2 ${live ? "" : off}`}><MessageCircle size={14} aria-hidden />WhatsApp</a>
          </div>

          <div className="mt-5 flex items-center gap-4 rounded-2xl border border-[#e8e6e0] p-3">
            {live && qr ? <img src={qr} alt={`QR code for ${name}'s booking link`} width={112} height={112} className="rounded-lg" data-testid="qr" /> : <div className="size-28 rounded-lg bg-[#f8f7f4]" aria-hidden />}
            <div className="min-w-0">
              <p className="text-sm font-semibold text-[#0f0f1a]">Your QR code</p>
              <p className="text-xs text-[#6b6b80] mb-2">{live ? "Print it or put it on your counter: scanning opens your booking page." : "Ready once your site is live."}</p>
              <a ref={dl} href={live && qr ? qr : undefined} download={`${slug}-booking-qr.png`} aria-disabled={!live || !qr} tabIndex={live && qr ? undefined : -1} className={`${secondaryBtn} gap-1.5 !px-3 ${live && qr ? "" : off}`}><Download size={14} aria-hidden />Download PNG</a>
            </div>
          </div>

          {secure && live && <div className="mt-5"><SecureAccount callbackUrl="/onboarding/live" /></div>}

          <div className="mt-6 space-y-2">
            <a href={live ? siteUrl : undefined} target="_blank" rel="noreferrer" aria-disabled={!live} tabIndex={live ? undefined : -1} className={`${secondaryBtn} gap-1.5 ${live ? "" : off}`}><ExternalLink size={14} aria-hidden />View my site</a>
            <Link href="/dashboard" className={`${primaryBtn} flex items-center justify-center`}>Go to dashboard</Link>
          </div>
        </div>
      </div>
    </div>
  );
}
