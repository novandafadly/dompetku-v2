import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { wipe } from '@/server/auth/__int__/harness';
import { withUser } from '@/server/db';
import { createAccount, createCategory, createEntry, type LedgerCtx } from '../write';
import { resolveSpace } from '../space';
import { addEntryAttachment } from '../struk';
import { parseReceiptEncryptionKey } from '../struk-crypto';
import { createLedgerHarness, seedPersonas, type Persona } from './harness';

/**
 * pulihkan-ruang.sh (PR 6 #131): memulihkan SATU rumah tangga dari salinan cadangan ke "produksi".
 * Cadangan terpulih diwakili database `dompetku_pulih_src` (pg_dump dari database uji); produksi =
 * database uji. Dibuktikan: rumah tangga yang rusak pulih persis, rumah tangga lain tidak berubah,
 * dry-run tidak menulis, gagal di tengah = rollback semua, dan penolakan (akun terhapus, arsip, foto).
 */

const h = createLedgerHarness();
const ADMIN_URL = process.env.TEST_DATABASE_ADMIN_URL ?? '';
const SRC_DB = 'dompetku_pulih_src';
const url = (db: string) => ADMIN_URL.replace(/\/[^/?]+(\?|$)/, `/${db}$1`);
const SCRIPT = resolve(__dirname, '../../../../../../infra/db-vm/bin/pulihkan-ruang.sh');
const LIST = resolve(__dirname, '../../../../../../infra/db-vm/bin/pulihkan-ruang.tabel');
const KEY = parseReceiptEncryptionKey('44'.repeat(32));
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const sandbox = mkdtempSync(resolve(tmpdir(), 'pulih-'));

let src: pg.Pool;
afterAll(async () => {
  await src.end().catch(() => undefined);
  await h.admin.query(`drop database if exists ${SRC_DB} with (force)`);
  await wipe(h.admin); // tes ini merusak data sengaja (akun terhapus lewat superuser): jangan diwariskan
  await h.close();
});

function run(args: string[], env: Record<string, string> = {}) {
  const r = spawnSync('bash', [SCRIPT, ...args], {
    env: {
      ...process.env,
      SRC_PSQL: `psql -d ${url(SRC_DB)}`,
      DST_PSQL: `psql -d ${url(new URL(ADMIN_URL).pathname.slice(1))}`,
      ...env,
    },
    encoding: 'utf8',
  });
  return { code: r.status, out: `${r.stdout}\n${r.stderr}` };
}

/** Sidik jari isi rumah tangga di database `pool` (semua tabel di daftar, baris rumah tangga itu). */
async function fingerprint(pool: pg.Pool, hid: string): Promise<string> {
  const rows = readFileSync(LIST, 'utf8')
    .split('\n')
    .filter((l) => l && !l.startsWith('#') && !l.startsWith('lewati'))
    .map((l) => l.split(' ').slice(0, 2) as [string, string]);
  const parts: string[] = [];
  for (const [kind, table] of rows) {
    const pred =
      kind === 'rumah'
        ? 'id = $1'
        : kind === 'hid'
          ? 'household_id = $1'
          : kind === 'ruang'
            ? 'space_id in (select id from app.spaces where household_id = $1)'
            : `user_id in (select user_id from app.space_members where space_id in (select id from app.spaces where household_id = $1))`;
    const r = await pool.query<{ h: string }>(
      `select md5(coalesce(string_agg(t::text, E'\\n' order by t::text), '')) as h from ${table} t where ${pred}`,
      [hid],
    );
    parts.push(`${table}=${r.rows[0]?.h ?? ''}`);
  }
  return createHash('sha256').update(parts.join('\n')).digest('hex');
}

async function hidOf(userId: string): Promise<string> {
  const r = await h.admin.query<{ household_id: string }>(
    `select s.household_id from app.spaces s where s.kind = 'personal' and s.owner_user_id = $1`,
    [userId],
  );
  return r.rows[0]?.household_id ?? '';
}

async function signUp(email: string, name: string): Promise<Persona> {
  const id = randomUUID();
  await h.pools.auth.query(
    'insert into "user" (id, name, email, "emailVerified") values ($1, $2, $3, true)',
    [id, name, email],
  );
  await h.pools.auth.query('insert into recovery_codes (user_id, code_hash) values ($1, $2)', [
    id,
    `$argon2id$v=19$tes-${randomBytes(6).toString('hex')}`,
  ]);
  return { id, email, name };
}

let N: Persona;
let F: Persona;
let P: Persona;
let hidA = '';
let hidB = '';
let ctxN: LedgerCtx;
let ctxShared: LedgerCtx;

async function ctxOf(p: Persona, ruang: 'pribadi' | 'bersama'): Promise<LedgerCtx> {
  const { spaceId } = await resolveSpace(h.pools, p.id, ruang);
  return { pools: h.pools, userId: p.id, spaceId };
}

async function isi(ctx: LedgerCtx, tag: string, n: number): Promise<string[]> {
  const acc = (
    await createAccount(ctx, {
      clientId: randomUUID(),
      name: `Dompet ${tag}`,
      walletType: 'bank',
      pocket: 'operasional',
      openingBalance: 1_000_000,
    })
  ).accountId;
  const cat = (
    await createCategory(ctx, {
      clientId: randomUUID(),
      name: `Kategori ${tag}`,
      type: 'expense',
      icon: 'ForkKnife',
    })
  ).categoryId;
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    ids.push(
      (
        await createEntry(ctx, {
          clientId: randomUUID(),
          kind: 'expense',
          accountId: acc,
          categoryId: cat,
          amount: 10_000 * (i + 1),
          description: `Catatan ${tag} ${String(i)}`,
        })
      ).entryId,
    );
  }
  return ids;
}

/** Superuser dengan trigger dimatikan: merusak data "produksi" persis seperti kerusakan nyata. */
async function rusak(pool: pg.Pool, sql: string, params: unknown[] = []): Promise<void> {
  const c = await pool.connect();
  try {
    await c.query('begin');
    await c.query('set local session_replication_role = replica');
    await c.query(sql, params);
    await c.query('commit');
  } catch (e) {
    await c.query('rollback');
    throw e;
  } finally {
    c.release();
  }
}

beforeAll(async () => {
  await wipe(h.admin);
  await h.admin.query(`update app.settings set value = '20' where key = 'max_accounts'`);
  const seeded = await seedPersonas(h, { farida: 'bergabung' });
  N = seeded.n;
  if (!seeded.f) throw new Error('Farida tidak ada');
  F = seeded.f;
  // Rumah tangga B (pemilik P) lewat undangan beta pengelola.
  const betaHash = createHash('sha256').update(randomBytes(32)).digest();
  await withUser(h.pools.app, N.id, (c) =>
    c.query('select api.create_beta_invite($1, $2, 1::smallint)', ['p@example.test', betaHash]),
  );
  P = await signUp('p@example.test', 'Pemilik B');
  await withUser(h.pools.app, P.id, (c) =>
    c.query('select api.redeem_beta_invite($1, $2, null, 1::smallint)', [betaHash, P.name]),
  );
  hidA = await hidOf(N.id);
  hidB = await hidOf(P.id);
  ctxN = await ctxOf(N, 'pribadi');
  ctxShared = await ctxOf(N, 'bersama');
  await isi(ctxN, 'N-pribadi', 4);
  await isi(ctxShared, 'N-bersama', 3);
  await isi(await ctxOf(P, 'pribadi'), 'P-pribadi', 3);

  // "Cadangan terpulih": salinan penuh database uji sekarang.
  await h.admin.query(`drop database if exists ${SRC_DB} with (force)`);
  await h.admin.query(`create database ${SRC_DB}`);
  const dump = execFileSync(
    'pg_dump',
    [
      '--no-owner',
      '--no-privileges',
      '--disable-triggers',
      url(new URL(ADMIN_URL).pathname.slice(1)),
    ],
    {
      maxBuffer: 256 * 1024 * 1024,
    },
  );
  execFileSync('psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', url(SRC_DB)], { input: dump });
  src = new pg.Pool({ connectionString: url(SRC_DB), max: 2 });
}, 180_000);

describe('daftar tabel', () => {
  it('setiap tabel berkolom space_id/user_id/household_id diputuskan, dan setiap baris daftar nyata', async () => {
    const decided = readFileSync(LIST, 'utf8')
      .split('\n')
      .filter((l) => l && !l.startsWith('#'))
      .map((l) => l.split(' ')[1] ?? '');
    const { rows } = await h.admin.query<{ t: string }>(
      `select distinct c.table_schema || '.' || c.table_name as t
         from information_schema.columns c
         join pg_tables x on x.schemaname = c.table_schema and x.tablename = c.table_name
        where c.table_schema in ('app','audit','beta','private','public')
          and c.column_name in ('space_id','user_id','household_id')`,
    );
    const catalog = rows.map((r) => r.t);
    expect(catalog.filter((t) => !decided.includes(t))).toEqual([]);
    const all = await h.admin.query<{ t: string }>(
      `select schemaname || '.' || tablename as t from pg_tables`,
    );
    expect(decided.filter((t) => !all.rows.some((r) => r.t === t))).toEqual([]);
  });

  it('skrip berhenti bila ada tabel yang belum diputuskan', () => {
    const kosong = resolve(sandbox, 'kosong.tabel');
    execFileSync('bash', ['-c', `grep -v ' app.trips' ${LIST} > ${kosong}`]);
    const r = run(['--rumah', hidA], { PULIH_TABEL: kosong });
    expect(r.code).toBe(3);
    expect(r.out).toContain('app.trips');
    expect(r.out).toContain('belum diputuskan');
  });
});

describe('pemulihan satu rumah tangga', () => {
  it('dry-run tidak menulis; --terapkan butuh ketik ulang dan direktori simpan', async () => {
    const before = await fingerprint(h.admin, hidA);
    expect(run(['--rumah', hidA]).code).toBe(0);
    expect(run(['--rumah', hidA, '--terapkan']).code).toBe(2);
    expect(run(['--rumah', hidA, '--terapkan', '--ketik', hidB, '--simpan', sandbox]).code).toBe(2);
    expect(run(['--rumah', 'bukan-uuid']).code).toBe(2);
    expect(await fingerprint(h.admin, hidA)).toBe(before);
  });

  it('rumah tangga yang rusak pulih persis, rumah tangga lain tidak berubah, dry-run sesudahnya bersih', async () => {
    const want = await fingerprint(src, hidA);
    const otherBefore = await fingerprint(h.admin, hidB);
    // Kerusakan nyata: entri hilang, nominal berubah, dompet terhapus.
    await rusak(h.admin, `delete from app.entry_lines where space_id = $1`, [ctxN.spaceId]);
    await rusak(h.admin, `delete from app.entries where space_id = $1`, [ctxN.spaceId]);
    await rusak(h.admin, `update app.accounts set name = 'RUSAK' where space_id = $1`, [
      ctxShared.spaceId,
    ]);
    expect(await fingerprint(h.admin, hidA)).not.toBe(want);

    const dry = run(['--rumah', hidA]);
    expect(dry.code).toBe(0);
    expect(dry.out).toMatch(/app\.entries\s+\d+\s+\d+\s+BEDA/);
    expect(await fingerprint(h.admin, hidA)).not.toBe(want); // dry-run tidak menulis

    const apply = run(['--rumah', hidA, '--terapkan', '--ketik', hidA, '--simpan', sandbox]);
    expect(apply.out).toContain('SELESAI');
    expect(apply.code).toBe(0);
    expect(await fingerprint(h.admin, hidA)).toBe(want);
    expect(await fingerprint(h.admin, hidB)).toBe(otherBefore);
    const again = run(['--rumah', hidA]);
    expect(again.out).toContain('0 tabel berbeda');
    expect(readFileSync(resolve(sandbox, readDirFirst()), 'utf8').length).toBeGreaterThanOrEqual(0);
  });

  it('gagal di tengah (dq_run menolak) = rollback semuanya', async () => {
    // Cadangan "tercemar": entri tanpa baris utama (DQ03); sidik jari tetap cocok dengan cadangan itu.
    await rusak(
      src,
      `delete from app.entry_lines where role = 'main' and entry_id = (select entry_id from app.entry_lines where space_id = $1 and role = 'main' order by entry_id limit 1)`,
      [ctxN.spaceId],
    );
    await rusak(h.admin, `update app.accounts set name = 'RUSAK-LAGI' where space_id = $1`, [
      ctxN.spaceId,
    ]);
    const damaged = await fingerprint(h.admin, hidA);
    const otherBefore = await fingerprint(h.admin, hidB);
    const r = run(['--rumah', hidA, '--terapkan', '--ketik', hidA, '--simpan', sandbox]);
    expect(r.code).toBe(4);
    expect(r.out).toContain('rollback');
    expect(await fingerprint(h.admin, hidA)).toBe(damaged);
    expect(await fingerprint(h.admin, hidB)).toBe(otherBefore);
    await rusak(
      src,
      `update app.entry_lines set amount = amount - 1 where entry_id = (select entry_id from app.entry_lines where space_id = $1 and role = 'main' order by entry_id limit 1) and role = 'main'`,
      [ctxN.spaceId],
    ).catch(() => undefined);
  });
});

describe('penolakan', () => {
  it('anggota yang akunnya sudah dihapus dari produksi: akun terhapus tidak hidup lagi', async () => {
    await rusak(h.admin, `delete from auth.recovery_codes where user_id = $1`, [F.id]);
    await rusak(h.admin, `delete from auth."user" where id = $1`, [F.id]);
    const gone = await h.admin.query('select 1 from auth."user" where id = $1', [F.id]);
    expect(gone.rowCount).toBe(0);
    const r = run(['--rumah', hidA, '--terapkan', '--ketik', hidA, '--simpan', sandbox]);
    expect(r.code).toBe(3);
    expect(r.out).toContain('sudah dihapus');
  });

  it('ruang arsip ditolak', async () => {
    const before = await fingerprint(h.admin, hidB);
    await rusak(
      h.admin,
      `update app.spaces set closed_at = now(), closed_reason = 'left' where household_id = $1 and kind = 'shared'`,
      [hidB],
    );
    await rusak(
      src,
      `update app.spaces set closed_at = now(), closed_reason = 'left' where household_id = $1 and kind = 'shared'`,
      [hidB],
    );
    const r = run(['--rumah', hidB]);
    expect(r.code).toBe(3);
    expect(r.out).toContain('arsip');
    await rusak(
      h.admin,
      `update app.spaces set closed_at = null, closed_reason = null where household_id = $1`,
      [hidB],
    );
    await rusak(
      src,
      `update app.spaces set closed_at = null, closed_reason = null where household_id = $1`,
      [hidB],
    );
    expect(await fingerprint(h.admin, hidB)).toBe(before);
  });

  it('ruang berfoto struk ditolak', async () => {
    if (!KEY) throw new Error('kunci uji null');
    const ctx = await ctxOf(P, 'pribadi');
    const { rows } = await h.admin.query<{ id: string }>(
      'select id from app.entries where space_id = $1 limit 1',
      [ctx.spaceId],
    );
    await addEntryAttachment(ctx, { entryId: rows[0]?.id ?? '', bytes: PNG }, { key: KEY });
    const r = run(['--rumah', hidB]);
    expect(r.code).toBe(3);
    expect(r.out).toContain('foto struk');
  });
});

function readDirFirst(): string {
  const d = execFileSync('bash', ['-c', `cd ${sandbox} && ls -d */ | head -1`], {
    encoding: 'utf8',
  }).trim();
  return `${d}app.entries.tsv`;
}
