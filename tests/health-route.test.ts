import { describe, it, expect, vi } from "vitest";

const state = vi.hoisted(() => ({ down: false }));
vi.mock("@/lib/logger", () => ({ logger: { error: () => {}, warn: () => {}, info: () => {} } }));
vi.mock("@/lib/prisma", () => ({
  prisma: { $queryRaw: async () => { if (state.down) throw new Error("connect ECONNREFUSED postgres://u:p@host"); return [{ ok: 1 }]; } },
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
    expect(JSON.stringify(body)).not.toMatch(/postgres|neon|secret|token|key|@/i);
  });
  it("503 when the database is unreachable, without the error text", async () => {
    state.down = true;
    const { GET } = await import("@/app/api/health/route");
    const res = await GET();
    expect(res.status).toBe(503);
    expect(JSON.stringify(await res.json())).not.toContain("ECONNREFUSED");
  });
});
