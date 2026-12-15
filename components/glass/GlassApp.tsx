import type { ReactNode } from "react";

/** The page wrapper of every clinic screen: scopes the glass tokens and paints the blurred background shapes. */
export function GlassApp({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div className={`glass-app ${className}`.trim()}>
      <span className="g-blob" aria-hidden="true" />
      {children}
    </div>
  );
}
