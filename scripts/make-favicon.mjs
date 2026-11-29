// Builds app/favicon.ico (16, 32, 48 px, PNG-in-ICO) from the brand mark public/icon.svg, plus the root icon copies Safari/crawlers ask for.
// Run: node scripts/make-favicon.mjs   (needs sharp, already a dependency)
import sharp from "sharp";
import { readFileSync, writeFileSync, copyFileSync } from "node:fs";

const svg = readFileSync("public/icon.svg");
const sizes = [16, 32, 48];
const pngs = await Promise.all(sizes.map((s) => sharp(svg, { density: 384 }).resize(s, s, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer()));
const header = Buffer.alloc(6); header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(pngs.length, 4);
let offset = 6 + 16 * pngs.length;
const dir = pngs.map((png, i) => { const e = Buffer.alloc(16); e[0] = sizes[i]; e[1] = sizes[i]; e.writeUInt16LE(1, 4); e.writeUInt16LE(32, 6); e.writeUInt32LE(png.length, 8); e.writeUInt32LE(offset, 12); offset += png.length; return e; });
writeFileSync("app/favicon.ico", Buffer.concat([header, ...dir, ...pngs]));
copyFileSync("public/icons/apple-touch-icon.png", "public/apple-touch-icon.png");
copyFileSync("public/icons/apple-touch-icon.png", "public/apple-touch-icon-precomposed.png");
copyFileSync("public/icons/icon-192.png", "public/icon.png");
console.log("favicon.ico", sizes.join("/"), "px written");
