// Who may see and run which queue. Pure rules, no database: the API routes and queries call these so a
// doctor only ever reaches their own sessions and the owner's "who controls the queue" setting is honoured.
export type LoginKind = "OWNER" | "DOCTOR" | "RECEPTION" | "OTHER";
export type QueueControlMode = "RECEPTION" | "DOCTORS" | "BOTH";
export type QueueRole = "owner" | "doctor" | "reception";
export type QueueScope = { kind: "all" } | { kind: "staff"; staffId: string } | { kind: "none" };

export interface ScopeAccess { isOwner: boolean; kind?: LoginKind | null; staffId: string | null }

/** Owner, doctor (kind DOCTOR) or reception (every other login, the original behaviour). */
export function roleOf(a: ScopeAccess): QueueRole {
  if (a.isOwner) return "owner";
  return a.kind === "DOCTOR" ? "doctor" : "reception";
}

/** A doctor sees only sessions of their own doctor record; a doctor login with no record sees nothing. */
export function queueScopeOf(a: ScopeAccess): QueueScope {
  if (roleOf(a) !== "doctor") return { kind: "all" };
  return a.staffId ? { kind: "staff", staffId: a.staffId } : { kind: "none" };
}

/** May this role press Next / Not present / Not coming under the owner's setting? The owner always may. */
export function canControl(role: QueueRole, mode: QueueControlMode): boolean {
  if (role === "owner" || mode === "BOTH") return true;
  return mode === "RECEPTION" ? role === "reception" : role === "doctor";
}

export const CONTROL_DENIED = "The queue is controlled by " + "someone else in your clinic's settings. Ask the owner to change who runs the queue.";

/** Prisma `where` addition for token sessions. */
export function sessionWhere(scope: QueueScope): { staffId?: string } {
  if (scope.kind === "all") return {};
  return { staffId: scope.kind === "staff" ? scope.staffId : "__none__" };
}
