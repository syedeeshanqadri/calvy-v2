"use client";

import { useEffect, useRef, type ReactNode } from "react";

/**
 * A full-screen sheet (settings cards, pickers on a phone). Closes with Escape or the Close button, keeps the page behind it from
 * scrolling, moves focus into the sheet and gives it back on close. Render it inside a `.glass-app` wrapper.
 */
export function FullScreenSheet({ open, title, onClose, children }: { open: boolean; title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const back = document.activeElement as HTMLElement | null;
    const scroll = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    ref.current?.querySelector<HTMLElement>("button, [href], input, select, textarea")?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = scroll;
      back?.focus?.();
    };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="g-sheet-wrap" ref={ref} role="dialog" aria-modal="true" aria-label={title}>
      <div className="g-sheet">
        <div className="g-sheet-head">
          <h2 className="g-display" style={{ fontSize: 20, fontWeight: 700, flex: 1, margin: 0 }}>{title}</h2>
          <button type="button" className="g-btn" onClick={onClose}>Close</button>
        </div>
        <div className="g-sheet-body">{children}</div>
      </div>
    </div>
  );
}
