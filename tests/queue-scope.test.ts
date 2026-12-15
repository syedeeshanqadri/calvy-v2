import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { canControl, queueScopeOf, roleOf, sessionWhere, type QueueControlMode, type QueueRole } from "@/lib/queueScope";
import { doctorPermissions, PRESETS } from "@/lib/permissions";
import { appointmentWhere, clientWhere, scopeOf, type Access } from "@/lib/access";

vi.mock("@/lib/prisma", () => ({ prisma: { tokenSession: { findMany: vi.fn().mockResolvedValue([]) } } }));

const base: Access = { userId: "u", businessId: "b", isOwner: false, permissions: ["queue.control", "appointments.view_all"], staffId: null, roleName: "x" };
const doctor: Access = { ...base, kind: "DOCTOR", staffId: "st1" };
const reception: Access = { ...base, kind: "RECEPTION" };
const owner: Access = { ...base, isOwner: true, kind: "OWNER" };

describe("queue roles and scope", () => {
  it("maps logins to roles", () => {
    expect(roleOf(owner)).toBe("owner");
    expect(roleOf(doctor)).toBe("doctor");
    expect(roleOf(reception)).toBe("reception");
    expect(roleOf({ ...base, kind: "OTHER" })).toBe("reception");
    expect(roleOf({ ...base, kind: undefined })).toBe("reception");
  });
  it("scopes a doctor to their own record, none without one, all for the rest", () => {
    expect(queueScopeOf(doctor)).toEqual({ kind: "staff", staffId: "st1" });
    expect(queueScopeOf({ ...doctor, staffId: null })).toEqual({ kind: "none" });
    expect(queueScopeOf(reception)).toEqual({ kind: "all" });
    expect(queueScopeOf(owner)).toEqual({ kind: "all" });
    expect(sessionWhere({ kind: "all" })).toEqual({});
    expect(sessionWhere({ kind: "staff", staffId: "st1" })).toEqual({ staffId: "st1" });
    expect(sessionWhere({ kind: "none" })).toEqual({ staffId: "__none__" });
  });
  it("control matrix: owner x doctor x reception over every mode", () => {
    const want: Record<QueueControlMode, Record<QueueRole, boolean>> = {
      BOTH: { owner: true, doctor: true, reception: true },
      RECEPTION: { owner: true, doctor: false, reception: true },
      DOCTORS: { owner: true, doctor: true, reception: false },
    };
    for (const mode of Object.keys(want) as QueueControlMode[]) {
      for (const role of Object.keys(want[mode]) as QueueRole[]) expect(canControl(role, mode), `${mode}/${role}`).toBe(want[mode][role]);
    }
  });
});

describe("doctor access is always own-only", () => {
  it("ignores a ticked view_all", () => {
    expect(scopeOf(doctor)).toEqual({ kind: "own", staffId: "st1" });
    expect(appointmentWhere(doctor)).toEqual({ staffId: "st1" });
    expect(appointmentWhere({ ...doctor, staffId: null })).toEqual({ staffId: "__none__" });
    expect(appointmentWhere(reception)).toEqual({});
  });
  it("strips clinic-wide permissions from a doctor", () => {
    const p = doctorPermissions(["appointments.view_all", "customers.edit", "customers.export", "reports.view", "queue.control"]);
    expect(p).toContain("queue.control");
    expect(p).toContain("appointments.view_own");
    for (const x of ["appointments.view_all", "customers.edit", "customers.export", "reports.view"]) expect(p).not.toContain(x);
  });
  it("limits clients to the doctor's own patients", () => {
    expect(clientWhere(doctor)).toEqual({ appointments: { some: { staffId: "st1" } } });
    expect(clientWhere({ ...doctor, staffId: null })).toEqual({ id: "__none__" });
    expect(clientWhere(reception)).toEqual({});
    expect(clientWhere(owner)).toEqual({});
  });
  it("has Doctor and Reception presets", () => {
    expect(PRESETS.doctor.permissions).not.toContain("appointments.view_all");
    expect(PRESETS.reception.permissions).toContain("appointments.view_all");
  });
});

describe("queue data access honours the scope", () => {
  it("loadQueueScreen filters sessions by the doctor's staff id", async () => {
    const { prisma } = await import("@/lib/prisma");
    const { loadQueueScreen } = await import("@/lib/queueDb");
    const biz = { id: "b", name: "n", timezone: "Asia/Kolkata", packId: "CLINIC", termsOverride: null, currency: "INR", bookingMode: "TOKEN" } as never;
    await loadQueueScreen(biz, "2026-12-15", undefined, { kind: "staff", staffId: "st1" });
    const arg = (prisma.tokenSession.findMany as unknown as { mock: { calls: { where: Record<string, unknown> }[][] } }).mock.calls[0][0];
    expect(arg.where).toMatchObject({ businessId: "b", staffId: "st1" });
    await loadQueueScreen(biz, "2026-12-15", undefined, { kind: "none" });
    const arg2 = (prisma.tokenSession.findMany as unknown as { mock: { calls: { where: Record<string, unknown> }[][] } }).mock.calls[1][0];
    expect(arg2.where).toMatchObject({ staffId: "__none__" });
  });
  it("every queue route passes the scope, and the action route checks who controls the queue", () => {
    const route = (p: string) => readFileSync(p, "utf8");
    expect(route("app/api/queue/route.ts")).toContain("ctx.scope");
    expect(route("app/api/queue/walk-in/route.ts")).toContain("ctx.scope");
    const action = route("app/api/queue/action/route.ts");
    expect(action).toContain("ctx.scope");
    expect(action).toContain("canControl(ctx.role, ctx.control)");
  });
});
