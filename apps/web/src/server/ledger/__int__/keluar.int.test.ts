import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { withUser } from '../../db';
import { exportArsipCsv, getArsipDetail } from '../arsip';
import {
  ackSeparationNotice,
  getLeaveOverview,
  leaveShared,
  listArchives,
  listSeparationNotices,
  removePartner,
} from '../keluar';
import { resolveSpace } from '../space';
import {
  createLedgerHarness,
  resetLedger,
  seedPersonas,
  spaceIdOf,
  type Persona,
  type Personas,
} from './harness';

// `background` di keluar.ts mengirim surat lewat authService (butuh env penuh): di tes cukup dicatat.
vi.mock('../../auth/next', () => ({
  authService: () => ({ sendSeparationNotice: () => Promise.resolve() }),
}));

const h = createLedgerHarness();
afterAll(async () => {
  await h.close();
});

function must(p: Persona | null): Persona {
  if (!p) throw new Error('persona tidak ada');
  return p;
}

async function seedShared(userId: string, spaceId: string): Promise<{ account: string }> {
  return withUser(h.pools.app, userId, async (c) => {
    const a = await c.query<{ r: { account_id: string } }>(
      `select api.create_account($1, $2, 'Kas Rumah', 'operasional', 'bank', '2026-01-01', 5000000, null) as r`,
      [randomUUID(), spaceId],
    );
    const account = a.rows[0]?.r.account_id;
    if (!account) throw new Error('akun tidak dibuat');
    await c.query(
      `select api.create_entry($1, $2, $3, 'expense', 25000, null, '2026-01-02', 'RAHASIA-ARSIP')`,
      [randomUUID(), spaceId, account],
    );
    return { account };
  });
}

async function contentHash(spaceId: string): Promise<string> {
  const { rows } = await h.admin.query<{ h: string }>(
    `select md5(coalesce(string_agg(x, '|' order by x), '')) as h from (
       select e::text as x from app.entries e where e.space_id = $1
       union all select a::text from app.accounts a where a.space_id = $1
       union all select l::text from app.entry_lines l where l.space_id = $1) t`,
    [spaceId],
  );
  return rows[0]?.h ?? '';
}

describe('keluar dari Bersama (server)', () => {
  let ps: Personas;
  let n: Persona;
  let f: Persona;
  let shared: string;

  beforeEach(async () => {
    await resetLedger(h);
    ps = await seedPersonas(h, { farida: 'bergabung' });
    n = ps.n;
    f = must(ps.f);
    shared = await spaceIdOf(h, n.id, 'shared');
    await seedShared(n.id, shared);
  });

  it('ringkasan menyebut saldo dan pasangan', async () => {
    const o = await getLeaveOverview({ pools: h.pools, userId: f.id, spaceId: shared });
    expect(o.paired).toBe(true);
    expect(o.isOwner).toBe(false);
    expect(o.totalBalance).toBe(4975000);
    expect(o.partnerName).not.toBeNull();
  });

  it('F keluar: arsip untuk berdua, Bersama baru kosong, ruang lama tak bisa ditulis', async () => {
    const before = await contentHash(shared);
    const r = await leaveShared({ pools: h.pools, userId: f.id, spaceId: shared });
    expect(r.status).toBe('separated');
    expect(r.archiveSpaceId).toBe(shared);
    expect(await contentHash(shared)).toBe(before);

    const nNew = await resolveSpace(h.pools, n.id, 'bersama');
    const fNew = await resolveSpace(h.pools, f.id, 'bersama');
    expect(nNew.spaceId).not.toBe(shared);
    expect(fNew.spaceId).not.toBe(shared);
    expect(nNew.spaceId).not.toBe(fNew.spaceId);

    const [aN, aF] = await Promise.all([
      listArchives({ pools: h.pools, userId: n.id }),
      listArchives({ pools: h.pools, userId: f.id }),
    ]);
    expect(aN.map((a) => a.spaceId)).toEqual([shared]);
    expect(aF.map((a) => a.spaceId)).toEqual([shared]);

    // Tulis ke arsip ditolak (space_archived), isi sama.
    await expect(
      withUser(h.pools.app, n.id, (c) =>
        c.query(`select api.create_entry($1, $2, $3, 'expense', 1000, null, '2026-02-01')`, [
          randomUUID(),
          shared,
          randomUUID(),
        ]),
      ),
    ).rejects.toBeTruthy();
    expect(await contentHash(shared)).toBe(before);

    // Baca dan ekspor arsip: keduanya bisa; orang lain / ruang hidup = null.
    const d = await getArsipDetail({ pools: h.pools, userId: f.id }, shared);
    expect(d?.total).toBe(4975000);
    expect(d?.recent.length).toBeGreaterThan(0);
    expect(await exportArsipCsv({ pools: h.pools, userId: n.id }, shared)).not.toBeNull();
    expect(await getArsipDetail({ pools: h.pools, userId: n.id }, nNew.spaceId)).toBeNull();
    expect(await getArsipDetail({ pools: h.pools, userId: n.id }, 'bukan-uuid')).toBeNull();

    // Catatan di Bersama baru N tak terlihat F, dan sebaliknya.
    await seedShared(n.id, nNew.spaceId);
    const lihat = await withUser(h.pools.app, f.id, (c) =>
      c.query('select count(*)::int as k from app.accounts where space_id = $1', [nNew.spaceId]),
    );
    expect(lihat.rows[0]).toEqual({ k: 0 });

    // Pemberitahuan hanya untuk N (yang tidak menekan), dan bisa ditutup.
    expect(await listSeparationNotices({ pools: h.pools, userId: f.id })).toHaveLength(0);
    const notes = await listSeparationNotices({ pools: h.pools, userId: n.id });
    expect(notes).toHaveLength(1);
    const first = notes[0];
    if (!first) throw new Error('tanpa pemberitahuan');
    await ackSeparationNotice({ pools: h.pools, userId: n.id }, first.id);
    expect(await listSeparationNotices({ pools: h.pools, userId: n.id })).toHaveLength(0);
  });

  it('pemilik mengeluarkan pasangan: hasil sama', async () => {
    const r = await removePartner({ pools: h.pools, userId: n.id, spaceId: shared });
    expect(r.status).toBe('separated');
    expect((await listArchives({ pools: h.pools, userId: f.id })).map((a) => a.reason)).toEqual([
      'removed',
    ]);
  });

  it('dua orang menekan bersamaan: tepat satu arsip', async () => {
    const results = await Promise.allSettled([
      leaveShared({ pools: h.pools, userId: n.id, spaceId: shared }),
      leaveShared({ pools: h.pools, userId: f.id, spaceId: shared }),
    ]);
    const statuses = results.map((r) => (r.status === 'fulfilled' ? r.value.status : 'galat'));
    expect(statuses.filter((s) => s === 'separated')).toHaveLength(1);
    const { rows } = await h.admin.query<{ k: number }>(
      `select count(*)::int as k from app.spaces where kind = 'shared' and closed_at is not null`,
    );
    expect(rows[0]?.k).toBe(1);
    const { rows: open } = await h.admin.query<{ k: number }>(
      `select count(*)::int as k from app.spaces where kind = 'shared' and closed_at is null`,
    );
    expect(open[0]?.k).toBe(2);
  });

  it('keluar bersamaan dengan mencatat: isi arsip konsisten dan tidak ada tulis ke ruang tertutup', async () => {
    const acc = (
      await h.admin.query<{ id: string }>(
        'select id from app.accounts where space_id = $1 limit 1',
        [shared],
      )
    ).rows[0]?.id;
    if (!acc) throw new Error('tanpa akun');
    const [leave, write] = await Promise.allSettled([
      leaveShared({ pools: h.pools, userId: f.id, spaceId: shared }),
      withUser(h.pools.app, n.id, (c) =>
        c.query(`select api.create_entry($1, $2, $3, 'expense', 2000, null, '2026-02-03')`, [
          randomUUID(),
          shared,
          acc,
        ]),
      ),
    ]);
    expect(leave.status).toBe('fulfilled');
    // Entri yang lolos tercatat sebelum ruang ditutup; yang kalah ditolak. Setelahnya isi tidak berubah.
    const h1 = await contentHash(shared);
    await new Promise((r) => setTimeout(r, 50));
    expect(await contentHash(shared)).toBe(h1);
    expect(['fulfilled', 'rejected']).toContain(write.status);
  });

  it('hapus akun membekukan Bersama; dibatalkan, arsip tetap arsip dan Bersama baru dipakai', async () => {
    const before = await contentHash(shared);
    await withUser(h.pools.app, f.id, (c) => c.query('select api.request_account_deletion()'));
    const archives = await listArchives({ pools: h.pools, userId: n.id });
    expect(archives.map((a) => [a.spaceId, a.reason])).toEqual([[shared, 'account_deletion']]);
    const baru = await resolveSpace(h.pools, n.id, 'bersama');
    expect(baru.spaceId).not.toBe(shared);
    await withUser(h.pools.app, f.id, (c) => c.query('select api.cancel_account_deletion()'));
    const sesudah = await listArchives({ pools: h.pools, userId: f.id });
    expect(sesudah.map((a) => a.spaceId)).toEqual([shared]);
    expect((await resolveSpace(h.pools, f.id, 'bersama')).spaceId).not.toBe(shared);
    expect(await contentHash(shared)).toBe(before);
  });

  it('anggaran disimpan bersamaan dengan keluar: tidak ada tulis lolos ke arsip (kunci baris ruang)', async () => {
    const cat = (
      await h.admin.query<{ id: string }>(
        `select id from app.categories where space_id = $1 and type = 'expense' and is_root and archived_at is null limit 1`,
        [shared],
      )
    ).rows[0]?.id;
    if (!cat) throw new Error('tanpa kategori');
    const setBudget = (
      c: { query: (q: string, v: unknown[]) => Promise<unknown> },
      amount: number,
    ) =>
      c.query(
        `select api.set_budget(p_space_id => $1, p_category_id => $2, p_month => '2026-12-01'::date, p_amount => $3::bigint)`,
        [shared, cat, amount],
      );
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    // Urutan 1: keluar belum commit, penulisan pasangan harus menunggu lalu ditolak.
    await withUser(h.pools.app, n.id, (c) => setBudget(c, 750000));
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const st = { leaving: false };
    const leave = withUser(h.pools.app, f.id, async (c) => {
      await c.query('select api.leave_shared($1)', [shared]);
      st.leaving = true;
      await gate;
    });
    while (!st.leaving) await sleep(10);
    const write = withUser(h.pools.app, n.id, (c) => setBudget(c, 111111)).then(
      () => 'ok',
      (e: unknown) => (e instanceof Error ? e.message : 'galat'),
    );
    await sleep(300);
    release();
    await leave;
    expect(await write).toContain('space_archived');
    const { rows } = await h.admin.query<{ amount: string }>(
      'select amount::text from app.budgets where space_id = $1 and category_id = $2',
      [shared, cat],
    );
    expect(rows.map((r) => r.amount)).toEqual(['750000']);
  });
  describe('hapus akun bersamaan dengan bergabung ke pasangan (kunci user_cap)', () => {
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const deletion = (c: { query: (q: string) => Promise<unknown> }) =>
      c.query('select api.request_account_deletion()');

    /** N dan F masing-masing punya Bersama sendiri; N mengundang F lewat tautan untuk akun yang ada. */
    async function seedJoinable(inviter: Persona, recipient: Persona): Promise<Buffer> {
      await leaveShared({ pools: h.pools, userId: f.id, spaceId: shared });
      await h.admin.query(`update app.settings set value = '20' where key = 'max_accounts'`);
      const hash = createHash('sha256').update(randomUUID()).digest();
      await withUser(h.pools.app, inviter.id, (c) =>
        c.query('select api.create_invitation(p_email => $1, p_token_hash => $2)', [
          recipient.email,
          hash,
        ]),
      );
      return hash;
    }

    /** `first` ditahan belum commit; `second` dimulai sesudahnya dan harus menunggu kunci. */
    async function race(
      first: (c: Parameters<Parameters<typeof withUser>[2]>[0]) => Promise<unknown>,
      firstUser: string,
      second: (c: Parameters<Parameters<typeof withUser>[2]>[0]) => Promise<unknown>,
      secondUser: string,
    ): Promise<string> {
      let release: () => void = () => undefined;
      const gate = new Promise<void>((r) => {
        release = r;
      });
      const st = { held: false };
      const a = withUser(h.pools.app, firstUser, async (c) => {
        await first(c);
        st.held = true;
        await gate;
      });
      while (!st.held) await sleep(10);
      const b = withUser(h.pools.app, secondUser, second).then(
        () => 'ok',
        (e: unknown) => (e instanceof Error ? e.message : 'galat'),
      );
      await sleep(300);
      release();
      await a;
      return b;
    }

    async function pairedWithClosing(): Promise<number> {
      const { rows } = await h.admin.query<{ k: number }>(
        `select count(*)::int as k from app.spaces s
          where s.kind = 'shared' and s.closed_at is null
            and (select count(*) from app.space_members m where m.space_id = s.id) = 2
            and exists (select 1 from app.space_members m join app.account_closures c on c.user_id = m.user_id
                         where m.space_id = s.id and c.cancelled_at is null)`,
      );
      return rows[0]?.k ?? -1;
    }

    const join = (hash: Buffer) => (c: { query: (q: string, v: unknown[]) => Promise<unknown> }) =>
      c.query('select api.join_partner($1::bytea)', [hash]);

    it('bergabung belum commit, pengundang minta hapus akun: tidak ada Bersama berdua berisi akun yang dihapus', async () => {
      const hash = await seedJoinable(f, n);
      const hasil = await race(join(hash), n.id, deletion, f.id);
      expect(hasil).toBe('ok');
      expect(await pairedWithClosing()).toBe(0);
    });

    it('bergabung belum commit, penerima minta hapus akun: sama', async () => {
      const hash = await seedJoinable(n, f);
      const hasil = await race(join(hash), f.id, deletion, f.id);
      expect(hasil).toBe('ok');
      expect(await pairedWithClosing()).toBe(0);
    });

    it('penerima minta hapus akun belum commit, lalu bergabung: ditolak invitation_not_found', async () => {
      const hash = await seedJoinable(n, f);
      const hasil = await race(deletion, f.id, join(hash), f.id);
      expect(hasil).toContain('invitation_not_found');
      expect(await pairedWithClosing()).toBe(0);
    });
  });
});
