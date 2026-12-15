import { describe, it, expect } from "vitest";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ClinicIllustration, Counter, GlassApp, GlassButton, GlassPanel } from "@/components/glass";
import { FullScreenSheet } from "@/components/glass/FullScreenSheet";

describe("glass components", () => {
  it("GlassApp scopes the tokens and paints the background shape", () => {
    const html = renderToStaticMarkup(h(GlassApp, null, "hi"));
    expect(html).toContain('class="glass-app"');
    expect(html).toContain("g-blob");
  });
  it("GlassPanel renders the frosted and the dark variants and any element", () => {
    expect(renderToStaticMarkup(h(GlassPanel, null, "x"))).toContain("g-panel");
    expect(renderToStaticMarkup(h(GlassPanel, { large: true }, "x"))).toContain("g-panel-lg");
    expect(renderToStaticMarkup(h(GlassPanel, { dark: true }, "x"))).toContain("g-dark");
    expect(renderToStaticMarkup(h(GlassPanel, { as: "section" }, "x"))).toMatch(/^<section/);
  });
  it("GlassButton is a real button, never submits by accident, and has a tone class", () => {
    const html = renderToStaticMarkup(h(GlassButton, { tone: "accent", disabled: true }, "Go"));
    expect(html).toContain('type="button"');
    expect(html).toContain("g-btn-accent");
    expect(html).toContain("disabled");
  });
  it("Counter is read out as one phrase", () => {
    const html = renderToStaticMarkup(h(Counter, { label: "Waiting", value: 7 }));
    expect(html).toContain('aria-label="Waiting: 7"');
  });
  it("illustrations are decorative line art: no emoji, hidden from screen readers", () => {
    for (const name of ["clinic", "doctor", "queue", "empty"] as const) {
      const html = renderToStaticMarkup(h(ClinicIllustration, { name }));
      expect(html).toContain('aria-hidden="true"');
      expect(html).toContain("<path");
      expect(html).not.toMatch(/\p{Extended_Pictographic}/u);
    }
  });
  it("a closed sheet renders nothing; an open one is a labelled modal dialog", () => {
    expect(renderToStaticMarkup(h(FullScreenSheet, { open: false, title: "T", onClose: () => {}, children: "x" }))).toBe("");
    const html = renderToStaticMarkup(h(FullScreenSheet, { open: true, title: "Clinic", onClose: () => {}, children: "body" }));
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('aria-label="Clinic"');
  });
  it("buttons and counters keep a 44px touch target in the stylesheet", async () => {
    const css = (await import("node:fs")).readFileSync("app/globals.css", "utf8");
    expect(css).toMatch(/\.glass-app \.g-btn \{[^}]*min-height: 44px/);
  });
});
