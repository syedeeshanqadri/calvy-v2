// Step 43: tenants (3) and assets (4), read-only. Real Chromium; records securitypolicyviolation events, image responses, fonts.
import { chromium } from "@playwright/test";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
const OUT = "docs/audit/step-43/data"; mkdirSync(OUT, { recursive: true });
const tenants = JSON.parse(readFileSync("/tmp/tenants.json", "utf8"));
const browser = await chromium.launch();
async function visit(url, expectName) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  await page.addInitScript(() => { window.__csp = []; document.addEventListener("securitypolicyviolation", (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`.slice(0, 160))); });
  const resp = [];
  page.on("response", (r) => resp.push({ url: r.url(), status: r.status(), type: r.headers()["content-type"] ?? "", rt: r.request().resourceType() }));
  let status = null, title = null, err = null;
  try { const r = await page.goto(url, { waitUntil: "networkidle", timeout: 45000 }); status = r?.status() ?? null; title = await page.title(); } catch (e) { err = String(e).split("\n")[0].slice(0, 120); }
  const csp = await page.evaluate(() => window.__csp).catch(() => []);
  const imgs = resp.filter((x) => x.rt === "image");
  const badImgs = imgs.filter((x) => x.status !== 200 || !/^image\//.test(x.type)).map((x) => `${x.status} ${x.url.slice(0, 100)}`);
  const fonts = resp.filter((x) => x.rt === "font").map((x) => x.status);
  const fails = resp.filter((x) => x.status >= 400 && x.rt !== "image").map((x) => `${x.status} ${x.url.slice(0, 100)}`);
  const html = await page.content().catch(() => "");
  await ctx.close();
  return { url, status, err, title, nameOk: title ? title.toLowerCase().includes(expectName.toLowerCase()) : false, images: imgs.length, badImgs, fonts: fonts.length, fontStatuses: [...new Set(fonts)], cspViolations: [...new Set(csp)], otherFailures: fails.slice(0, 5), vercelApp: /vercel\.app/.test(html) };
}
const out = { tenants: [], assets: {} };
for (const t of tenants) {
  const row = { slug: t.slug, name: t.name };
  row.subdomain = await visit(`https://${t.slug}.calvy.io/`, t.name);
  row.path = await visit(`https://calvy.io/${t.slug}`, t.name);
  row.book = await visit(`https://calvy.io/${t.slug}/book`, t.name);
  out.tenants.push(row);
  console.log(t.slug, "sub", row.subdomain.status ?? row.subdomain.err, "| path", row.path.status, row.path.nameOk, "img", row.path.images, row.path.badImgs.length, "| book", row.book.status, row.book.nameOk, "csp", row.path.cspViolations.length + row.book.cspViolations.length);
}
// assets, from the home page of production
const home = await visit("https://calvy.io/", "Calvy");
out.assets.home = home;
const get = async (p, opt = {}) => { const r = await fetch("https://calvy.io" + p, { redirect: "manual", ...opt }); const b = await r.arrayBuffer(); return { status: r.status, type: r.headers.get("content-type"), bytes: b.byteLength, h: Object.fromEntries(["service-worker-allowed", "cache-control", "location", "x-robots-tag"].map((k) => [k, r.headers.get(k)])), text: /text|json|xml|javascript/.test(r.headers.get("content-type") ?? "") ? new TextDecoder().decode(b) : null }; };
const html = await (await fetch("https://calvy.io/")).text();
const MANIFEST = (html.match(/<link[^>]+rel="manifest"[^>]+href="([^"]+)"/) ?? [null, "/manifest.json"])[1]; out.assets.manifestHref = MANIFEST;
const img = (html.match(/\/_next\/image\?[^"' ]+/) ?? [null])[0]?.replace(/&amp;/g, "&");
out.assets.nextImage = img ? { url: img, ...(({ text, ...r }) => r)(await get(img)) } : "no /_next/image on home";
for (const p of ["/favicon.ico", "/icon", "/apple-icon.png", "/api/icon?size=192", "/opengraph-image", "/sw.js", MANIFEST, "/robots.txt", "/sitemap.xml"]) { const r = await get(p); out.assets[p] = { status: r.status, type: r.type, bytes: r.bytes, h: r.h }; if (p === "/robots.txt") out.assets.robotsText = r.text; if (p === "/sitemap.xml") { const locs = [...r.text.matchAll(/<loc>([^<]+)/g)].map((m) => m[1]); out.assets.sitemap = { urls: locs.length, hosts: [...new Set(locs.map((u) => new URL(u).host))], sample: locs.slice(0, 3) }; } if (p === MANIFEST) { let m = {}; try { m = JSON.parse(r.text); } catch { out.assets.manifestParseError = (r.text ?? "").slice(0, 80); } out.assets.manifest = { start_url: m.start_url, scope: m.scope, id: m.id, icons: await Promise.all((m.icons ?? []).slice(0, 4).map(async (i) => ({ src: i.src, ...(({ text, bytes, h, ...x }) => x)(await get(new URL(i.src, "https://calvy.io").pathname + new URL(i.src, "https://calvy.io").search)) }))) }; } if (p === "/sw.js") out.assets.swHead = r.text?.slice(0, 120); }
const sw = await browser.newContext(); const sp = await sw.newPage(); await sp.goto("https://calvy.io/", { waitUntil: "networkidle" });
out.assets.swRegistration = await sp.evaluate(async () => { try { const regs = await navigator.serviceWorker.getRegistrations(); return regs.map((r) => ({ scope: r.scope, active: !!r.active })); } catch (e) { return String(e); } }).catch((e) => String(e));
const fontReq = home.fontStatuses; out.assets.fontsOnHome = { count: home.fonts, statuses: fontReq };
await browser.close();
writeFileSync(`${OUT}/browser.json`, JSON.stringify(out, null, 1));
