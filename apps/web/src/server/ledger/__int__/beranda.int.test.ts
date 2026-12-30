import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { PARTNER } from '../../auth/__int__/harness';
import { withUser } from '../../db';
import { loadBeranda } from '../beranda';
import { isSpaceNotFoundError } from '../errors';
import { amanHintsTx, listAccounts } from '../read';
import { resolveSpace } from '../space';
import { setBudget } from '../rencana';
import { createAccount, createEntry, type LedgerCtx } from '../write';
import { createLedgerHarness, resetLedger, seedPersonas, type Persona } from './harness';

/**
 * Jalur data Beranda nyata (page `[ruang]/beranda`): ruang di URL → `resolveSpace` → `loadBeranda`.
 * Bentuk VM yang dirangkai, dan data rute Bersama tanpa kanari Pribadi (Review Focus 4).
 */

const h = createLedgerHarness();

afterAll(async () => {
  await h.close();
});

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const KANARI_DESC = 'KANARI-BERANDA-PRIBADI-91c2';
const KANARI_DOMPET = 'KANARI-DOMPET-BERANDA';
const KANARI_RP = 6_543_217;

type BerandaCtx = LedgerCtx & { kind: 'personal' | 'shared' };

async function ctxOf(p: Persona, ruang: 'pribadi' | 'bersama'): Promise<BerandaCtx> {
  const { spaceId, kind } = await resolveSpace(h.pools, p.id, ruang);
  return { pools: h.pools, userId: p.id, spaceId, kind };
}

async function firstExpenseCategory(ctx: LedgerCtx): Promise<string> {
  const { rows } = await h.admin.query<{ id: string }>(
    `select id from app.categories
      where space_id = $1 and type = 'expense' and parent_id is null
      order by sort_order limit 1`,
    [ctx.spaceId],
  );
  const id = rows[0]?.id;
  if (!id) throw new Error('kategori awal tidak ada');
  return id;
}

async function wallet(
  ctx: LedgerCtx,
  name: string,
  openingBalance: number,
  pocket: 'operasional' | 'tabungan' = 'operasional',
): Promise<string> {
  const { accountId } = await createAccount(ctx, {
    clientId: randomUUID(),
    name,
    pocket,
    walletType: 'bank',
    openingBalance,
  });
  return accountId;
}

describe('loadBeranda (persona N)', () => {
  it('N baru, Farida belum bergabung: VM kosong, Undang pasangan hanya di Pribadi', async () => {
    await resetLedger(h);
    const { n } = await seedPersonas(h, { farida: 'diundang' });
    for (const ruang of ['pribadi', 'bersama'] as const) {
      const data = await loadBeranda(await ctxOf(n, ruang));
      expect(data).toEqual({
        // Gajian kosong (bootstrap_owner) = bulan kalender, tanpa tanda libur (S9).
        period: expect.objectContaining({ basis: 'kalender', holidaysKnown: true }) as unknown,
        safe: {
          operasional: 0,
          billsUntilEom: 0,
          budgetWajibRemaining: 0,
          aman: 0,
          until: expect.stringMatching(ISO_DATE) as string,
          daysLeft: expect.any(Number) as number,
          perDay: 0,
          status: 'aman',
          reason: null,
          hasObligations: false,
          // Tergantung tanggal jalan tes (umur periode < 7 hari): bentuknya saja yang dijaga.
          hints: expect.any(Array) as unknown,
        },
        billsDue: { items: [], hasBills: false },
        budgetsNear: { items: [], hasBudgets: false },
        debts: null,
        reminders: [],
        remindersHidden: 0,
        today: { hasExpense: false, noSpendMarked: false },
        hasOperasional: false,
        hasExpense: false,
        recent: [],
        invite: ruang === 'pribadi',
        bersama:
          ruang === 'pribadi'
            ? null
            : {
                members: 1,
                isOwner: true,
                empty: true,
                // Solo: feed, Kontribusi, dan anggota lain tidak dimuat (S8).
                partner: null,
                activity: null,
                contributions: null,
                pendingInvite: {
                  email: PARTNER,
                  expiresOn: expect.stringMatching(ISO_DATE) as string,
                },
              },
      });
    }
    // Dompet tabungan saja bukan dompet operasional (checklist dan kartu B3 tetap).
    const pribadi = await ctxOf(n, 'pribadi');
    await wallet(pribadi, 'Tabungan', 500_000, 'tabungan');
    expect((await loadBeranda(pribadi)).hasOperasional).toBe(false);
    // Dompet yang sudah dimuat untuk request yang sama dipakai ulang (layout + page).
    const loaded = await listAccounts(pribadi);
    const given = await loadBeranda(pribadi, {
      accounts: Promise.resolve(loaded.map((x) => ({ ...x, pocket: 'operasional' as const }))),
    });
    expect(given.hasOperasional).toBe(true);
  });

  describe('N dan F bergabung', () => {
    let n: Persona;
    let f: Persona;

    beforeEach(async () => {
      await resetLedger(h);
      const ps = await seedPersonas(h, { farida: 'bergabung' });
      n = ps.n;
      if (!ps.f) throw new Error('Farida tidak ada');
      f = ps.f;
    });

    it('Pribadi: VM terisi; Bersama: tanpa kanari Pribadi; Undang pasangan hilang', async () => {
      const pribadi = await ctxOf(n, 'pribadi');
      const kAcc = await wallet(pribadi, KANARI_DOMPET, 20_000_000);
      const { entryId } = await createEntry(pribadi, {
        clientId: randomUUID(),
        accountId: kAcc,
        kind: 'expense',
        amount: KANARI_RP,
        categoryId: await firstExpenseCategory(pribadi),
        description: KANARI_DESC,
      });
      const bersama = await ctxOf(n, 'bersama');
      await wallet(bersama, 'Kas Rumah', 1_000_000);

      const p = await loadBeranda(pribadi);
      expect(p.hasOperasional).toBe(true);
      expect(p.hasExpense).toBe(true);
      expect(p.today).toEqual({ hasExpense: true, noSpendMarked: false });
      expect(p.safe.operasional).toBe(20_000_000 - KANARI_RP);
      expect(p.safe.aman).toBe(20_000_000 - KANARI_RP);
      expect(p.recent.map((e) => e.id)).toContain(entryId);
      expect(p.recent.find((e) => e.id === entryId)).toMatchObject({
        kind: 'expense',
        amount: KANARI_RP,
        description: KANARI_DESC,
        accountName: KANARI_DOMPET,
      });
      expect(p.recent.length).toBeLessThanOrEqual(5);
      expect(p.invite).toBe(false);
      expect(p.bersama).toBeNull();
      // Pribadi tidak pernah memuat feed atau Kontribusi Bersama (S8).
      expect(JSON.stringify(p)).not.toMatch(/activity|contributions|partner/);

      const b = await loadBeranda(bersama);
      expect(b).toMatchObject({
        hasOperasional: true,
        hasExpense: false,
        today: { hasExpense: false, noSpendMarked: false },
        safe: { operasional: 1_000_000, aman: 1_000_000 },
        invite: false,
        // Dua anggota: tidak solo, tidak kosong, tanpa data undangan.
        bersama: { members: 2, isOwner: true, empty: false },
      });
      expect(b.bersama).not.toHaveProperty('pendingInvite');
      // Saldo awal bukan pengeluaran dan bukan "mencatat hari ini".
      expect(b.recent.map((e) => e.kind)).toEqual(['opening_balance']);

      // Data page Bersama (yang diserialisasi ke payload RSC) tanpa jejak Pribadi.
      const blob = JSON.stringify(b);
      for (const kanari of [
        KANARI_DESC,
        KANARI_DOMPET,
        String(KANARI_RP),
        kAcc,
        entryId,
        pribadi.spaceId,
      ]) {
        expect(blob).not.toContain(kanari);
      }

      // Farida (anggota, bukan pemilik) tidak pernah melihat Undang pasangan.
      expect((await loadBeranda(await ctxOf(f, 'bersama'))).invite).toBe(false);

      // Bila keanggotaan ruang dicabut di tengah request (sesudah resolveSpace), loadBeranda
      // melempar DK404 space_not_found yang dikenali isSpaceNotFoundError (page → 404).
      const err = await loadBeranda({ ...pribadi, userId: f.id }).catch((e: unknown) => e);
      expect(isSpaceNotFoundError(err)).toBe(true);
    });

    it('Bersama dua anggota kosong: empty tanpa ajakan; bukan pemilik: isOwner false', async () => {
      // Dua anggota: feed kosong (bukan null) dan Kontribusi semua nol (S8, isinya di
      // bersama.int.test); anggota lain dari roster.
      const s8 = (partner: { name: string; initial: string }) => ({
        partner,
        activity: [],
        contributions: expect.objectContaining({ allZero: true }) as unknown,
      });
      const bn = await loadBeranda(await ctxOf(n, 'bersama'));
      expect(bn.bersama).toEqual({
        members: 2,
        isOwner: true,
        empty: true,
        ...s8({ name: 'Farida', initial: 'F' }),
      });
      const bf = await loadBeranda(await ctxOf(f, 'bersama'));
      expect(bf.bersama).toEqual({
        members: 2,
        isOwner: false,
        empty: true,
        ...s8({ name: 'Novanda', initial: 'N' }),
      });
      // Farida tidak pernah menerima data undangan, bukan hanya `null` (S8-O2).
      expect(bf.bersama).not.toHaveProperty('pendingInvite');
      expect(bf.invite).toBe(false);
    });
  });

  describe('Bersama solo (Farida belum bergabung)', () => {
    it('satu anggota: pemilik menerima undangan menunggu; empty mengikuti dompet operasional dan entri', async () => {
      await resetLedger(h);
      const { n } = await seedPersonas(h, { farida: 'diundang' });
      const bersama = await ctxOf(n, 'bersama');

      const kosong = await loadBeranda(bersama);
      expect(kosong.bersama).toMatchObject({ members: 1, isOwner: true, empty: true });
      expect(kosong.bersama?.pendingInvite).toEqual({
        email: PARTNER,
        expiresOn: expect.stringMatching(ISO_DATE) as string,
      });

      // Dompet tabungan saja: bukan operasional, tetapi saldo awal = entri hidup, jadi tidak kosong.
      await wallet(bersama, 'Tabungan Rumah', 100_000, 'tabungan');
      expect((await loadBeranda(bersama)).bersama).toMatchObject({ members: 1, empty: false });
    });

    it('dompet operasional membuat tidak kosong; tanpa undangan: pendingInvite null', async () => {
      await resetLedger(h);
      const { n } = await seedPersonas(h, { farida: 'tidak_ada' });
      const bersama = await ctxOf(n, 'bersama');
      expect((await loadBeranda(bersama)).bersama).toEqual({
        members: 1,
        isOwner: true,
        empty: true,
        pendingInvite: null,
        partner: null,
        activity: null,
        contributions: null,
      });
      await wallet(bersama, 'Kas Rumah', 0);
      expect((await loadBeranda(bersama)).bersama).toMatchObject({
        members: 1,
        empty: false,
        pendingInvite: null,
      });
    });

    it('undangan dicabut: tidak lagi menunggu', async () => {
      await resetLedger(h);
      const { n } = await seedPersonas(h, { farida: 'diundang' });
      const { rows } = await h.admin.query<{ id: string }>(
        'select id from app.invitations where used_at is null and revoked_at is null',
      );
      const id = rows[0]?.id;
      if (!id) throw new Error('undangan tidak ada');
      await withUser(h.pools.app, n.id, (c) =>
        c.query('select api.revoke_invitation(p_invitation_id => $1)', [id]),
      );
      expect((await loadBeranda(await ctxOf(n, 'bersama'))).bersama?.pendingInvite).toBeNull();
    });
  });

  describe('catatan kartu Aman sekitar gajian (AK-01, AK-03)', () => {
    async function today(): Promise<string> {
      const { rows } = await h.admin.query<{ d: string }>('select app.today()::text as d');
      return rows[0]?.d ?? '';
    }
    const monthOf = (iso: string, delta: number): string => {
      const d = new Date(`${iso.slice(0, 7)}-01T00:00:00Z`);
      d.setUTCMonth(d.getUTCMonth() + delta);
      return d.toISOString().slice(0, 10);
    };
    const hintsOf = (ctx: LedgerCtx, from: string, labelMonth: string) =>
      withUser(h.pools.app, ctx.userId, (c) => amanHintsTx(c, ctx, { from, labelMonth }));

    it('anggaran wajib periode lalu ada, periode ini belum: no_budget; setelah diisi hilang', async () => {
      await resetLedger(h);
      const { n } = await seedPersonas(h, { farida: 'diundang' });
      const ctx = await ctxOf(n, 'pribadi');
      const t = await today();
      const label = monthOf(t, 0);
      const cat = await firstExpenseCategory(ctx);
      const longAgo = monthOf(t, -3);
      expect(await hintsOf(ctx, longAgo, label)).not.toContainEqual({ kind: 'no_budget' });
      await setBudget(ctx, {
        categoryId: cat,
        month: monthOf(t, -1).slice(0, 7),
        amount: 500_000,
        wajib: true,
      });
      expect(await hintsOf(ctx, longAgo, label)).toContainEqual({ kind: 'no_budget' });
      await setBudget(ctx, {
        categoryId: cat,
        month: label.slice(0, 7),
        amount: 600_000,
        wajib: true,
      });
      expect(await hintsOf(ctx, longAgo, label)).not.toContainEqual({ kind: 'no_budget' });
    });

    it('anggaran periode lalu tidak wajib: tanpa no_budget', async () => {
      await resetLedger(h);
      const { n } = await seedPersonas(h, { farida: 'diundang' });
      const ctx = await ctxOf(n, 'pribadi');
      const t = await today();
      await setBudget(ctx, {
        categoryId: await firstExpenseCategory(ctx),
        month: monthOf(t, -1).slice(0, 7),
        amount: 500_000,
        wajib: false,
      });
      expect(await hintsOf(ctx, monthOf(t, -3), monthOf(t, 0))).toEqual([]);
    });

    it('periode < 7 hari tanpa pemasukan: no_income; ada pemasukan atau periode lama: tidak', async () => {
      await resetLedger(h);
      const { n } = await seedPersonas(h, { farida: 'diundang' });
      const ctx = await ctxOf(n, 'pribadi');
      const t = await today();
      const label = monthOf(t, 0);
      expect(await hintsOf(ctx, t, label)).toEqual([{ kind: 'no_income', days: 0 }]);
      const old = new Date(`${t}T00:00:00Z`);
      old.setUTCDate(old.getUTCDate() - 7);
      expect(await hintsOf(ctx, old.toISOString().slice(0, 10), label)).toEqual([]);
      const acc = await wallet(ctx, 'BCA', 1_000_000);
      const incomeCat = (
        await h.admin.query<{ id: string }>(
          `select id from app.categories where space_id = $1 and type = 'income' and parent_id is null
            order by sort_order limit 1`,
          [ctx.spaceId],
        )
      ).rows[0]?.id;
      if (!incomeCat) throw new Error('kategori pemasukan tidak ada');
      await createEntry(ctx, {
        clientId: randomUUID(),
        accountId: acc,
        kind: 'income',
        amount: 5_000_000,
        categoryId: incomeCat,
        description: 'Gaji',
      });
      expect(await hintsOf(ctx, t, label)).toEqual([]);
    });
  });
});
