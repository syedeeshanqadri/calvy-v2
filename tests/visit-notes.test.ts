import { describe, expect, it } from "vitest";
import { NOTE_MAX, cleanNote, noteAccess } from "@/lib/visitNotes";

describe("doctor notes", () => {
  it("lets the doctor and the owner read and write", () => {
    expect(noteAccess("doctor", false)).toEqual({ read: true, write: true });
    expect(noteAccess("owner", false)).toEqual({ read: true, write: true });
  });
  it("keeps reception out by default and read-only when the owner allows it", () => {
    expect(noteAccess("reception", false)).toEqual({ read: false, write: false });
    expect(noteAccess("reception", true)).toEqual({ read: true, write: false });
  });
  it("cleans the text and limits its length", () => {
    expect(cleanNote("  hello\r\nworld \n")).toEqual({ ok: true, body: "hello\nworld" });
    expect(cleanNote("   ")).toEqual({ ok: true, body: "" });
    expect(cleanNote("x".repeat(NOTE_MAX + 1)).ok).toBe(false);
    expect(cleanNote(5).ok).toBe(false);
  });
});
