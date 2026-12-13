"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { removeAction, USED_MESSAGE } from "@/lib/coupons/manage";

const field = "h-9 rounded-xl border border-[#e8e6e0] bg-white px-3 text-sm w-full";
const lab = "text-xs font-semibold text-[#4b4b5e] space-y-1 block";
const btn = "h-9 px-4 rounded-xl text-sm font-semibold disabled:opacity-60";

export interface CouponRow {
  id: string; code: string; name: string; target: string; kind: string; value: number; active: boolean; archived: boolean;
  endsAt: string | null; maxRedemptions: number | null; planIds: string[]; used: number;
}

/** Edit, switch on/off, delete or archive one Calvy coupon (rules: lib/coupons/manage.ts, enforced again by the API). */
export function CouponActions({ c }: { c: CouponRow }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const locked = c.used > 0;
  const initialEnds = c.endsAt ? c.endsAt.slice(0, 16) : "";
  const [f, setF] = useState({ name: c.name, endsAt: initialEnds, max: c.maxRedemptions ? String(c.maxRedemptions) : "", plans: c.planIds.join(", "), code: c.code, kind: c.kind, value: c.kind === "PERCENT" ? String(c.value) : String(c.value / 100) });
  const set = (k: keyof typeof f, v: string) => setF((p) => ({ ...p, [k]: v }));

  async function call(method: "PATCH" | "DELETE", body?: unknown): Promise<boolean> {
    setBusy(true); setError("");
    try {
      const res = await fetch(`/api/admin/coupons/${c.id}`, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) { setError(d.error ?? "Could not save."); return false; }
      router.refresh();
      return true;
    } catch { setError("Network error."); return false; } finally { setBusy(false); }
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const body: Record<string, unknown> = {
      name: f.name, ...(f.endsAt !== initialEnds && { endsAt: f.endsAt ? new Date(f.endsAt).toISOString() : null }), maxRedemptions: f.max ? Number(f.max) : null,
      ...(c.target === "SUBSCRIPTION" && { planIds: f.plans.split(",").map((x) => x.trim()).filter(Boolean) }),
      ...(!locked && { code: f.code, kind: f.kind, value: f.kind === "PERCENT" ? Number(f.value) : Math.round(Number(f.value) * 100) }),
    };
    if (await call("PATCH", body)) setOpen(false);
  }

  const remove = removeAction(c.used, c.archived);
  async function removeClick() {
    if (remove === "restore") { await call("PATCH", { archived: false }); return; }
    const ask = remove === "delete" ? `Delete coupon ${c.code} for good? It has never been used.` : `Archive coupon ${c.code}? It is hidden from this list and refused at checkout. Past payments keep showing it.`;
    if (!window.confirm(ask)) return;
    if (remove === "delete") await call("DELETE"); else await call("PATCH", { archived: true });
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2 justify-end">
        {!c.archived && (
          <button type="button" data-testid="coupon-toggle" onClick={() => call("PATCH", { active: !c.active })} disabled={busy} aria-pressed={c.active} className={`${btn} ${c.active ? "bg-[#e7f7ec] text-[#166534]" : "bg-[#f1f0ec] text-[#4b4b5e]"}`}>{c.active ? "Active (switch off)" : "Off (switch on)"}</button>
        )}
        {!c.archived && <button type="button" data-testid="coupon-edit" onClick={() => setOpen((o) => !o)} aria-expanded={open} className={`${btn} border border-[#e8e6e0] bg-white`}>{open ? "Close" : "Edit"}</button>}
        <button type="button" data-testid={`coupon-${remove}`} onClick={removeClick} disabled={busy} className={`${btn} ${remove === "restore" ? "border border-[#e8e6e0] bg-white" : "bg-[#fdecec] text-[#b42318]"}`}>{remove === "restore" ? "Restore" : remove === "archive" ? "Archive" : "Delete"}</button>
      </div>
      {error && <p role="alert" className="text-sm text-red-600 text-right">{error}</p>}
      {open && (
        <form method="post" action="/api/form/needs-js" onSubmit={save} className="grid gap-2 sm:grid-cols-2 rounded-xl border border-[#e8e6e0] p-3 bg-[#faf9f6] w-full sm:min-w-[440px]">
          <label className={lab}>Name<input required className={field} value={f.name} onChange={(e) => set("name", e.target.value)} maxLength={80} /></label>
          <label className={lab}>Ends<input type="datetime-local" className={field} value={f.endsAt} onChange={(e) => set("endsAt", e.target.value)} /></label>
          <label className={lab}>Total uses (blank = no limit)<input type="number" min={1} className={field} value={f.max} onChange={(e) => set("max", e.target.value)} /></label>
          {c.target === "SUBSCRIPTION" && <label className={lab}>Plans (blank = all)<input className={field} value={f.plans} onChange={(e) => set("plans", e.target.value)} /></label>}
          {locked ? (
            <p className="sm:col-span-2 text-xs text-[#6b6b80]" data-testid="coupon-locked">{USED_MESSAGE} The code and the discount are locked.</p>
          ) : (
            <>
              <label className={lab}>Code<input className={field} value={f.code} onChange={(e) => set("code", e.target.value)} maxLength={24} /></label>
              <label className={lab}>Type<select className={field} value={f.kind} onChange={(e) => set("kind", e.target.value)}><option value="PERCENT">Percent off</option><option value="FLAT">Flat amount off (Rs)</option></select></label>
              <label className={lab}>{f.kind === "PERCENT" ? "Percent (1 to 100)" : "Amount (Rs)"}<input type="number" min={1} step="any" className={field} value={f.value} onChange={(e) => set("value", e.target.value)} /></label>
            </>
          )}
          <div className="sm:col-span-2"><button type="submit" data-testid="coupon-save" disabled={busy} className={`${btn} bg-[#0f0f14] text-white`}>{busy ? "Saving…" : "Save changes"}</button></div>
        </form>
      )}
    </div>
  );
}
