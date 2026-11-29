// Step 43 post-migration audit helpers. READ-ONLY: only GET/HEAD requests, no secrets, no env values.
// Usage: node scripts/audit-migration.mjs routes | perf | urls | assets   (writes JSON to docs/audit/step-43/data/)
import { execSync } from "node:child_process";
import { mkdirSync, writeFileSync, readdirSync, statSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";

const PROD = "https://calvy.io", STAGING = "https://calvy-v2.vercel.app";
const OUT = "docs/audit/step-43/data"; mkdirSync(OUT, { recursive: true });
const tenants = JSON.parse(readFileSync("/tmp/tenants.json", "utf8"));
const SLUG = tenants[0].slug;

function walk(dir, out = []) { for (const f of readdirSync(dir)) { const p = join(dir, f); statSync(p).isDirectory() ? walk(p, out) : out.push(p); } return out; }
const SAMPLE = { slug: SLUG, code: "AUDIT0000", token: "audit-token", id: "audit-id", key: "audit-key", provider: "audit" };
function toPath(file, kind) {
  let segs = file.slice(4).split(sep).slice(0, -1).filter((s) => !/^\(.*\)$/.test(s) && !s.startsWith("@"));
  segs = segs.map((s) => s.replace(/^\[\.\.\.(\w+)\]$/, () => "audit").replace(/^\[(\w+)\]$/, (_, n) => SAMPLE[n] ?? "audit"));
  return "/" + segs.join("/");
}
const SKIP_API = /^\/api\/(cron|unsubscribe|auth\/(verify-email|callback|signin|signout|magic-link|forgot-password|reset-password|resend-verification)|payments|billing|subscriptions|whatsapp\/webhook|upload|push|customer\/(member-link|book-again|follow-up)|signup|leads)\b/;
function routes() {
  const files = walk("app");
  const pages = files.filter((f) => /\/page\.tsx$/.test(f)).map((f) => toPath(f)).filter((p) => !/^\/(dashboard|admin|crm|account|onboarding)(\/|$)/.test(p));
  const apis = files.filter((f) => /\/route\.tsx?$/.test(f) && /export\s+(const\s+GET|async\s+function\s+GET|function\s+GET)/.test(readFileSync(f, "utf8"))).map((f) => toPath(f));
  const special = ["/robots.txt", "/sitemap.xml", "/manifest.webmanifest", "/sw.js", "/opengraph-image", "/twitter-image", "/apple-icon.png"];
  return { pages: [...new Set(pages)].sort(), apis: [...new Set(apis)].filter((p) => !SKIP_API.test(p)).sort(), skippedApis: [...new Set(apis)].filter((p) => SKIP_API.test(p)).sort(), special };
}
const KEYH = ["content-security-policy", "x-frame-options", "referrer-policy", "permissions-policy", "cache-control", "x-robots-tag", "content-type", "location"];
async function get(base, path, headers = {}) {
  const t0 = performance.now();
  try {
    const r = await fetch(base + path, { redirect: "manual", headers: { "user-agent": "calvy-audit/1", ...headers }, signal: AbortSignal.timeout(30000) });
    const h = {}; for (const k of KEYH) { const v = r.headers.get(k); if (v) h[k] = v; }
    await r.arrayBuffer().catch(() => {});
    return { status: r.status, h, ms: Math.round(performance.now() - t0) };
  } catch (e) { return { status: "ERR", err: String(e.cause?.code ?? e.message), h: {}, ms: 0 }; }
}
const norm = (v = "") => v.replace(/https?:\/\/(calvy-v2\.vercel\.app|calvy\.io)/g, "https://HOST").replace(/\s+/g, " ");
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };

const cmd = process.argv[2];
if (cmd === "routes") {
  const r = routes(); const all = [...r.special, ...r.pages, ...r.apis]; const rows = [];
  for (const p of all) {
    const [a, b] = await Promise.all([get(PROD, p), get(STAGING, p)]);
    const diffs = KEYH.filter((k) => norm(a.h[k]) !== norm(b.h[k]));
    rows.push({ path: p, prod: a.status, staging: b.status, statusDiff: a.status !== b.status, headerDiffs: diffs.map((k) => ({ k, prod: a.h[k] ?? null, staging: b.h[k] ?? null })) });
  }
  writeFileSync(`${OUT}/routes.json`, JSON.stringify({ ...r, rows }, null, 1));
  console.log("routes", rows.length, "statusDiffs", rows.filter((x) => x.statusDiff).length);
}
if (cmd === "perf") {
  const targets = ["/", `/${SLUG}`, "/login", "/api/health"]; const res = {};
  for (const [name, base] of [["prod", PROD], ["staging", STAGING]]) for (const p of targets) {
    const ttfb = [], total = [];
    for (let i = 0; i < 5; i++) {
      const o = execSync(`curl -s -o /dev/null --max-time 30 -w '%{time_starttransfer} %{time_total}' ${base}${p}${p.startsWith("/api") ? "" : "?perf=" + i + Date.now()}`).toString().split(" ").map(Number);
      ttfb.push(o[0] * 1000); total.push(o[1] * 1000);
    }
    res[`${name} ${p}`] = { ttfbMs: Math.round(median(ttfb)), totalMs: Math.round(median(total)), ttfbAll: ttfb.map(Math.round) };
  }
  writeFileSync(`${OUT}/perf.json`, JSON.stringify(res, null, 1)); console.table(Object.entries(res).map(([k, v]) => ({ k, ...v, ttfbAll: undefined })));
}
if (cmd === "urls") {
  const pages = ["/", `/${SLUG}`, `/${SLUG}/book-now`, "/pricing", "/login", "/blog", "/robots.txt", "/sitemap.xml", "/manifest.webmanifest"];
  const res = {};
  for (const [name, base] of [["prod", PROD], ["staging", STAGING]]) for (const p of pages) {
    const r = await fetch(base + p, { redirect: "follow", headers: { "user-agent": "calvy-audit/1" } }); const t = await r.text();
    res[`${name} ${p}`] = { status: r.status, finalUrl: r.url, vercelApp: (t.match(/[a-z0-9.-]*vercel\.app[^"'\s<)]*/gi) ?? []).slice(0, 8), canonical: (t.match(/<link[^>]+rel="canonical"[^>]*>/i) ?? [null])[0], og: (t.match(/<meta[^>]+property="og:(url|image)"[^>]*>/gi) ?? []).map((s) => s.slice(0, 160)), robotsMeta: (t.match(/<meta[^>]+name="robots"[^>]*>/i) ?? [null])[0] };
  }
  writeFileSync(`${OUT}/urls.json`, JSON.stringify(res, null, 1));
  for (const [k, v] of Object.entries(res)) console.log(k, v.status, "vercel.app:", v.vercelApp.length, "canon:", (v.canonical ?? "none").slice(0, 110));
}
