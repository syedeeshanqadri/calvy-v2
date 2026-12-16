"use client";

import type { ReactNode } from "react";
import { FullScreenSheet } from "./FullScreenSheet";

/** A full-screen yes/no question in place of the browser's small confirm box. Two big buttons; Escape or "Keep it" backs out. Render inside a `.glass-app`. */
export function ConfirmSheet({ open, title, children, confirmLabel, cancelLabel = "Keep it", danger = false, busy = false, onConfirm, onCancel }: {
  open: boolean; title: string; children: ReactNode; confirmLabel: string; cancelLabel?: string; danger?: boolean; busy?: boolean; onConfirm: () => void; onCancel: () => void;
}) {
  return (
    <FullScreenSheet open={open} title={title} onClose={onCancel}>
      <div style={{ display: "grid", gap: 16, maxWidth: 520, margin: "24px auto 0" }} data-testid="confirm-sheet">
        <div style={{ fontSize: 18, lineHeight: 1.45 }}>{children}</div>
        <button type="button" className={`g-btn ${danger ? "g-btn-dark" : "g-btn-primary"}`} style={{ minHeight: 56, fontSize: 17 }} disabled={busy} onClick={onConfirm} data-testid="confirm-yes">{confirmLabel}</button>
        <button type="button" className="g-btn" style={{ minHeight: 56, fontSize: 17 }} onClick={onCancel} data-testid="confirm-no">{cancelLabel}</button>
      </div>
    </FullScreenSheet>
  );
}
