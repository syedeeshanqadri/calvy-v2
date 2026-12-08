import { describe, it, expect, vi } from "vitest";

const state = vi.hoisted(() => ({ down: false, lastSuccessAt: null as Date | null }));
vi.mock("@/lib/logger", () => ({ logger: { error: () => {}, warn: () => {}, info: () => {} } }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    $queryRaw: async () => { if (state.down) throw new Error("connect ECONNREFUSED postgres://u:p@host"); return [{ ok: 1 }]; },
    cronMonitor: { findUnique: async () => (state.lastSuccessAt ? { lastSuccessAt: state.lastSuccessAt } : null) },
  },
}));

describe("GET /api/health", () => {
  it("200 with the DB up, and nothing sensitive in the body", async () => {
    state.down = false;
    const { GET } = await import("@/app/api/health/route");
    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status).toBe("ok");
    expect(body.db).toBe("up");
    expect(body.cron).toBe("stale"); // no heartbeat recorded
    expect(JSON.stringify(body)).not.toMatch(/postgres|neon|secret|token|key|@/i);
  });
  it('"cron": "ok" with a recent heartbeat, and nothing else about the cron (no times, no counts)', async () => {
    state.down = false;
    state.lastSuccessAt = new Date(Date.now() - 60_000);
    const { GET } = await import("@/app/api/health/route");
    const body = await (await GET()).json();
    expect(body.cron).toBe("ok");
    expect(Object.keys(body).sort()).toEqual(["cron", "db", "rateLimit", "status", ...(body.warnings ? ["warnings"] : [])].sort());
    state.lastSuccessAt = new Date(Date.now() - 11 * 60_000);
    expect((await (await GET()).json()).cron).toBe("stale");
    state.lastSuccessAt = null;
  });
  it("503 when the database is unreachable, without the error text", async () => {
    state.down = true;
    const { GET } = await import("@/app/api/health/route");
    const res = await GET();
    expect(res.status).toBe(503);
    expect(JSON.stringify(await res.json())).not.toContain("ECONNREFUSED");
  });
});
