import type { ButtonHTMLAttributes } from "react";

export type GlassButtonTone = "glass" | "primary" | "accent" | "dark";
type Props = ButtonHTMLAttributes<HTMLButtonElement> & { tone?: GlassButtonTone };

const TONE: Record<GlassButtonTone, string> = { glass: "", primary: " g-btn-primary", accent: " g-btn-accent", dark: " g-btn-dark" };

/** A pill button, at least 44 px tall. */
export function GlassButton({ tone = "glass", className = "", type = "button", ...rest }: Props) {
  return <button type={type} className={`g-btn${TONE[tone]} ${className}`.trim()} {...rest} />;
}
