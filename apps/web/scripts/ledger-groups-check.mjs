// Pagar pembagian e2e:ledger ke mesin CI (PR 6 #131). Gagal bila:
//  - ada berkas spec yang tidak tercakup grup mana pun, atau tercakup lebih dari satu grup;
//  - nama di playwright.ledger.groups.ts tidak menunjuk berkas nyata;
//  - jumlah tes seluruh grup berbeda dari jumlah tes tanpa pembagian (perilaku lama).
// Hanya mendaftar tes (`--list`): tanpa database, tanpa peramban, tanpa server.
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const web = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dir = resolve(web, 'tests/e2e-ledger');
const GROUPS = ['kosong', 'data-a', 'data-b'];

function list(group) {
  const env = { ...process.env };
  delete env.LEDGER_GROUP;
  if (group) env.LEDGER_GROUP = group;
  const out = execFileSync(
    'npx',
    ['playwright', 'test', '-c', 'playwright.ledger.config.ts', '--list', '--reporter=json'],
    { cwd: web, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );
  const files = new Map(); // berkas -> jumlah tes
  const walk = (suite) => {
    for (const sp of suite.specs ?? []) {
      const f = sp.file.split('/').pop();
      files.set(f, (files.get(f) ?? 0) + sp.tests.length);
    }
    for (const s of suite.suites ?? []) walk(s);
  };
  for (const s of JSON.parse(out).suites) walk(s);
  return files;
}

const onDisk = readdirSync(dir).filter((f) => f.endsWith('.spec.ts'));
const errors = [];
const perGroup = Object.fromEntries(GROUPS.map((g) => [g, list(g)]));
const owners = new Map();
for (const g of GROUPS) {
  for (const f of perGroup[g].keys()) owners.set(f, [...(owners.get(f) ?? []), g]);
}
for (const f of onDisk) {
  const o = owners.get(f) ?? [];
  if (o.length === 0) errors.push(`${f}: tidak ada di grup mana pun`);
  if (o.length > 1) errors.push(`${f}: ada di lebih dari satu grup (${o.join(', ')})`);
}
for (const f of owners.keys())
  if (!onDisk.includes(f)) errors.push(`${f}: terdaftar tetapi tidak ada di disk`);

// Nama di groups.ts harus menunjuk berkas nyata dan benar-benar jatuh ke grup yang dinyatakannya
// (salah ketik akan diam-diam menjatuhkan spec data ke `kosong`).
const declared = readFileSync(resolve(web, 'playwright.ledger.groups.ts'), 'utf8');
for (const g of GROUPS.filter((x) => x !== 'kosong')) {
  const m = new RegExp(`'${g}': \\[([^\\]]*)\\]`).exec(declared);
  if (!m) {
    errors.push(`groups.ts: grup ${g} tidak terbaca`);
    continue;
  }
  for (const [, name] of m[1].matchAll(/'([\w.-]+)'/g)) {
    const f = `${name}.spec.ts`;
    if (!onDisk.includes(f)) errors.push(`groups.ts: ${name} (${g}) tidak ada di disk`);
    else if ((owners.get(f) ?? []).join() !== g)
      errors.push(
        `groups.ts: ${f} dinyatakan di ${g} tetapi jatuh ke ${(owners.get(f) ?? []).join() || 'tidak ada'}`,
      );
  }
}

const sum = (m) => [...m.values()].reduce((a, b) => a + b, 0);
const before = sum(list(''));
const after = GROUPS.reduce((n, g) => n + sum(perGroup[g]), 0);
if (before !== after)
  errors.push(`jumlah tes beda: ${String(before)} tanpa pembagian, ${String(after)} jumlah grup`);

for (const g of GROUPS)
  console.log(`${g}: ${String(perGroup[g].size)} berkas, ${String(sum(perGroup[g]))} tes`);
console.log(
  `tanpa pembagian: ${String(before)} tes, ${String(onDisk.length)} berkas spec; jumlah grup: ${String(after)} tes`,
);
if (errors.length) {
  for (const e of errors) console.error(`GAGAL: ${e}`);
  process.exit(1);
}
console.log('OK: tiap spec di tepat satu grup, jumlah tes sama.');
