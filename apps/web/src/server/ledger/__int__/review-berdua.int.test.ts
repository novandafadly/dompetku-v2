import { randomUUID } from 'node:crypto';
import { addDays, addMonths } from '@dompetku/domain';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { loadBeranda } from '../beranda';
import { toLedgerError } from '../errors';
import { loadLaporan } from '../laporan';
import { approveAgreement, loadReviewPage, proposeAgreement } from '../review-berdua';
import { resolveSpace } from '../space';
import { createAccount, createSpaceTransfer, type LedgerCtx } from '../write';
import { createLedgerHarness, resetLedger, seedPersonas, type Persona } from './harness';

/**
 * Review berdua (0170) lewat lapisan server: bentuk data, persetujuan dua akun, ajakan, dan angka
 * Laporan. Rumus dan tepi tanggal diuji pgTAP 70; tanggal di sini relatif terhadap hari ini server.
 */
const h = createLedgerHarness();

afterAll(async () => {
  await h.close();
});

type Ctx = LedgerCtx & { kind: 'personal' | 'shared' };

async function ctxOf(p: Persona, ruang: 'pribadi' | 'bersama'): Promise<Ctx> {
  const { spaceId, kind } = await resolveSpace(h.pools, p.id, ruang);
  return { pools: h.pools, userId: p.id, spaceId, kind };
}

const wallet = async (ctx: LedgerCtx, name: string, openingBalance = 0) =>
  (
    await createAccount(ctx, {
      clientId: randomUUID(),
      name,
      pocket: 'operasional',
      walletType: 'bank',
      openingBalance,
    })
  ).accountId;

const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return 'ok';
  } catch (e) {
    return toLedgerError(e)?.code ?? 'lain';
  }
};

/** Label periode gajian berjalan (`YYYY-MM`), awalnya, dan akhir periode sebelumnya. */
async function periods(spaceId: string) {
  const { rows } = await h.admin.query<{ label: string; starts: string; today: string }>(
    `select p.label_month::text as label, p.starts_on::text as starts, app.today()::text as today
       from app.pay_period($1, app.today()) p`,
    [spaceId],
  );
  const r = rows[0];
  if (!r) throw new Error('periode kosong');
  return {
    current: r.label.slice(0, 7),
    starts: r.starts,
    today: r.today,
  };
}

describe('Review berdua (0170)', () => {
  let n: Persona;
  let f: Persona;
  let nBersama: Ctx;
  let fBersama: Ctx;
  let nPribadi: Ctx;

  beforeEach(async () => {
    await resetLedger(h);
    const ps = await seedPersonas(h, { farida: 'bergabung' });
    if (!ps.f) throw new Error('persona kurang');
    n = ps.n;
    f = ps.f;
    nBersama = await ctxOf(n, 'bersama');
    fBersama = await ctxOf(f, 'bersama');
    nPribadi = await ctxOf(n, 'pribadi');
  });

  async function depositPreviousPeriod(amount: number) {
    const { current, starts } = await periods(nBersama.spaceId);
    const inPrevious = addDays(starts, -1);
    // Keduanya sudah bergabung sebelum periode yang baru selesai berakhir.
    await h.admin.query(
      `update app.space_members set joined_at = now() - interval '90 days' where space_id = $1`,
      [nBersama.spaceId],
    );
    const from = await wallet(nPribadi, 'Kas N', 10_000_000);
    const to = await wallet(nBersama, 'Rekening Bersama');
    await h.admin.query(`update app.accounts set opened_on = $1::date`, [addDays(starts, -90)]);
    await createSpaceTransfer(nPribadi, {
      clientId: randomUUID(),
      fromAccountId: from,
      toSpaceId: nBersama.spaceId,
      toAccountId: to,
      amount,
      fee: 0,
      occurredOn: inPrevious,
      allowNegative: false,
    });
    return { current, previous: addMonths(current, -1), to };
  }

  const proposal = async (ctx: Ctx, a: number, b: number) => {
    const { current } = await periods(ctx.spaceId);
    return {
      labelMonth: `${current}-01`,
      parts: [
        { userId: n.id, amount: a },
        { userId: f.id, amount: b },
      ],
      note: 'Belanja naik',
      expectedOpen: null,
      expectedAgreed: null,
    };
  };

  it('Pribadi dan Bersama solo tetap Review bulanan', async () => {
    expect((await loadReviewPage(nPribadi)).kind).toBe('biasa');
    await resetLedger(h);
    const solo = await seedPersonas(h, { farida: 'tidak_ada' });
    expect((await loadReviewPage(await ctxOf(solo.n, 'bersama'))).kind).toBe('biasa');
  });

  it('berdua: bawaan periode yang baru selesai, angka sama untuk keduanya, Laporan cocok', async () => {
    const { previous } = await depositPreviousPeriod(3_000_000);
    const a = await loadReviewPage(nBersama);
    const b = await loadReviewPage(fBersama);
    if (a.kind !== 'berdua' || b.kind !== 'berdua') throw new Error('harus berdua');
    expect(a.data.review.period.labelMonth).toBe(`${previous}-01`);
    expect(a.data.money).toMatchObject({ closing: 3_000_000, change: 3_000_000, spending: 0 });
    expect(a.data.money.members.map((m) => m.setoran).sort()).toEqual([0, 3_000_000]);
    expect(b.data.money.closing).toBe(a.data.money.closing);
    expect(b.data.money.members.find((m) => m.isMe)?.userId).toBe(f.id);
    // Isi awal formulir = setoran nyata periode yang baru selesai (0 = kosong).
    expect(a.data.next.members.find((m) => m.userId === n.id)?.prefill).toBe(3_000_000);
    expect(a.data.next.members.find((m) => m.userId === f.id)?.prefill).toBeNull();
    const laporan = await loadLaporan(nBersama, { label: previous });
    expect(laporan.uangBersama).toBe(3_000_000);
    expect((await loadLaporan(nPribadi, { label: previous })).uangBersama).toBeUndefined();
  });

  it('usulan berlaku sesudah pasangan setuju; pengaju tidak bisa; versi basi ditolak', async () => {
    await depositPreviousPeriod(3_000_000);
    await proposeAgreement(nBersama, await proposal(nBersama, 3_000_000, 2_000_000));
    const view = await loadReviewPage(fBersama);
    if (view.kind !== 'berdua' || view.data.next.open === null) throw new Error('usulan hilang');
    const openId = view.data.next.open.id;
    expect(view.data.next.open.mine).toBe(false);
    expect(await code(approveAgreement(nBersama, { agreementId: openId }))).toBe(
      'agreement_own_proposal',
    );
    // Usulan kedua tanpa melihat usulan pertama = bentrok, tanpa efek.
    expect(
      await code(proposeAgreement(fBersama, await proposal(fBersama, 1_000_000, 1_000_000))),
    ).toBe('agreement_changed');
    await approveAgreement(fBersama, { agreementId: openId });

    const after = await loadReviewPage(nBersama);
    if (after.kind !== 'berdua') throw new Error('harus berdua');
    expect(after.data.next.agreed?.id).toBe(openId);
    expect(after.data.next.open).toBeNull();
    expect(after.data.next.myRemaining).toBe(3_000_000);

    const kartu = (await loadBeranda(fBersama)).bersama;
    expect(kartu?.agreement).toMatchObject({ myRemaining: 2_000_000 });
    expect(kartu?.agreement?.parts[n.id]).toBe(3_000_000);
    expect(kartu?.review).toBeUndefined();
  });

  it('ajakan: Bersama mendapat periode, Pribadi hanya penanda, tanpa nominal', async () => {
    const { previous } = await depositPreviousPeriod(3_000_000);
    const { starts, today } = await periods(nBersama.spaceId);
    const open = today < addDays(starts, 10);
    const bersama = (await loadBeranda(nBersama)).bersama;
    expect(bersama?.review?.ready ?? false).toBe(open);
    const pribadi = await loadBeranda(nPribadi);
    expect(pribadi.reviewReady ?? null).toBe(open ? `${previous}-01` : null);
  });
});
