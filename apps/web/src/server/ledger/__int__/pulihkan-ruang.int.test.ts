import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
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
let srcOpen = false;
afterAll(async () => {
  if (srcOpen) await src.end().catch(() => undefined);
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

/** "Cadangan terpulih": salinan penuh database uji sekarang (menggantikan salinan sebelumnya). */
async function snapshot(): Promise<void> {
  if (srcOpen) await src.end().catch(() => undefined);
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
  srcOpen = true;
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

  await snapshot();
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

describe('perbaikan review: undangan, tulisan telat, antrean dan persetujuan', () => {
  const PROD_URL = url(new URL(ADMIN_URL).pathname.slice(1));
  const seatOf = async (pool: pg.Pool, hid: string) =>
    (
      await pool.query<{ s: boolean }>(
        'select partner_seat_reserved as s from app.households where id = $1',
        [hid],
      )
    ).rows[0]?.s;

  it('undangan yang dicabut sesudah cadangan tidak hidup lagi, dan tempat yang dilepas tidak terpesan lagi', async () => {
    const hash = createHash('sha256').update(randomBytes(32)).digest();
    await withUser(h.pools.app, P.id, (c) =>
      c.query('select api.create_invitation(p_email => $1, p_token_hash => $2)', [
        'mitra@example.test',
        hash,
      ]),
    );
    // Tempat pasangan terpesan (undangan beta dua tempat) saat cadangan diambil.
    await rusak(h.admin, `update app.households set partner_seat_reserved = true where id = $1`, [
      hidB,
    ]);
    await snapshot();
    const inv = (
      await h.admin.query<{ id: string }>(
        'select id from app.invitations where household_id = $1 and revoked_at is null and used_at is null',
        [hidB],
      )
    ).rows[0]?.id;
    if (!inv) throw new Error('undangan terbuka tidak ada');
    await withUser(h.pools.app, P.id, (c) =>
      c.query('select api.revoke_invitation(p_invitation_id => $1)', [inv]),
    );
    // Sesudah cadangan, tempat itu dilepas.
    await rusak(h.admin, `update app.households set partner_seat_reserved = false where id = $1`, [
      hidB,
    ]);
    expect(await seatOf(src, hidB)).toBe(true);
    const spaceB = (await ctxOf(P, 'pribadi')).spaceId;
    await rusak(h.admin, `update app.accounts set name = 'RUSAK-B' where space_id = $1`, [spaceB]);

    const r = run(['--rumah', hidB, '--terapkan', '--ketik', hidB, '--simpan', sandbox]);
    expect(r.out).toContain('SELESAI');
    expect(r.code).toBe(0);
    const after = await h.admin.query<{ revoked: boolean }>(
      'select revoked_at is not null as revoked from app.invitations where id = $1',
      [inv],
    );
    expect(after.rows[0]?.revoked).toBe(true);
    expect(await seatOf(h.admin, hidB)).toBe(false);
    const name = await h.admin.query<{ n: string }>(
      'select name as n from app.accounts where space_id = $1 order by name',
      [spaceB],
    );
    expect(name.rows.map((x) => x.n)).not.toContain('RUSAK-B');
  });

  it('tulisan pengguna yang commit tepat sebelum kunci tabel tidak tertimpa: rollback, tulisan utuh', async () => {
    const spaceB = (await ctxOf(P, 'pribadi')).spaceId;
    await rusak(h.admin, `update app.accounts set name = 'RUSAK-C' where space_id = $1`, [spaceB]);
    const wrapper = resolve(sandbox, 'sisip-sebelum-kunci.sh');
    writeFileSync(
      wrapper,
      [
        '#!/usr/bin/env bash',
        'for a in "$@"; do',
        '  if [[ $a == -f ]]; then',
        '    psql -X -q -d "$INJECT_URL" -c "$INJECT_SQL" </dev/null',
        '    break',
        '  fi',
        'done',
        'exec psql -d "$INJECT_URL" "$@"',
      ].join('\n'),
    );
    const r = run(['--rumah', hidB, '--terapkan', '--ketik', hidB, '--simpan', sandbox], {
      DST_PSQL: `bash ${wrapper}`,
      INJECT_URL: PROD_URL,
      INJECT_SQL: `insert into app.contacts (space_id, name, created_by, updated_by) values ('${spaceB}', 'Kontak Telat', '${P.id}', '${P.id}')`,
    });
    expect(r.code).toBe(4);
    expect(r.out).toContain('produksi berubah sejak dibaca');
    const kontak = await h.admin.query('select 1 from app.contacts where name = $1', [
      'Kontak Telat',
    ]);
    expect(kontak.rowCount).toBe(1);
    const name = await h.admin.query<{ n: string }>(
      'select name as n from app.accounts where space_id = $1',
      [spaceB],
    );
    expect(name.rows.map((x) => x.n)).toContain('RUSAK-C'); // rollback penuh: produksi tidak berubah
    // Dibersihkan: cadangan memang tanpa kontak itu; pemulihan normal sesudahnya berhasil.
    await h.admin.query(`delete from app.contacts where name = 'Kontak Telat'`);
    const ok = run(['--rumah', hidB, '--terapkan', '--ketik', hidB, '--simpan', sandbox]);
    expect(ok.code).toBe(0);
  });

  it('antrean pengingat, permintaan harga, dan persetujuan/preferensi pengingat milik produksi menang', async () => {
    const spaceN = ctxN.spaceId;
    await rusak(
      h.admin,
      `insert into app.reminder_channel_prefs (user_id, channel, enabled, consented_at) values ($1, 'email', true, now())
         on conflict (user_id, channel) do update set enabled = true, consented_at = now(), revoked_at = null`,
      [N.id],
    );
    await rusak(
      h.admin,
      `insert into app.reminder_deliveries (user_id, space_id, channel, kind, bill_id, occurrence_id, due_on, local_date, deliver_after, expires_at, status)
         values ($1, $2, 'in_app', 'bill_h1', $3, $4, current_date, current_date, now(), now() + interval '1 day', 'queued')`,
      [N.id, spaceN, randomUUID(), randomUUID()],
    );
    await rusak(
      h.admin,
      `insert into app.price_refresh_requests (space_id, requested_by) values ($1, $2)`,
      [spaceN, N.id],
    );
    await rusak(
      h.admin,
      `insert into app.reminder_prefs (user_id, show_amounts) values ($1, true)
         on conflict (user_id) do update set show_amounts = true`,
      [N.id],
    );
    await snapshot();
    // Sesudah cadangan: persetujuan dicabut, pengingat terkirim, permintaan harga selesai, nominal disembunyikan.
    await rusak(
      h.admin,
      `update app.reminder_channel_prefs set enabled = false, revoked_at = now() where user_id = $1`,
      [N.id],
    );
    await rusak(
      h.admin,
      `update app.reminder_deliveries set status = 'delivered', delivered_at = now() where user_id = $1`,
      [N.id],
    );
    await rusak(
      h.admin,
      `update app.price_refresh_requests set processed_at = now() where space_id = $1`,
      [spaceN],
    );
    await rusak(h.admin, `update app.reminder_prefs set show_amounts = false where user_id = $1`, [
      N.id,
    ]);
    await rusak(h.admin, `update app.accounts set name = 'RUSAK-D' where space_id = $1`, [spaceN]);

    const r = run(['--rumah', hidA, '--terapkan', '--ketik', hidA, '--simpan', sandbox]);
    expect(r.out).toContain('SELESAI');
    expect(r.code).toBe(0);
    const q = async <T extends Record<string, unknown>>(sql: string): Promise<T | undefined> =>
      (await h.admin.query<T>(sql, [N.id])).rows[0];
    expect(
      (
        await q<{ e: boolean }>(
          `select enabled as e from app.reminder_channel_prefs where user_id = $1`,
        )
      )?.e,
    ).toBe(false);
    expect(
      (await q<{ s: string }>(`select status as s from app.reminder_deliveries where user_id = $1`))
        ?.s,
    ).toBe('delivered');
    expect(
      (
        await q<{ p: boolean }>(
          `select processed_at is not null as p from app.price_refresh_requests where requested_by = $1`,
        )
      )?.p,
    ).toBe(true);
    expect(
      (
        await q<{ a: boolean }>(
          `select show_amounts as a from app.reminder_prefs where user_id = $1`,
        )
      )?.a,
    ).toBe(false);
    const names = await h.admin.query<{ n: string }>(
      'select name as n from app.accounts where space_id = $1',
      [spaceN],
    );
    expect(names.rows.map((x) => x.n)).not.toContain('RUSAK-D');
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
