"use client";

import { useState } from "react";
import { Share2 } from "lucide-react";
import { FullScreenSheet, GlassApp, GlassButton, GlassPanel } from "@/components/glass";
import { shareText, whatsappShareUrl } from "@/lib/clinicShare";

/** "Share" in the header of a Free clinic: copy the booking link, send it on WhatsApp, or download the QR poster (owner). */
export function ShareButton({ variant = "header", collapsed = false }: { variant?: "header" | "side" | "inline"; collapsed?: boolean } = {}) {
  const [open, setOpen] = useState(false);
  const [info, setInfo] = useState<{ name: string; bookingUrl: string; canPrint: boolean } | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "error">("idle");
  const [copied, setCopied] = useState(false);

  async function show() {
    setOpen(true);
    if (info) return;
    setState("loading");
    try {
      const res = await fetch("/api/clinic/share");
      if (!res.ok) throw new Error();
      setInfo(await res.json());
      setState("idle");
    } catch { setState("error"); }
  }
  async function copy() {
    if (!info) return;
    try { await navigator.clipboard.writeText(info.bookingUrl); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* the link is shown on screen to copy by hand */ }
  }

  return (
    <>
      {variant === "side" ? (
        <button type="button" onClick={() => void show()} data-testid="share-button" title="Share booking link" className="cs-sharebtn">
          <Share2 size={16} aria-hidden="true" />{collapsed ? <span className="sr-only">Share</span> : <span>Share booking link</span>}
        </button>
      ) : variant === "inline" ? (
        <button type="button" onClick={() => void show()} className="btn" data-testid="share-inline"><Share2 size={16} aria-hidden="true" />Share booking link</button>
      ) : (
        <button type="button" onClick={() => void show()} data-testid="share-button" className="inline-flex items-center gap-1.5 min-h-9 px-3 rounded-xl border border-[#e8e6e0] text-sm font-semibold text-[#0f0f1a] hover:bg-[#f8f7f4]">
          <Share2 size={16} aria-hidden="true" /><span className="hidden min-[420px]:inline">Share</span><span className="min-[420px]:hidden sr-only">Share</span>
        </button>
      )}
      <GlassApp className="g-bare">
        <FullScreenSheet open={open} title="Share your booking page" onClose={() => setOpen(false)}>
          {state === "loading" && <p className="g-muted">Loading…</p>}
          {state === "error" && <p role="alert">Could not load the link. Try again.</p>}
          {info && (
            <div style={{ display: "grid", gap: 14, maxWidth: 460 }}>
              <GlassPanel style={{ padding: 14 }}>
                <p className="g-muted" style={{ margin: 0, fontSize: 13 }}>Your booking page</p>
                <p style={{ margin: "4px 0 0", wordBreak: "break-all", fontWeight: 600 }} data-testid="share-url">{info.bookingUrl}</p>
              </GlassPanel>
              <GlassButton tone="primary" onClick={() => void copy()} data-testid="share-copy">{copied ? "Copied" : "Copy link"}</GlassButton>
              <a className="g-btn g-btn-accent" href={whatsappShareUrl(info.name, info.bookingUrl)} target="_blank" rel="noopener noreferrer" data-testid="share-whatsapp">Share on WhatsApp</a>
              {info.canPrint && <a className="g-btn" href="/api/clinic/poster" download data-testid="share-poster">Download QR poster (PDF)</a>}
              <p className="g-muted" style={{ margin: 0, fontSize: 13 }}>{shareText(info.name, info.bookingUrl)}</p>
            </div>
          )}
        </FullScreenSheet>
      </GlassApp>
    </>
  );
}
