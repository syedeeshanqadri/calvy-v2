// WCAG 2.x contrast maths (pure) and the "liquid glass" token pairs that are checked against it (tests/glass-contrast.test.ts).
export type RGB = [number, number, number];

export function hexToRgb(hex: string): RGB {
  const h = hex.replace("#", "");
  const n = h.length === 3 ? h.split("").map((c) => c + c).join("") : h;
  return [parseInt(n.slice(0, 2), 16), parseInt(n.slice(2, 4), 16), parseInt(n.slice(4, 6), 16)];
}

/** Colour `top` at `alpha` laid over the opaque `under`. */
export function over(top: RGB, alpha: number, under: RGB): RGB {
  return [0, 1, 2].map((i) => Math.round(top[i] * alpha + under[i] * (1 - alpha))) as RGB;
}

export function luminance([r, g, b]: RGB): number {
  const f = (v: number) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

export function contrastRatio(a: RGB, b: RGB): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** The glass design tokens. The same values are written in app/globals.css under `.glass-app`; a test keeps the two in step. */
export const GLASS = {
  bg: "#E9F2F5", teal: "#9FDCD6", blue: "#B9CFF5", marigold: "#FCE3A6",
  text: "#0B2545", muted: "#4A5D75", primary: "#123C8C", dark: "#0F2F63",
  accent: "#F2B33D", accentText: "#3A2600", tealDeep: "#0E8A85", white: "#FFFFFF",
  glassAlpha: 0.58,
} as const;

/** Every text / background pair the screens use. `min` is 4.5 for body text, 3 for large text and icons. */
export function glassPairs(): { name: string; fg: string; bg: string; min: number; fgRgb: RGB; bgRgb: RGB }[] {
  const bg = hexToRgb(GLASS.bg);
  const panel = over(hexToRgb(GLASS.white), GLASS.glassAlpha, bg);
  // The worst case under a panel is the strongest blob colour behind it (blobs are blurred and sit under the glass).
  const panelOnTeal = over(hexToRgb(GLASS.white), GLASS.glassAlpha, hexToRgb(GLASS.teal));
  const panelOnBlue = over(hexToRgb(GLASS.white), GLASS.glassAlpha, hexToRgb(GLASS.blue));
  const panelOnGold = over(hexToRgb(GLASS.white), GLASS.glassAlpha, hexToRgb(GLASS.marigold));
  const hex = (c: RGB) => "#" + c.map((v) => v.toString(16).padStart(2, "0")).join("");
  const rows: [string, string, string, number][] = [
    ["text on page", GLASS.text, GLASS.bg, 4.5],
    ["muted on page", GLASS.muted, GLASS.bg, 4.5],
    ["text on panel", GLASS.text, hex(panel), 4.5],
    ["muted on panel", GLASS.muted, hex(panel), 4.5],
    ["text on panel over teal", GLASS.text, hex(panelOnTeal), 4.5],
    ["muted on panel over teal", GLASS.muted, hex(panelOnTeal), 4.5],
    ["muted on panel over blue", GLASS.muted, hex(panelOnBlue), 4.5],
    ["muted on panel over marigold", GLASS.muted, hex(panelOnGold), 4.5],
    ["primary on panel", GLASS.primary, hex(panel), 4.5],
    ["white on primary button", GLASS.white, GLASS.primary, 4.5],
    ["white on dark card", GLASS.white, GLASS.dark, 4.5],
    ["accent text on accent button", GLASS.accentText, GLASS.accent, 4.5],
    ["deep teal on panel (icons, large text)", GLASS.tealDeep, hex(panel), 3],
    ["white on deep teal (large text)", GLASS.white, GLASS.tealDeep, 3],
  ];
  return rows.map(([name, fg, bgc, min]) => ({ name, fg, bg: bgc, min, fgRgb: hexToRgb(fg), bgRgb: hexToRgb(bgc) }));
}
