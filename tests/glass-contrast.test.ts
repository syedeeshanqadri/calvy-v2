import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { GLASS, contrastRatio, glassPairs, hexToRgb } from "@/lib/contrast";

describe("liquid glass tokens", () => {
  it("the WCAG formula gives the known reference ratios", () => {
    expect(contrastRatio(hexToRgb("#000000"), hexToRgb("#ffffff"))).toBeCloseTo(21, 1);
    expect(contrastRatio(hexToRgb("#777777"), hexToRgb("#ffffff"))).toBeCloseTo(4.48, 1);
  });
  for (const p of glassPairs()) {
    it(`${p.name}: ${p.fg} on ${p.bg} is at least ${p.min}:1`, () => {
      expect(contrastRatio(p.fgRgb, p.bgRgb)).toBeGreaterThanOrEqual(p.min);
    });
  }
  it("app/globals.css carries the same token values", () => {
    const css = readFileSync("app/globals.css", "utf8").toLowerCase();
    const block = css.slice(css.indexOf(".glass-app"));
    for (const k of ["bg", "teal", "blue", "marigold", "text", "muted", "primary", "dark", "accent", "accentText", "tealDeep"] as const) {
      expect(block, k).toContain(GLASS[k].toLowerCase());
    }
    expect(block).toContain("rgba(255,255,255,.58)");
    expect(block).toContain("blur(26px) saturate(170%)");
    expect(block).toContain("@supports not (");
    expect(block).toContain("prefers-reduced-transparency");
  });
});
