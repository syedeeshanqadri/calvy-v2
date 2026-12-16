// Doctor notes (pure). A note belongs to one visit. The doctor who saw it and the owner read and write it; reception reads it only when the
// owner turned "Doctor notes visible to reception" on, and never writes.
import type { QueueRole } from "@/lib/queueScope";

export const NOTE_MAX = 4000;

export interface NoteAccess { read: boolean; write: boolean }

export function noteAccess(role: QueueRole, notesForReception: boolean): NoteAccess {
  if (role === "owner" || role === "doctor") return { read: true, write: true };
  return { read: notesForReception, write: false };
}

/** Normalise what was typed: line breaks unified, trailing space cut. Empty means "remove the note". */
export function cleanNote(raw: unknown): { ok: true; body: string } | { ok: false; error: string } {
  if (typeof raw !== "string") return { ok: false, error: "Write the note as text." };
  const body = raw.replace(/\r\n?/g, "\n").trim();
  if (body.length > NOTE_MAX) return { ok: false, error: `Notes can be at most ${NOTE_MAX} characters.` };
  return { ok: true, body };
}
