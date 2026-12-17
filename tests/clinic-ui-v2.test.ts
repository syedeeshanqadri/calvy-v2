import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { contrastRatio, hexToRgb } from "@/lib/contrast";

const css = readFileSync("app/globals.css", "utf8");
const ratio = (fg: string, bg: string) => contrastRatio(hexToRgb(fg), hexToRgb(bg));

describe("Free clinic UI v2 tokens", () => {
  it("declares the flat background, text colours and line colour", () => {
    const block = css.slice(css.indexOf(".cs-shell {"), css.indexOf(".cs-shell::before"));
    for (const v of ["--g-bg: #F6F8FA", "--g-text: #0B1F35", "--g-muted: #5B6B80", "--g-primary: #123C8C", "--g-line: #E6EAF0"]) expect(block).toContain(v);
  });

  it.each([
    ["primary text", "#0B1F35", "#FFFFFF"], ["primary text on the page", "#0B1F35", "#F6F8FA"],
    ["secondary text", "#5B6B80", "#FFFFFF"], ["secondary text on the page", "#5B6B80", "#F6F8FA"],
    ["tertiary text", "#5F6E83", "#FFFFFF"], ["tertiary text on the page", "#5F6E83", "#F6F8FA"],
    ["header label on the table header", "#5B6B80", "#FAFBFC"],
    ["active nav item", "#123C8C", "#EEF3FC"], ["white on primary", "#FFFFFF", "#123C8C"],
    ["white on the Now seeing card", "#FFFFFF", "#0F2F63"], ["label on the Now seeing card", "#BFD6FF", "#0F2F63"],
    ["marigold action", "#3A2600", "#F2B33D"],
    ["teal chip", "#0A5C58", "#D6F2EE"], ["amber chip", "#6B4A00", "#FDEFC8"], ["grey chip", "#33465E", "#E8ECF2"],
    ["blue chip", "#123C8C", "#E3ECFA"], ["red chip", "#8A1C1C", "#FBE1E1"],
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
