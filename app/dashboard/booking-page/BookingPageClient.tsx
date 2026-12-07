"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { DashboardLayout } from "@/components/dashboard/DashboardLayout";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Link2, Copy, ExternalLink, Check, Smartphone, Globe, MessageSquare, Lock } from "lucide-react";
import { UNPUBLISHED_LINE, type PublicSiteState } from "@/lib/publicSite";
import { formatCurrencyAmount } from "@/lib/currency";
import { ThemeColorPicker } from "@/components/theme/ThemeColorPicker";
import { readableForeground } from "@/lib/theme";


interface ServicePreview { name: string; duration: number; price: number; }

interface Props {
  bookingUrl: string;
  initialBusinessName: string;
  initialColor: string;
  packId?: string;
  initialDescription: string;
  currency: string;
  services: ServicePreview[];
  /** The public site's state (lib/publicSite.ts): every share action is off until it is "live". */
  siteState?: PublicSiteState;
}

export function BookingPageClient({ bookingUrl, initialBusinessName, initialColor, packId, initialDescription, currency, services, siteState = "live" }: Props) {
  const live = siteState === "live";
  const router = useRouter();
  const [copied, setCopied] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");

  const [businessName, setBusinessName] = useState(initialBusinessName);
  const [description, setDescription] = useState(initialDescription);
  const [accentColor, setAccentColor] = useState(initialColor);

  const initials = businessName.split(" ").map((w) => w[0]).join("").slice(0, 2).toUpperCase();

  const copyLink = () => {
    if (!live) return;
    navigator.clipboard.writeText(bookingUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const shareWhatsApp = () => {
    if (!live) return;
    window.open(`https://wa.me/?text=${encodeURIComponent(`Book an appointment: ${bookingUrl}`)}`, "_blank");
  };

  const saveChanges = async () => {
    setSaving(true);
    setError("");
    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: businessName, primaryColor: accentColor, description }),
      });
      if (!res.ok) throw new Error("Failed to save");
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
      router.refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <DashboardLayout title="Booking Page" subtitle="Your public booking link">
      <div className="grid grid-cols-1 xl:grid-cols-5 gap-6">
        {/* Settings panel */}
        <div className="xl:col-span-2 space-y-5 min-w-0">
          <Card>
            <CardHeader><CardTitle>Your booking link</CardTitle></CardHeader>
            <CardContent>
              <div className="bg-[#f8f7f4] rounded-xl px-4 py-3 mb-3" data-testid="share-link" data-site-state={siteState} aria-disabled={!live}>
                <div className="flex items-center gap-2">
                  <Link2 size={14} className="text-[#6b6b80] flex-shrink-0" />
                  <span className={`text-sm flex-1 truncate font-mono ${live ? "text-brand-800" : "text-[#9a9aab]"}`}>{bookingUrl}</span>
                </div>
                {!live && (
                  <p className="mt-1.5 flex items-center gap-1 text-xs font-semibold text-[#6b6b80]" data-testid="share-link-pending">
                    <Lock size={12} aria-hidden />
                    {siteState === "unverified" ? "Goes live after verification. Enter the 6-digit code in the banner above." : siteState === "unpublished" ? `${UNPUBLISHED_LINE}.` : "Not public while the account is suspended."}
                  </p>
                )}
              </div>
              <div className="flex gap-2">
                <Button onClick={copyLink} disabled={!live} variant="outline" size="sm" className="flex-1 justify-center gap-2">
                  {copied ? <><Check size={14} /> Copied!</> : <><Copy size={14} /> Copy link</>}
                </Button>
                <Button size="sm" disabled={!live} className="gap-2 flex-1 justify-center" onClick={() => { if (live) window.open(bookingUrl, "_blank"); }}>
                  <ExternalLink size={14} /> Open page
                </Button>
              </div>
              <div className="mt-4 pt-4 border-t border-[#f0ede8]">
                <p className="text-xs font-semibold text-[#6b6b80] mb-3 uppercase tracking-wider">Share via</p>
                <div className="grid grid-cols-3 gap-2">
                  <button onClick={shareWhatsApp} disabled={!live} className="disabled:opacity-50 disabled:cursor-not-allowed flex flex-col items-center gap-1.5 p-3 rounded-xl bg-[#f8f7f4] hover:bg-[#f0ede8] transition-colors">
                    <MessageSquare size={16} className="text-[#6b6b80]" />
                    <span className="text-[11px] text-[#6b6b80]">WhatsApp</span>
                  </button>
                  <button onClick={() => { if (live) navigator.clipboard.writeText(`<a href="${bookingUrl}">Book Now</a>`); }} disabled={!live} className="disabled:opacity-50 disabled:cursor-not-allowed flex flex-col items-center gap-1.5 p-3 rounded-xl bg-[#f8f7f4] hover:bg-[#f0ede8] transition-colors">
                    <Globe size={16} className="text-[#6b6b80]" />
                    <span className="text-[11px] text-[#6b6b80]">Copy embed</span>
                  </button>
                  <button onClick={copyLink} disabled={!live} className="disabled:opacity-50 disabled:cursor-not-allowed flex flex-col items-center gap-1.5 p-3 rounded-xl bg-[#f8f7f4] hover:bg-[#f0ede8] transition-colors">
                    <Smartphone size={16} className="text-[#6b6b80]" />
                    <span className="text-[11px] text-[#6b6b80]">Copy URL</span>
                  </button>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Appearance</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              <Input label="Business name" value={businessName} onChange={(e) => setBusinessName(e.target.value)} />
              <div>
                <label className="text-sm font-medium text-brand-800 block mb-1.5">Description</label>
                <textarea
                  className="w-full rounded-xl border border-[#e8e6e0] px-4 py-3 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-accent/20 focus:border-accent transition-all"
                  rows={2}
                  placeholder="Brief description shown on your booking page..."
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </div>
              <ThemeColorPicker id="booking-theme-color" value={accentColor} packId={packId} onChange={setAccentColor} />
              {error && <p className="text-sm text-red-500">{error}</p>}
              <Button onClick={saveChanges} disabled={saving} className="w-full justify-center gap-2">
                {saved ? <><Check size={14} /> Saved!</> : saving ? "Saving…" : "Save & publish"}
              </Button>
            </CardContent>
          </Card>
        </div>

        {/* Live preview */}
        <div className="xl:col-span-3">
          <Card className="overflow-hidden">
            <CardHeader>
              <CardTitle>Live preview</CardTitle>
              <span className="text-xs text-green-600 font-semibold bg-green-50 px-2.5 py-1 rounded-full">● Live</span>
            </CardHeader>
            <CardContent className="p-0">
              <div className="bg-[#f8f7f4] p-4 min-h-[500px]">
                <div className="bg-white rounded-2xl overflow-hidden shadow-sm border border-[#e8e6e0] max-w-sm mx-auto">
                  {/* Header */}
                  <div className="p-6 text-center" style={{ background: accentColor, color: readableForeground(accentColor) }}>
                    <div className="w-14 h-14 rounded-2xl bg-current/10 flex items-center justify-center font-syne font-bold text-xl mx-auto mb-3" style={{ background: readableForeground(accentColor) + "26" }}>
                      {initials}
                    </div>
                    <h2 className="font-syne font-bold text-lg leading-tight">{businessName}</h2>
                    {description && <p className="opacity-75 text-sm mt-1 line-clamp-2">{description}</p>}
                  </div>
                  {/* Services preview */}
                  <div className="p-4">
                    <p className="text-xs font-semibold text-[#6b6b80] uppercase tracking-wider mb-3">Select a service</p>
                    {services.length === 0 ? (
                      <p className="text-xs text-[#6b6b80] text-center py-4">No active services yet.</p>
                    ) : services.map((svc, i) => (
                      <div
                        key={svc.name}
                        className={`flex items-center justify-between p-3 rounded-xl mb-2 border transition-all cursor-pointer ${i === 0 ? "border-2 bg-[#fafaf8]" : "border-[#f0ede8]"}`}
                        style={i === 0 ? { borderColor: accentColor } : {}}
                      >
                        <div>
                          <div className="text-sm font-medium">{svc.name}</div>
                          <div className="text-xs text-[#6b6b80]">{svc.duration}min</div>
                        </div>
                        <span className="text-sm font-bold" style={{ color: accentColor }}>{formatCurrencyAmount(svc.price, currency)}</span>
                      </div>
                    ))}
                    <button
                      className="w-full mt-2 py-3 rounded-xl text-white text-sm font-semibold hover:opacity-90 transition-opacity"
                      style={{ background: accentColor }}
                    >
                      Continue →
                    </button>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </DashboardLayout>
  );
}
