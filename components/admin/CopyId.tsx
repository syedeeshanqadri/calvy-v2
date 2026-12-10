"use client";
import { useState } from "react";

/** A gateway id you can copy with one click (and, where the gateway's dashboard address is known, open). */
export function CopyId({ value, href }: { value: string; href?: string | null }) {
  const [done, setDone] = useState(false);
  return (
    <span className="inline-flex items-center gap-1.5 max-w-full">
      <code className="text-[11px] truncate max-w-[190px]" title={value}>{value}</code>
      <button type="button" aria-label={`Copy ${value}`} className="text-[11px] rounded border border-[#e8e6e0] px-1.5 py-0.5 hover:bg-[#f8f7f4]"
        onClick={async () => { try { await navigator.clipboard.writeText(value); setDone(true); setTimeout(() => setDone(false), 1500); } catch { /* clipboard blocked: the id is selectable text */ } }}>
        {done ? "Copied" : "Copy"}
      </button>
      {href && <a href={href} target="_blank" rel="noopener noreferrer" className="text-[11px] underline" aria-label={`Open ${value} in the gateway dashboard`}>Open</a>}
    </span>
  );
}
