"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import QRCode from "qrcode";
import { CheckCircle2, Copy, Download, ExternalLink, MessageCircle, Share2 } from "lucide-react";
import { Logo } from "@/components/ui/Logo";
import { publicSiteUrl } from "@/lib/siteBase";
import { ONBOARDING_UPGRADE_COOKIE } from "@/lib/onboardingUpgrade";
import { secondaryBtn, primaryBtn } from "@/components/auth/AuthShell";
import { SecureAccount } from "@/components/auth/SecureAccount";

const ROOT_DOMAIN = process.env.NEXT_PUBLIC_ROOT_DOMAIN || "calvy.io";

/** "You're live 🎉": the booking link (copy, Share, WhatsApp), a QR code to download, View my site, Go to dashboard, and a small "Pro active" line for paid owners. */
export default function LiveScreen({ name, slug, paidPlanName, secure = false }: { name: string; slug: string; paidPlanName: string | null; secure?: boolean }) {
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
    if (!bookingUrl) return;
    QRCode.toDataURL(bookingUrl, { width: 640, margin: 2, errorCorrectionLevel: "M" }).then(setQr).catch(() => setQr(""));
  }, [bookingUrl]);

  async function copy() { try { await navigator.clipboard.writeText(bookingUrl); setCopied(true); setTimeout(() => setCopied(false), 1800); } catch { /* clipboard blocked */ } }
  async function share() {
    if (navigator.share) { try { await navigator.share({ title: name, text: `Book with ${name}`, url: bookingUrl }); return; } catch { return; } }
    void copy();
  }
  const whatsapp = `https://wa.me/?text=${encodeURIComponent(`Book with ${name}: ${bookingUrl}`)}`;

  return (
    <div className="min-h-dvh bg-[#0f0f1a] flex items-start sm:items-center justify-center px-4 safe-pt-4 safe-pb-4 py-6">
      <div className="w-full max-w-lg">
        <div className="flex justify-center mb-6"><Logo width={110} className="brightness-0 invert" /></div>
        <div className="bg-white rounded-3xl p-5 sm:p-8 shadow-2xl">
          <div className="mb-5">
            <p className="text-xs text-[#6b6b80] mb-2">Step 7 of 7</p>
            <div role="progressbar" aria-valuemin={1} aria-valuemax={7} aria-valuenow={7} aria-label="Setup progress" className="h-1.5 rounded-full bg-[#f0ede8] overflow-hidden"><div className="h-full bg-[#0284c7] w-full" /></div>
          </div>
          <h1 className="font-syne font-bold text-2xl text-[#0f0f1a] mb-1">You&apos;re live 🎉</h1>
          <p className="text-sm text-[#6b6b80]">{name} is ready to take bookings. Share your link with customers.</p>

          {paidPlanName && (
            <p role="status" data-testid="plan-active" className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-green-50 px-3 py-1 text-xs font-semibold text-green-700"><CheckCircle2 size={14} aria-hidden />{paidPlanName} active</p>
          )}

          <div className="mt-4 rounded-xl bg-[#f8f7f4] px-3 py-3 text-sm break-all" data-testid="booking-link">{bookingUrl}</div>
          <div className="mt-3 grid grid-cols-3 gap-2">
            <button type="button" onClick={copy} className={`${secondaryBtn} gap-1.5 !px-2`}><Copy size={14} aria-hidden />{copied ? "Copied" : "Copy"}</button>
            <button type="button" onClick={share} className={`${secondaryBtn} gap-1.5 !px-2`}><Share2 size={14} aria-hidden />Share</button>
            <a href={whatsapp} target="_blank" rel="noreferrer" className={`${secondaryBtn} gap-1.5 !px-2`}><MessageCircle size={14} aria-hidden />WhatsApp</a>
          </div>

          <div className="mt-5 flex items-center gap-4 rounded-2xl border border-[#e8e6e0] p-3">
            {qr ? <img src={qr} alt={`QR code for ${name}'s booking link`} width={112} height={112} className="rounded-lg" data-testid="qr" /> : <div className="size-28 rounded-lg bg-[#f8f7f4]" aria-hidden />}
            <div className="min-w-0">
              <p className="text-sm font-semibold text-[#0f0f1a]">Your QR code</p>
              <p className="text-xs text-[#6b6b80] mb-2">Print it or put it on your counter: scanning opens your booking page.</p>
              <a ref={dl} href={qr || undefined} download={`${slug}-booking-qr.png`} aria-disabled={!qr} className={`${secondaryBtn} gap-1.5 !px-3 ${qr ? "" : "pointer-events-none opacity-50"}`}><Download size={14} aria-hidden />Download PNG</a>
            </div>
          </div>

          {secure && <div className="mt-5"><SecureAccount callbackUrl="/onboarding/live" /></div>}

          <div className="mt-6 space-y-2">
            <a href={`/${slug}`} target="_blank" rel="noreferrer" className={`${secondaryBtn} gap-1.5`}><ExternalLink size={14} aria-hidden />View my site</a>
            <Link href="/dashboard" className={`${primaryBtn} flex items-center justify-center`}>Go to dashboard</Link>
          </div>
        </div>
      </div>
    </div>
  );
}
