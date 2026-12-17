import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { contrastRatio, hexToRgb } from "@/lib/contrast";

const css = readFileSync("app/globals.css", "utf8");
const ratio = (fg: string, bg: string) => contrastRatio(hexToRgb(fg), hexToRgb(bg));

describe("Free clinic UI v2 tokens", () => {
  it("declares the flat background, text colours and line colour", () => {
    const block = css.slice(css.indexOf(".cs-shell {"), css.indexOf(".cs-shell::before"));
    for (const v of ["--g-bg: #EEF2F7", "--g-text: #0A1A2F", "--g-muted: #4B5B70", "--g-primary: #123C8C", "--g-line: #E1E7EF"]) expect(block).toContain(v);
  });

  it.each([
    ["primary text", "#0A1A2F", "#FFFFFF"], ["primary text on the page", "#0A1A2F", "#EEF2F7"],
    ["secondary text", "#4B5B70", "#FFFFFF"], ["secondary text on the page", "#4B5B70", "#EEF2F7"],
    ["tertiary text", "#4B5B70", "#FFFFFF"], ["tertiary text on the page", "#4B5B70", "#EEF2F7"],
    ["header label on the table header", "#4B5B70", "#F8FAFC"],
    ["active nav item", "#123C8C", "#E8EFFB"], ["white on primary", "#FFFFFF", "#123C8C"],
    ["white on the Now seeing card", "#FFFFFF", "#0F2F63"], ["label on the Now seeing card", "#BFD6FF", "#0F2F63"],
    ["marigold action", "#3A2600", "#F2B33D"],
    ["teal chip", "#08524E", "#C4ECE6"], ["amber chip", "#5F4100", "#FBE3A8"], ["grey chip", "#2E4057", "#DDE3EC"],
    ["blue chip", "#0F3680", "#D4E3FA"],
    ["number on the page", "#123C8C", "#EEF2F7"], ["active nav item on side panel", "#123C8C", "#F7F9FC"], ["red chip", "#7F1717", "#F8D4D4"],
  ])("%s keeps contrast of at least 4.5:1", (_n, fg, bg) => {
    expect(ratio(fg, bg)).toBeGreaterThanOrEqual(4.5);
  });

  it("uses marigold only for the one main Queue action", () => {
    const uses = css.slice(css.indexOf("Free clinic dashboard v2")).match(/#F2B33D/gi) ?? [];
    expect(uses.length).toBe(1);
  });

  it("keeps marigold off the patient tracking tile and caps patient weights at 600", () => {
    const pt = css.slice(css.indexOf(".glass-app.pt {"));
    expect(pt).toMatch(/\.t-mine \{ background: #fff/);
    expect(pt).not.toMatch(/font-weight: ?[78]00/);
    expect((pt.match(/#F2B33D/gi) ?? []).length).toBe(0);
  });
});
