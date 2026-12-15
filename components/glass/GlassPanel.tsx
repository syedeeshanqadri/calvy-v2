import type { ElementType, HTMLAttributes, ReactNode } from "react";

type Props = HTMLAttributes<HTMLElement> & { as?: ElementType; large?: boolean; dark?: boolean; children?: ReactNode };

/** A frosted card. `dark` is the solid deep-blue card for the "now seeing" block; `large` rounds it a little more. */
export function GlassPanel({ as: Tag = "div", large, dark, className = "", ...rest }: Props) {
  const base = dark ? "g-dark" : `g-panel${large ? " g-panel-lg" : ""}`;
  return <Tag className={`${base} ${className}`.trim()} {...rest} />;
}
