import { defineConfig } from "vitest/config";
import path from "path";

// Database tests: run against a throwaway Postgres with all migrations applied (CI `checks` job, `npm run test:db`).
// Never point DATABASE_URL at a real database for these: they create and delete rows.
export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/db/**/*.dbtest.ts"],
    fileParallelism: false,
    testTimeout: 60_000,
  },
  resolve: { alias: { "@": path.resolve(__dirname, ".") } },
});
