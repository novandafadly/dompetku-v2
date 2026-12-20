// Kirim papan ke stdout agar jalur tujuan dipilih peninjau, di luar checkout.
import { readFileSync } from 'node:fs';

const baca = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const aset = (path, tipe) =>
  'data:' + tipe + ';base64,' + readFileSync(new URL(path, import.meta.url)).toString('base64');

const css = baca('studi.css').replace(
  /url\('([^']+\.woff2)'\)/g,
  (_, path) => 'url(' + aset(path, 'font/woff2') + ')',
);
const html = baca('index.html')
  .replace('<link rel="stylesheet" href="studi.css" />', () => '<style>' + css + '</style>')
  .replace(
    /(src|href)="([^"]+\.svg)"/g,
    (_, attr, path) => attr + '="' + aset(path, 'image/svg+xml') + '"',
  );
if (html.includes('../') || html.includes('href="studi.css"')) {
  throw new Error('Masih ada aset yang belum disertakan. Periksa tautan papan.');
}
const lisensi = baca('../../../apps/web/node_modules/@fontsource/plus-jakarta-sans/LICENSE');
process.stdout.write(html + '\n<!--\n' + lisensi + '\n-->\n');
