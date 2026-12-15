"use client";
import { ALL_PACKS } from "@/lib/packs";
import type { PackId } from "@/lib/packs/types";
import { PACK_ICON } from "./packIcons";

/** Accessible single-choice picker for the five business packs. */
export function PackPicker({ value, onChange, legend = "What kind of business is it?", name = "pack", comingSoon }: {
  /** Packs shown greyed with a "Coming soon" label: not selectable, not focusable (launch lock). */
  comingSoon?: (id: PackId) => boolean;
  value: PackId;
  onChange: (id: PackId) => void;
  legend?: string;
  name?: string;
}) {
  return (
    <fieldset>
      <legend className="text-sm font-medium text-[#0f0f1a] mb-1.5">{legend}</legend>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {ALL_PACKS.map((p) => {
          const Icon = PACK_ICON[p.id];
          const selected = value === p.id;
          if (comingSoon?.(p.id)) {
            return (
              <div key={p.id} data-testid={`pack-soon-${p.id}`} aria-disabled="true" className="relative flex items-start gap-3 rounded-xl border-2 border-[#e8e6e0] bg-[#f6f5f1] p-3 select-none">
                <span aria-hidden="true" className="flex items-start gap-3 min-w-0 opacity-50 blur-[1.5px]">
                  <Icon size={20} className="mt-0.5 flex-shrink-0 text-[#6b6b80]" />
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-[#0f0f1a]">{p.label}</span>
                    <span className="block text-xs text-[#6b6b80]">{p.blurb}</span>
                  </span>
                </span>
                <span className="sr-only">{p.label}: coming soon, not available yet.</span>
                <span aria-hidden="true" className="absolute right-3 top-3 rounded-full bg-[#0f0f1a] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">Coming soon</span>
              </div>
            );
          }
          return (
            <label
              key={p.id}
              className={`flex items-start gap-3 rounded-xl border-2 p-3 cursor-pointer transition-colors focus-within:ring-2 focus-within:ring-accent/30 ${selected ? "border-accent bg-accent/5" : "border-[#e8e6e0] hover:border-accent/50"}`}
            >
              <input type="radio" name={name} value={p.id} checked={selected} onChange={() => onChange(p.id)} className="sr-only" />
              <Icon size={20} aria-hidden="true" className={`mt-0.5 flex-shrink-0 ${selected ? "text-accent" : "text-[#6b6b80]"}`} />
              <span className="min-w-0">
                <span className="block text-sm font-semibold text-[#0f0f1a]">{p.label}</span>
                <span className="block text-xs text-[#6b6b80]">{p.blurb}</span>
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
