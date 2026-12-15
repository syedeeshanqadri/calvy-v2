import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { SHELL_HIDDEN, SHELL_TABS, hiddenInShell, inShellTabs, isFreeClinicShell, shellNav } from "@/lib/clinicShell";
import { posterLogoAllowed, shareText, whatsappShareUrl } from "@/lib/clinicShare";
import { buildPoster, pdfSafe } from "@/lib/clinicPoster";
import { PDFDocument, StandardFonts } from "pdf-lib";

describe("who gets the Free clinic shell (plan x pack x region x booking mode)", () => {
  const base = { packId: "CLINIC", currency: "INR", bookingMode: "TOKEN", plan: "free" };
  const cases: [string, Record<string, string>, boolean][] = [
    ["Free India clinic on tokens", {}, true],
    ["Premium India clinic", { plan: "professional" }, false],
    ["Contact-sales plan", { plan: "business" }, false],
    ["India clinic on slots", { bookingMode: "SLOT" }, false],
    ["India salon", { packId: "SALON_SPA" }, false],
    ["USD clinic", { currency: "USD" }, false],
    ["USD salon", { currency: "USD", packId: "SALON_SPA" }, false],
  ];
  for (const [name, over, want] of cases) it(name, () => expect(isFreeClinicShell({ ...base, ...over })).toBe(want));
});

describe("the four tabs and the hidden pages", () => {
  it("shows Queue, Appointments, Patients, Settings in that order, whatever order the nav lists them in", () => {
    const items = [{ href: "/dashboard" }, { href: "/dashboard/settings" }, { href: "/dashboard/analytics" }, { href: "/dashboard/clients" }, { href: "/dashboard/queue" }, { href: "/dashboard/appointments" }];
    expect(shellNav(items).map((i) => i.href)).toEqual(SHELL_TABS.map((t) => t.href));
    expect(inShellTabs("/dashboard/settings/notifications")).toBe(true);
    expect(inShellTabs("/dashboard/expenses")).toBe(false);
  });
  it("every hidden page redirects through the shell gate (a layout that calls enforceShell), and it exists", () => {
    for (const prefix of SHELL_HIDDEN) {
      const dir = `app${prefix}`;
      expect(existsSync(`${dir}/page.tsx`), `${dir}/page.tsx`).toBe(true);
      expect(readFileSync(`${dir}/layout.tsx`, "utf8"), `${dir}/layout.tsx`).toContain("enforceShell()");
      expect(hiddenInShell(prefix)).toBe(true);
      expect(hiddenInShell(`${prefix}/anything`)).toBe(true);
    }
    expect(hiddenInShell("/dashboard/queue")).toBe(false);
    expect(hiddenInShell("/dashboard/analyticsx")).toBe(false);
  });
});

describe("share and poster", () => {
  it("builds the WhatsApp link with the text pre-filled", () => {
    const url = whatsappShareUrl("City Care", "https://city-care.calvy.io/book");
    expect(url.startsWith("https://wa.me/?text=")).toBe(true);
    expect(decodeURIComponent(url.split("text=")[1])).toBe(shareText("City Care", "https://city-care.calvy.io/book"));
  });
  it("only fetches a logo from Calvy's own uploads", () => {
    expect(posterLogoAllowed("https://abc123.public.blob.vercel-storage.com/logo.png")).toBe(true);
    for (const bad of ["http://abc.public.blob.vercel-storage.com/x.png", "https://evil.example/logo.png", "https://public.blob.vercel-storage.com.evil.io/x.png", "http://169.254.169.254/latest", "", null, "not a url"]) {
      expect(posterLogoAllowed(bad as string | null), String(bad)).toBe(false);
    }
  });
  it("makes a one-page A4 PDF with the clinic name, even with characters the standard font lacks", async () => {
    const bytes = await buildPoster({ clinicName: "City Care Clinic – ਸਿਟੀ ❤", bookingUrl: "https://city-care.calvy.io/book" });
    expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe("%PDF-");
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(1);
    const { width, height } = doc.getPage(0).getSize();
    expect(Math.round(width)).toBe(595);
    expect(Math.round(height)).toBe(842);
  });
  it("replaces what the font cannot draw", async () => {
    const pdf = await PDFDocument.create();
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    expect(pdfSafe(font, "Dr. ਸ Rao")).toBe("Dr. ? Rao");
  });
});

describe("the poster and share routes", () => {
  it("the poster is owner only and the share link needs a login", () => {
    expect(readFileSync("app/api/clinic/poster/route.ts", "utf8")).toContain('accessSession("owner")');
    expect(readFileSync("app/api/clinic/share/route.ts", "utf8")).toContain("accessSession()");
  });
});
