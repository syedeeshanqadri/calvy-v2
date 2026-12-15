// The one server-side gate for team permissions. Every dashboard page, server action and API route
// that a team member may use goes through here. The member row is read from the DB on EVERY call
// (never from the JWT), so revoking a permission or removing a member takes effect immediately.
// Members have no `businessId` in their JWT, so any route that was not converted to this helper
// refuses them by default (owner-only).
import { getServerSession, type Session } from "next-auth";
import { cache } from "react";
import { getSession } from "@/lib/requestCache";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { can, ForbiddenError, PERMISSIONS, sanitizePermissions, doctorPermissions, appointmentScope, type AppointmentScope, type Permission } from "@/lib/permissions";

export interface Access {
  userId: string;
  businessId: string;
  isOwner: boolean;
  permissions: Permission[];
  staffId: string | null;
  roleName: string;
  /** "OWNER" for the owner, else the team member's kind (DOCTOR / RECEPTION / OTHER). */
  kind?: "OWNER" | "DOCTOR" | "RECEPTION" | "OTHER";
}

export type AccessSession = Session & { user: Session["user"] & { businessId: string }; access: Access };

/** Resolve who this session is for the business. Null when the session is nobody's team login. */
async function resolveAccessUncached(session: Session | null): Promise<Access | null> {
  const u = session?.user;
  if (!u || u.kind === "customer") return null;
  if (u.businessId) {
    return { userId: u.id ?? "", businessId: u.businessId, isOwner: true, permissions: [...PERMISSIONS], staffId: null, roleName: "Owner", kind: "OWNER" };
  }
  if (!u.id) return null;
  const m = await prisma.teamMember.findUnique({ where: { userId: u.id } });
  // Suspended: the business was soft-deleted (its owner did not verify in time). No access until an admin restores it.
  if (!m || m.suspendedAt) return null;
  return { userId: u.id, businessId: m.businessId, isOwner: false, permissions: m.kind === "DOCTOR" ? doctorPermissions(sanitizePermissions(m.permissions)) : sanitizePermissions(m.permissions), staffId: m.staffId, roleName: m.roleName, kind: m.kind };
}

/** Is this login a staff member of a business that is soft-deleted right now? (They get /business-deleted, not the wizard.) */
export async function hasSuspendedMembership(userId: string | undefined): Promise<boolean> {
  if (!userId) return false;
  const m = await prisma.teamMember.findUnique({ where: { userId }, select: { suspendedAt: true } });
  return !!m?.suspendedAt;
}

/** Memoised per request by session object: the layout and the page share one team-member lookup. */
export const resolveAccess = cache(resolveAccessUncached);

type Need = Permission | readonly Permission[] | "owner";

function allowed(a: Access, need: Need | undefined): boolean {
  if (need === undefined) return true;
  if (need === "owner") return a.isOwner;
  return a.isOwner || can(a.permissions, need);
}

/**
 * For API routes. Returns a session-shaped object (so existing handler code keeps working) with the
 * business id filled in and `access` attached. Returns null when not signed in (the route's 401) and
 * throws ForbiddenError (safeRoute -> 403) when signed in without the permission.
 */
export async function accessSession(need?: Need): Promise<AccessSession | null> {
  const session = await getServerSession(authOptions);
  const access = await resolveAccess(session);
  if (!session || !access) return null;
  if (!allowed(access, need)) throw new ForbiddenError();
  return { ...session, user: { ...session.user, businessId: access.businessId }, access };
}

/** For pages and server actions: sends the visitor to sign in, or back to the dashboard when not allowed. */
export async function pageAccess(need?: Need): Promise<AccessSession> {
  const session = await getSession();
  const access = await resolveAccess(session);
  if (!session || !access) {
    if (!session?.user?.businessId && (await hasSuspendedMembership(session?.user?.id))) redirect("/business-deleted");
    redirect("/login");
  }
  if (!allowed(access, need)) redirect("/dashboard/no-access"); // a clear "no access" screen, not a silent bounce to the home screen
  return { ...session, user: { ...session.user, businessId: access.businessId }, access };
}

/** Appointment visibility for this person. Own-only members see only their linked staff record's appointments. */
export function scopeOf(access: Access): AppointmentScope {
  if (access.isOwner) return { kind: "all" };
  // A doctor login is always own-only, whatever permissions were ticked.
  if (access.kind === "DOCTOR") return { kind: "own", staffId: access.staffId };
  return appointmentScope(access.permissions, access.staffId);
}

/** Prisma `where` additions for appointment reads; a "none" scope (or own-only without a linked staff) matches nothing. */
export function appointmentWhere(access: Access): { staffId?: string } {
  const s = scopeOf(access);
  if (s.kind === "all") return {};
  if (s.kind === "own" && s.staffId) return { staffId: s.staffId };
  return { staffId: "__none__" };
}

/** Prisma `where` additions for client reads: a doctor sees only patients they have had an appointment with. */
export function clientWhere(access: Access): Record<string, unknown> {
  if (access.isOwner || access.kind !== "DOCTOR") return {};
  if (!access.staffId) return { id: "__none__" };
  return { appointments: { some: { staffId: access.staffId } } };
}
