import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { wipe } from '@/server/auth/__int__/harness';
import { resolveSpace } from '../space';
import { addEntryAttachment } from '../struk';
import { parseReceiptEncryptionKey } from '../struk-crypto';
import { createAccount, createCategory, createEntry, type LedgerCtx } from '../write';
import { createLedgerHarness, seedPersonas, spaceIdOf, type Personas } from './harness';

/**
 * dompetku-bantuan (PR 6 #131): perintah dukungan baca-saja. Nilai pengenal ("kenari") ditanam di semua
 * kolom yang tidak boleh keluar: nama dompet, nama kategori buatan sendiri, catatan, nominal, saldo awal,
 * nama orang, nomor WhatsApp, isi foto struk. Keluaran SEMUA perintah tidak boleh memuat satupun.
 */

const h = createLedgerHarness();
const ADMIN_URL = process.env.TEST_DATABASE_ADMIN_URL ?? '';
const SCRIPT = resolve(__dirname, '../../../../../../infra/db-vm/bin/dompetku-bantuan');
const KEY = parseReceiptEncryptionKey('44'.repeat(32));
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const KENARI = [
  'KENARI-DOMPET',
  'KENARI-KATEGORI',
  'KENARI-CATATAN',
  'KENARI-NAMA-ORANG',
  '7391847', // saldo awal
  '4182736', // nominal entri
  '6281299988877', // nomor WhatsApp
];

const dir = mkdtempSync(resolve(tmpdir(), 'bantuan-'));
const FAKE = resolve(dir, 'dompetku-psql');
// Pengganti dompetku-psql: tanpa sudo/docker/audit, SQL dari stdin ke database uji (superuser, seperti owner).
writeFileSync(
  FAKE,
  `#!/usr/bin/env bash\nexec psql -X -qtA -F '|' -v ON_ERROR_STOP=1 -d '${ADMIN_URL}'\n`,
);
chmodSync(FAKE, 0o755);

function bantuan(...args: string[]): { code: number | null; out: string } {
  const r = spawnSync('bash', [SCRIPT, ...args], {
    env: { ...process.env, DOMPETKU_PSQL: FAKE },
    encoding: 'utf8',
  });
  return { code: r.status, out: `${r.stdout}\n${r.stderr}` };
}

let ps: Personas;
let hid = '';
let email = '';

beforeAll(async () => {
  await wipe(h.admin);
  ps = await seedPersonas(h, { farida: 'bergabung' });
  await h.admin.query(`update auth."user" set name = 'KENARI-NAMA-ORANG' where id = $1`, [ps.n.id]);
  await h.admin.query(
    `update app.profiles set display_name = 'KENARI-NAMA-ORANG' where user_id = $1`,
    [ps.n.id],
  );
  email = ps.n.email;
  const { spaceId } = await resolveSpace(h.pools, ps.n.id, 'pribadi');
  const ctx: LedgerCtx = { pools: h.pools, userId: ps.n.id, spaceId };
  const acc = (
    await createAccount(ctx, {
      clientId: randomUUID(),
      name: 'KENARI-DOMPET',
      walletType: 'bank',
      pocket: 'operasional',
      openingBalance: 7391847,
    })
  ).accountId;
  const cat = (
    await createCategory(ctx, {
      clientId: randomUUID(),
      name: 'KENARI-KATEGORI',
      type: 'expense',
      icon: 'ForkKnife',
    })
  ).categoryId;
  const entry = (
    await createEntry(ctx, {
      clientId: randomUUID(),
      kind: 'expense',
      accountId: acc,
      categoryId: cat,
      amount: 4182736,
      description: 'KENARI-CATATAN',
    })
  ).entryId;
  if (!KEY) throw new Error('kunci uji null');
  await addEntryAttachment(ctx, { entryId: entry, bytes: PNG }, { key: KEY });
  await h.admin.query(
    `insert into app.wa_links (user_id, phone_e164, verified_at) values ($1, '+6281299988877', now())`,
    [ps.n.id],
  );
  const hh = await h.admin.query<{ household_id: string }>(
    'select household_id from app.spaces where id = $1',
    [await spaceIdOf(h, ps.n.id, 'personal')],
  );
  const found = hh.rows[0];
  if (!found) throw new Error('rumah tangga tidak ditemukan');
  hid = found.household_id;
  await h.admin.query(
    `insert into jobs.job_runs (job, status, error_code, finished_at) values ('uji_gagal', 'failed', 'kode_uji', now())`,
  );
}, 120_000);

afterAll(async () => {
  await h.close();
});

describe('dompetku-bantuan', () => {
  it('menjawab keadaan akun, rumah tangga, pemeriksaan data, pekerjaan, dan ukuran', () => {
    const akun = bantuan('akun', email.toUpperCase());
    expect(akun.code).toBe(0);
    expect(akun.out).toContain(`akun|${ps.n.id}|true|`);
    expect(akun.out).toMatch(/ruang\|[0-9a-f-]+\|[0-9a-f-]+\|personal\|aktif\|pemilik/);
    expect(akun.out).toContain('whatsapp|true');

    const rumah = bantuan('rumah', hid);
    expect(rumah.code).toBe(0);
    expect(rumah.out).toMatch(/ruang\|[0-9a-f-]+\|personal\|aktif\|1\|1\|\d+\|2\|0\|0\|0\|0\|1/);

    const dq = bantuan('dq');
    expect(dq.code).toBe(0);
    const job = bantuan('job');
    expect(job.code).toBe(0);
    expect(job.out).toContain('gagal_7_hari|uji_gagal|');
    expect(job.out).toContain('kode_uji');
    const ukuran = bantuan('ukuran');
    expect(ukuran.code).toBe(0);
    expect(ukuran.out).toContain('database|');
    expect(ukuran.out).toMatch(new RegExp(`foto_struk\\|${hid}\\|1\\|`));
  });

  it('tidak satupun nilai kenari muncul di keluaran perintah apa pun', () => {
    const semua = [
      bantuan('akun', email),
      bantuan('rumah', hid),
      bantuan('dq'),
      bantuan('job'),
      bantuan('ukuran'),
    ]
      .map((r) => r.out)
      .join('\n');
    expect(semua.length).toBeGreaterThan(200);
    for (const k of KENARI) expect(semua).not.toContain(k);
    // Nama pengguna dan kolom saldo juga tidak: hanya status, tanggal, id, dan jumlah.
    expect(semua).not.toContain(email.split('@')[0] ?? 'zzz-tidak-ada');
  });

  it('menolak argumen buruk dan perintah tak dikenal, tanpa menjalankan SQL', () => {
    expect(bantuan('akun', "x'; drop table app.entries; --@a.b").code).toBe(2);
    expect(bantuan('rumah', 'bukan-uuid').code).toBe(2);
    expect(bantuan('hapus', 'apa-saja').code).toBe(2);
    expect(bantuan().code).toBe(2);
  });
});
