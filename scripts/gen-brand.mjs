// Membuat ulang semua berkas logo Sakuvo dari satu sumber: scripts/brand-paths.mjs.
// Jalankan: PW_CHROMIUM_PATH=/opt/pw-browsers/chromium node scripts/gen-brand.mjs
// (docs/design/logo.md). Berkas bernama tetap: icon.svg, icons/*.png, apple-icon.png, favicon.ico, og.
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BOTTOM, INK, LIME, TOP, VIOLET, WORD } from './brand-paths.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const web = `${root}/apps/web`;
const S = (t) =>
  `<g transform="${t}"><path d="${TOP}" fill="${VIOLET}"/><path d="${BOTTOM}" fill="${LIME}"/></g>`;
const icon = (rx, t, size = 512) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="${size}" height="${size}"><rect width="512" height="512" rx="${rx}" fill="${INK}"/>${S(t)}</svg>`;

const T_ICON = 'translate(111.14 97.28) scale(1.3862)';
const T_MASK = 'translate(127.50 115.20) scale(1.2297)';
const T_FAV = 'translate(78.43 61.44) scale(1.6992)';

const og = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 630" width="1200" height="630"><rect width="1200" height="630" fill="${INK}"/>
<g transform="translate(181 132) scale(1.6)">${S('translate(0 0)')}</g>
<g transform="translate(563 249) scale(0.52)"><path d="${WORD}" fill="#EDF1EE"/></g></svg>`;

writeFileSync(`${web}/src/app/icon.svg`, icon(113, T_ICON));

// Sprite untuk komponen Logo: dimuat lewat <use> supaya path tidak masuk bundel JS halaman.
// Warna kotak mengikuti --logo-box (kelas CSS komponen); tulisan memakai currentColor.
mkdirSync(`${web}/public/brand`, { recursive: true });
writeFileSync(
  `${web}/public/brand/sakuvo.svg`,
  `<svg xmlns="http://www.w3.org/2000/svg"><symbol id="lockup" viewBox="0 0 1628 512"><rect width="512" height="512" rx="113" fill="var(--logo-box, transparent)"/>${S(T_ICON)}<path transform="translate(605 139.6) scale(1.1636)" fill="currentColor" d="${WORD}"/></symbol></svg>\n`,
);

const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM_PATH });
const page = await browser.newPage();
async function png(svg, w, h = w, transparent = true) {
  await page.setViewportSize({ width: w, height: h });
  const html = `<html><body style="margin:0;background:${transparent ? 'transparent' : INK}">${svg}</body></html>`;
  // Isi halaman disajikan lewat route tiruan dan goto ke URL literal: tanpa setContent atau goto berargumen dinamis.
  await page.unrouteAll();
  await page.route('http://brand.invalid/', (route) =>
    route.fulfill({ contentType: 'text/html', body: html }),
  );
  await page.goto('http://brand.invalid/');
  return page.screenshot({
    type: 'png',
    omitBackground: transparent,
    clip: { x: 0, y: 0, width: w, height: h },
  });
}
writeFileSync(`${web}/public/icons/icon-192.png`, await png(icon(113, T_ICON, 192), 192));
writeFileSync(`${web}/public/icons/icon-512.png`, await png(icon(113, T_ICON, 512), 512));
writeFileSync(
  `${web}/public/icons/icon-maskable-512.png`,
  await png(icon(0, T_MASK, 512), 512, 512, false),
);
writeFileSync(`${web}/src/app/apple-icon.png`, await png(icon(0, T_ICON, 180), 180, 180, false));
const ico = [];
for (const n of [16, 32, 48]) ico.push([n, await png(icon(100, T_FAV, n), n)]);
const head = Buffer.alloc(6 + 16 * ico.length);
head.writeUInt16LE(0, 0);
head.writeUInt16LE(1, 2);
head.writeUInt16LE(ico.length, 4);
let off = head.length;
ico.forEach(([n, buf], i) => {
  const o = 6 + 16 * i;
  head.writeUInt8(n, o);
  head.writeUInt8(n, o + 1);
  head.writeUInt16LE(1, o + 4);
  head.writeUInt16LE(32, o + 6);
  head.writeUInt32LE(buf.length, o + 8);
  head.writeUInt32LE(off, o + 12);
  off += buf.length;
});
writeFileSync(`${web}/src/app/favicon.ico`, Buffer.concat([head, ...ico.map(([, b]) => b)]));
writeFileSync(`${web}/public/og-sakuvo.png`, await png(og, 1200, 630, false));
await browser.close();
console.log('ok');
