// Jalankan dengan Node 24 dari checkout mana pun. Tidak membaca kredensial atau memakai jaringan.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const baca = (file) => readFileSync(resolve(root, file), 'utf8');
const galat = [];
const pintu = ['AGENTS.md', 'CLAUDE.md', 'GEMINI.md', 'README.md'];
for (const file of pintu) {
  for (const target of ['docs/koordinasi/README.md', 'docs/koordinasi/status.md']) {
    if (!baca(file).includes('](' + target + ')'))
      galat.push(file + ' perlu menunjuk ke ' + target);
  }
}

const folder = ['docs/koordinasi', 'docs/product/pilot', 'docs/design/studi-pilot'];
for (const dir of folder) {
  for (const name of readdirSync(resolve(root, dir)).filter((s) => s.endsWith('.md'))) {
    const file = resolve(root, dir, name);
    const md = readFileSync(file, 'utf8').replace(/^```[^]*?^```/gm, '');
    for (const [, href] of md.matchAll(/\]\(([^)]+)\)/g)) {
      const path = href.split('#')[0];
      if (!path || /^[a-z]+:/i.test(path)) continue;
      if (!existsSync(resolve(dirname(file), decodeURIComponent(path)))) {
        galat.push(dir + '/' + name + ' → ' + href);
      }
    }
  }
}

const routes = readdirSync(resolve(root, 'apps/web/src/app'), { recursive: true })
  .filter((name) => /(^|[\\/])page\.tsx$/.test(name))
  .map(
    (name) =>
      '/' +
      name
        .split(/[\\/]/)
        .slice(0, -1)
        .filter((part) => !/^\(.*\)$/.test(part))
        .join('/'),
  );
const peta = baca('docs/product/pilot/peta-layar.md');
const rows = [...peta.matchAll(/^\|\s*`(\/[^`]*)`\s*\|/gm)].map((m) => m[1]);
if (!routes.length) galat.push('App Router kosong');
for (const route of new Set([...routes, ...rows])) {
  const jumlah = (list) => list.filter((item) => item === route).length;
  if (jumlah(routes) !== 1 || jumlah(rows) !== 1)
    galat.push(route + ' → berkas ' + jumlah(routes) + ', baris ' + jumlah(rows));
}
if (galat.length) {
  console.error(galat.join('\n'));
  process.exitCode = 1;
} else {
  console.log('Rujukan lintas agen, tautan lokal dan ' + routes.length + ' pola rute sesuai.');
}
