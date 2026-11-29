// Shared rate limiter.
//
// With UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN set, counters live in
// Redis (fixed window, atomic INCR + PEXPIRE) so limits hold across serverless
// instances. Without them, or if Redis errors / times out, an in-memory limiter
// is used (per instance, best effort). See docs/rate-limiting.md.

import { createHash } from "node:crypto";
import { Redis } from "@upstash/redis";

export type RateLimitResult = { ok: boolean; retryAfter: number };

/** Minimal Redis surface we need (lets tests inject a fake). */
export interface RedisLike {
  eval(script: string, keys: string[], args: string[]): Promise<unknown>;
}

export interface RateLimiterOptions {
  /** Redis client, or a function that lazily returns one (or undefined for none). */
  redis?: RedisLike | (() => RedisLike | undefined);
  now?: () => number;
  /** Redis call timeout in ms (default 1000). */
  redisTimeoutMs?: number;
  /** True = when no Redis is configured, refuse (429) instead of using the per-instance memory limiter. */
  failClosed?: () => boolean;
}

type Bucket = { count: number; resetAt: number };

const MAX_BUCKETS = 50_000;
const SWEEP_INTERVAL_MS = 60_000;
const MAX_KEY_LENGTH = 200;
const BREAKER_THRESHOLD = 3;
const BREAKER_PAUSE_MS = 30_000;

// Redis EVAL (server-side Lua, not JS eval). The script is a constant; user
// input only reaches it as KEYS/ARGV values, never as script text.
// INCR and PEXPIRE in one atomic script; expiry is set only on the first hit.
const INCR_SCRIPT =
  "local c = redis.call('INCR', KEYS[1]) " +
  "if c == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end " +
  "return c";

// Read a counter without changing it (used by peek). Redis EVAL is server-side Lua, not JS eval;
// the script is a constant and the key only ever reaches it as KEYS[1].
const PEEK_SCRIPT = "return redis.call('GET', KEYS[1]) or 0";

/** A rate limiter: call it to count a hit; `peek` checks the same bucket without counting. */
export type RateLimiter = ((rawKey: string, limit: number, windowMs: number) => Promise<RateLimitResult>) & {
  peek: (rawKey: string, limit: number, windowMs: number) => Promise<RateLimitResult>;
};

/**
 * Keys longer than 200 chars (e.g. an attacker-supplied email) have their
 * variable part (everything after a short "prefix:") replaced by its SHA-256
 * hex, so they cannot become huge Redis keys. Memory and Redis use the same
 * normalised key.
 */
export function normalizeKey(key: string): string {
  if (key.length <= MAX_KEY_LENGTH) return key;
  const idx = key.indexOf(":");
  const prefix = idx >= 0 && idx <= 32 ? key.slice(0, idx + 1) : "";
  return prefix + createHash("sha256").update(key.slice(prefix.length)).digest("hex");
}

/** Accept only a finite integer, or a string of digits, as the counter. */
function parseCount(reply: unknown): number {
  if (typeof reply === "number" && Number.isFinite(reply) && Number.isInteger(reply)) return reply;
  if (typeof reply === "string" && /^\d{1,15}$/.test(reply)) return Number(reply);
  throw new Error("unexpected redis reply");
}

/**
 * One limiter = one in-memory map + one circuit breaker. The default exported
 * `rateLimit` is a single instance, so its breaker is effectively module-level.
 */
export function createRateLimiter(opts: RateLimiterOptions = {}) {
  const now = opts.now ?? Date.now;
  const timeoutMs = opts.redisTimeoutMs ?? 1000;
  const buckets = new Map<string, Bucket>();
  let lastSweep = now();

  // Circuit breaker state.
  let failures = 0;
  let openUntil = 0; // 0 = closed
  let probing = false; // a half-open probe is in flight
  let warnedInvalid = false;

  function memoryLimit(key: string, limit: number, windowMs: number): RateLimitResult {
    const t = now();

    // Expired-entry sweep at most once a minute.
    if (t - lastSweep >= SWEEP_INTERVAL_MS) {
      lastSweep = t;
      buckets.forEach((b, k) => {
        if (t > b.resetAt) buckets.delete(k);
      });
    }

    const b = buckets.get(key);
    if (!b || t > b.resetAt) {
      // delete first so a re-created bucket becomes the newest in insertion order
      buckets.delete(key);
      buckets.set(key, { count: 1, resetAt: t + windowMs });
      // Hard cap: evict the oldest entries.
      while (buckets.size > MAX_BUCKETS) {
        const oldest = buckets.keys().next();
        if (oldest.done) break;
        buckets.delete(oldest.value);
      }
      return { ok: true, retryAfter: 0 };
    }
    if (b.count >= limit) {
      return { ok: false, retryAfter: Math.max(1, Math.ceil((b.resetAt - t) / 1000)) };
    }
    b.count++;
    return { ok: true, retryAfter: 0 };
  }

  function getRedis(): RedisLike | undefined {
    const r = opts.redis;
    return typeof r === "function" ? r() : r;
  }

  async function redisLimit(
    redis: RedisLike,
    key: string,
    limit: number,
    windowMs: number,
  ): Promise<RateLimitResult> {
    const t = now();
    const windowStart = Math.floor(t / windowMs) * windowMs;
    const windowEnd = windowStart + windowMs;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const reply = await Promise.race([
        redis.eval(INCR_SCRIPT, [`rl:${key}:${windowStart}`], [String(windowMs)]),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error("redis timeout")), timeoutMs);
        }),
      ]);
      const n = parseCount(reply);
      if (n <= limit) return { ok: true, retryAfter: 0 };
      return { ok: false, retryAfter: Math.max(1, Math.ceil((windowEnd - t) / 1000)) };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function recordSuccess() {
    if (openUntil !== 0) console.info("[ratelimit] Redis recovered, shared limiter active again.");
    failures = 0;
    openUntil = 0;
    probing = false;
  }

  function recordFailure(err: unknown, wasProbe: boolean) {
    failures++;
    const msg = err instanceof Error ? err.message : "unknown error";
    if (wasProbe) {
      // half-open probe failed: pause again; we already warned when it first opened
      openUntil = now() + BREAKER_PAUSE_MS;
      probing = false;
    } else if (failures >= BREAKER_THRESHOLD && openUntil === 0) {
      openUntil = now() + BREAKER_PAUSE_MS;
      console.warn(
        `[ratelimit] Redis failed ${failures} times in a row (${msg}); using in-memory limiter for ${BREAKER_PAUSE_MS / 1000}s.`,
      );
    } else if (failures === 1) {
      console.warn("[ratelimit] Redis unavailable, falling back to in-memory limiter:", msg);
    }
  }

  /** In-memory peek: is this bucket already used up? Does not count a hit. */
  function memoryPeek(key: string, limit: number): RateLimitResult {
    const b = buckets.get(key);
    const t = now();
    if (!b || t > b.resetAt || b.count < limit) return { ok: true, retryAfter: 0 };
    return { ok: false, retryAfter: Math.max(1, Math.ceil((b.resetAt - t) / 1000)) };
  }

  /**
   * Check whether a bucket is used up without counting a hit, so a request can be refused (or
   * allowed) up front without the check itself consuming the allowance. Falls back to the
   * in-memory view when Redis is not configured, paused or failing.
   */
  async function peek(rawKey: string, limit: number, windowMs: number): Promise<RateLimitResult> {
    if (!Number.isFinite(limit) || !Number.isFinite(windowMs)) return { ok: true, retryAfter: 0 };
    const key = normalizeKey(String(rawKey));
    let redis: RedisLike | undefined;
    try {
      redis = getRedis();
    } catch {
      redis = undefined;
    }
    if (!redis || windowMs <= 0 || (openUntil !== 0 && now() < openUntil)) return memoryPeek(key, limit);
    const t = now();
    const windowStart = Math.floor(t / windowMs) * windowMs;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const reply = await Promise.race([
        redis.eval(PEEK_SCRIPT, [`rl:${key}:${windowStart}`], []),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error("redis timeout")), timeoutMs);
        }),
      ]);
      return parseCount(reply) >= limit
        ? { ok: false, retryAfter: Math.max(1, Math.ceil((windowStart + windowMs - t) / 1000)) }
        : { ok: true, retryAfter: 0 };
    } catch {
      return memoryPeek(key, limit);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  const limiter = async function rateLimit(
    rawKey: string,
    limit: number,
    windowMs: number,
  ): Promise<RateLimitResult> {
    // Invalid arguments (NaN/Infinity): fail open, never throw.
    if (!Number.isFinite(limit) || !Number.isFinite(windowMs)) {
      if (!warnedInvalid) {
        warnedInvalid = true;
        console.warn("[ratelimit] Invalid limit/windowMs (not finite); request allowed.");
      }
      return { ok: true, retryAfter: 0 };
    }
    const key = normalizeKey(String(rawKey));

    let redis: RedisLike | undefined;
    try {
      redis = getRedis();
    } catch {
      redis = undefined;
    }
    if (!redis && opts.failClosed?.()) return { ok: false, retryAfter: 30 };
    if (!redis || windowMs <= 0) return memoryLimit(key, limit, windowMs);

    let wasProbe = false;
    if (openUntil !== 0) {
      if (now() < openUntil || probing) return memoryLimit(key, limit, windowMs);
      probing = true; // half-open: this call is the single probe
      wasProbe = true;
    }
    try {
      const res = await redisLimit(redis, key, limit, windowMs);
      recordSuccess();
      return res;
    } catch (err) {
      recordFailure(err, wasProbe);
      return memoryLimit(key, limit, windowMs);
    }
  };
  return Object.assign(limiter, { peek }) as RateLimiter;
}

let cachedRedis: Redis | undefined;
let warnedUnconfigured = false;

/** Upstash credentials. Both name pairs work: the Vercel Marketplace integration creates KV_REST_API_*, Upstash's own docs use UPSTASH_REDIS_REST_*. */
export function upstashConfig(env: Record<string, string | undefined> = process.env): { url: string; token: string } | null {
  const url = env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL;
  const token = env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN;
  return url && token ? { url, token } : null;
}

/** RATE_LIMIT_FAIL_CLOSED=1 (set at launch): without Upstash, requests to rate-limited routes are refused instead of using per-instance memory. */
export function rateLimitFailClosed(env: Record<string, string | undefined> = process.env): boolean {
  const v = (env.RATE_LIMIT_FAIL_CLOSED ?? "").trim().toLowerCase();
  return v === "1" || v === "true";
}

/** For the health check: is the shared limiter configured, and is a missing one a problem? */
export function rateLimitStatus(env: Record<string, string | undefined> = process.env): { shared: boolean; failClosed: boolean; warning: string | null } {
  const shared = upstashConfig(env) !== null;
  const failClosed = rateLimitFailClosed(env);
  const warning = shared
    ? null
    : failClosed
      ? "Upstash not configured and RATE_LIMIT_FAIL_CLOSED is on: rate-limited routes refuse every request."
      : "Upstash not configured: rate limits are per-instance and advisory.";
  return { shared, failClosed, warning };
}

// Built lazily on first use; never at import time.
function defaultRedis(): RedisLike | undefined {
  const cfg = upstashConfig();
  if (!cfg) {
    if (process.env.NODE_ENV === "production" && !warnedUnconfigured) {
      warnedUnconfigured = true;
      console.warn(
        `[ratelimit] ${rateLimitStatus().warning} Set UPSTASH_REDIS_REST_URL/TOKEN (or KV_REST_API_URL/TOKEN).`,
      );
    }
    return undefined;
  }
  if (!cachedRedis) cachedRedis = new Redis({ url: cfg.url, token: cfg.token, retry: false });
  const client = cachedRedis;
  return {
    eval: (script, keys, args) => client.eval(script, keys, args),
  };
}

export const rateLimit = createRateLimiter({ redis: defaultRedis, failClosed: () => process.env.NODE_ENV === "production" && rateLimitFailClosed() });

const IPV4 = /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)$/;

function looksLikeIp(v: string): boolean {
  if (IPV4.test(v)) return true;
  // Loose IPv6 check (also covers ::ffff:1.2.3.4): hex digits, colons, optional dots.
  return v.length <= 45 && /^[0-9a-f:.]+$/i.test(v) && v.split(":").length >= 3;
}

function validIp(v: string | null | undefined): string | undefined {
  const t = v?.trim();
  return t && looksLikeIp(t) ? t : undefined;
}

/**
 * Client IP for rate limits, audit logs and Turnstile.
 * - TRUST_CLOUDFLARE_IP=1 (only when Cloudflare proxies the site, orange cloud): cf-connecting-ip wins when present and valid.
 * - Otherwise x-forwarded-for, read from the RIGHT: each trusted proxy appends the address it saw, so the entry TRUSTED_PROXY_HOPS from the end
 *   (default 1 = the one Traefik itself appended; on Vercel, which overwrites the header, the only entry) is the real client. Anything a client
 *   put to the left of it is ignored, so a forged x-forwarded-for cannot pick the key. If there are fewer entries than hops, the first is used.
 * - Then x-real-ip, then "unknown".
 * x-vercel-forwarded-for is no longer trusted (a client could send it to a self-hosted server). See docs/rate-limiting.md and docs/selfhost.md.
 */
export function clientIp(req: Request): string {
  if (process.env.TRUST_CLOUDFLARE_IP === "1") {
    const cf = validIp(req.headers.get("cf-connecting-ip"));
    if (cf) return cf;
  }
  const hops = Math.max(1, Math.floor(Number(process.env.TRUSTED_PROXY_HOPS)) || 1);
  const parts = (req.headers.get("x-forwarded-for") ?? "").split(",");
  const fromRight = validIp(parts[Math.max(0, parts.length - hops)]);
  if (fromRight) return fromRight;
  return validIp(req.headers.get("x-real-ip")) ?? "unknown";
}
