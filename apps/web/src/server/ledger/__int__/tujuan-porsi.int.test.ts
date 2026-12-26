import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { toLedgerError } from '../errors';
import { resolveSpace } from '../space';
import {
  createGoal,
  loadGoalForAccount,
  loadTujuan,
  previewGoalShares,
  setGoalShares,
  stopGoalShares,
} from '../tujuan';
import { createAccount, createSpaceTransfer, type LedgerCtx } from '../write';
import { createLedgerHarness, resetLedger, seedPersonas, type Persona } from './harness';

/**
 * Porsi setoran Tujuan Bersama (0164, PR 2): loader/aksi di atas `api.goal_shares`,
 * `preview_goal_shares`, `set_goal_shares`, `stop_goal_shares`. Rumus dan angka diuji pgTAP (61);
 * di sini: bentuk data ke klien, pasangan tanpa angka bulanan (privasi), pemanggil lebih dulu, versi
 * basi, tujuan di ruang lain, dan setoran sungguhan lewat transfer antar ruang.
 */

const h = createLedgerHarness();

afterAll(async () => {
  await h.close();
});

async function ctxOf(p: Persona, ruang: 'pribadi' | 'bersama'): Promise<LedgerCtx> {
  const { spaceId } = await resolveSpace(h.pools, p.id, ruang);
  return { pools: h.pools, userId: p.id, spaceId };
}

const wallet = async (
  ctx: LedgerCtx,
  name: string,
  pocket: 'operasional' | 'tabungan',
  openingBalance = 0,
) =>
  (
    await createAccount(ctx, {
      clientId: randomUUID(),
      name,
      pocket,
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

describe('Porsi setoran Tujuan Bersama (0164, PR 2)', () => {
  let n: Persona;
  let f: Persona;
  let nPribadi: LedgerCtx;
  let fPribadi: LedgerCtx;
  let nBersama: LedgerCtx;
  let fBersama: LedgerCtx;
  let tab: string;
  let goalId: string;

  const parts = (a: number, b: number) => [
    { userId: n.id, percent: a },
    { userId: f.id, percent: b },
  ];

  beforeEach(async () => {
    await resetLedger(h);
    const ps = await seedPersonas(h, { farida: 'bergabung' });
    if (!ps.f) throw new Error('persona kurang');
    n = ps.n;
    f = ps.f;
    nPribadi = await ctxOf(n, 'pribadi');
    fPribadi = await ctxOf(f, 'pribadi');
    nBersama = await ctxOf(n, 'bersama');
    fBersama = await ctxOf(f, 'bersama');
    tab = await wallet(nBersama, 'Tabungan Bersama', 'tabungan', 0);
    goalId = (
      await createGoal(nBersama, {
        clientId: randomUUID(),
        accountId: tab,
        name: 'Liburan',
        target: 20_000_000,
        targetOn: '2099-12-31',
      })
    ).goalId;
  });

  it('Bersama dua anggota: canShare, dua anggota (pemanggil lebih dulu), belum ada porsi', async () => {
    const a = await loadTujuan(nBersama);
    expect(a.canShare).toBe(true);
    expect(a.shares).toEqual({});
    expect(a.stoppedShares).toEqual([]);
    expect(a.members.map((m) => m.userId)).toEqual([n.id, f.id]);
    const b = await loadTujuan(fBersama);
    expect(b.members.map((m) => m.userId)).toEqual([f.id, n.id]);
  });

  it('Pribadi: tanpa fitur porsi (canShare false, tanpa anggota)', async () => {
    const t = await wallet(nPribadi, 'Tab Pribadi', 'tabungan', 0);
    await createGoal(nPribadi, {
      clientId: randomUUID(),
      accountId: t,
      name: 'X',
      target: 1_000_000,
    });
    const d = await loadTujuan(nPribadi);
    expect(d.canShare).toBe(false);
    expect(d.members).toEqual([]);
    expect(d.shares).toEqual({});
    expect((await loadGoalForAccount(nPribadi, t)).canShare).toBe(false);
  });

  it('simpan porsi: kedua anggota melihat total sama; pemanggil lebih dulu dan bernama "Kamu" di UI', async () => {
    const r = await setGoalShares(nBersama, {
      goalId,
      parts: parts(60, 40),
      expectedPlan: null,
      start: 'goal',
    });
    expect(r.changed).toBe(true);
    const a = (await loadTujuan(nBersama)).shares[goalId];
    const b = (await loadTujuan(fBersama)).shares[goalId];
    expect(a?.planId).toBe(r.planId);
    expect(a?.people[0]).toMatchObject({ userId: n.id, isYou: true, percent: 60 });
    expect(a?.people[1]).toMatchObject({ userId: f.id, isYou: false, percent: 40 });
    expect(b?.people[0]).toMatchObject({ userId: f.id, isYou: true, percent: 40 });
    expect(a?.people[0].shareAmount).toBe(12_000_000);
    expect(a?.people[1].shareAmount).toBe(8_000_000);
    expect(a?.sharedMoney).toBe(b?.sharedMoney);
    expect(a?.setByName).toBeTruthy();
    expect(a?.versionNo).toBe(1);
    expect(a?.previous).toBeNull();
  });

  it('angka bulanan pasangan tidak ada di data yang dikirim ke HP (null dari server)', async () => {
    await setGoalShares(nBersama, { goalId, parts: parts(50, 50), expectedPlan: null });
    for (const ctx of [nBersama, fBersama]) {
      const s = (await loadTujuan(ctx)).shares[goalId];
      expect(s?.people[0].needThisMonth).not.toBeNull();
      expect(s?.people[0].periodNet).not.toBeNull();
      expect(s?.people[0].periodRemaining).not.toBeNull();
      expect(s?.people[1].needThisMonth).toBeNull();
      expect(s?.people[1].periodNet).toBeNull();
      expect(s?.people[1].periodRemaining).toBeNull();
    }
    // Pratinjau: sama, pasangan null.
    const p = await previewGoalShares(nBersama, { goalId, parts: parts(30, 70) });
    expect(p.people[0].needThisMonth).not.toBeNull();
    expect(p.people[1].needThisMonth).toBeNull();
    expect(p.people[1].periodNet).toBeNull();
    expect(p.people[1].periodRemaining).toBeNull();
    // Detail dompet (loadGoalForAccount) memakai jalur yang sama.
    const d = (await loadGoalForAccount(fBersama, tab)).shares[goalId];
    expect(d?.people[1].needThisMonth).toBeNull();
  });

  it('ubah porsi: versi sebelumnya ikut; versi basi = goal_shares_changed tanpa efek', async () => {
    const first = await setGoalShares(nBersama, {
      goalId,
      parts: parts(60, 40),
      expectedPlan: null,
    });
    const second = await setGoalShares(fBersama, {
      goalId,
      parts: parts(50, 50),
      expectedPlan: first.planId,
    });
    const s = (await loadTujuan(nBersama)).shares[goalId];
    expect(s?.planId).toBe(second.planId);
    expect(s?.versionNo).toBe(2);
    expect(s?.previous?.map((p) => p.percent)).toEqual([60, 40]);
    // Penyimpan kedua dari versi lama.
    expect(
      await code(
        setGoalShares(nBersama, { goalId, parts: parts(70, 30), expectedPlan: first.planId }),
      ),
    ).toBe('goal_shares_changed');
    expect((await loadTujuan(nBersama)).shares[goalId]?.planId).toBe(second.planId);
    // Porsi sama = tidak berubah.
    const same = await setGoalShares(nBersama, {
      goalId,
      parts: parts(50, 50),
      expectedPlan: second.planId,
    });
    expect(same).toMatchObject({ changed: false, planId: second.planId });
  });

  it('hentikan: tujuan tercatat porsi dihentikan; atur lagi dengan mulai hari ini', async () => {
    const first = await setGoalShares(nBersama, {
      goalId,
      parts: parts(60, 40),
      expectedPlan: null,
    });
    expect(await code(stopGoalShares(fBersama, { goalId, expectedPlan: randomUUID() }))).toBe(
      'goal_shares_changed',
    );
    expect(await stopGoalShares(fBersama, { goalId, expectedPlan: first.planId })).toMatchObject({
      stopped: true,
    });
    const d = await loadTujuan(nBersama);
    expect(d.shares[goalId]).toBeUndefined();
    expect(d.stoppedShares).toEqual([goalId]);
    const again = await setGoalShares(nBersama, {
      goalId,
      parts: parts(50, 50),
      expectedPlan: null,
      start: 'today',
    });
    expect(again.changed).toBe(true);
    const e = await loadTujuan(nBersama);
    expect(e.stoppedShares).toEqual([]);
    expect(e.shares[goalId]?.startsOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('bagian tidak sah ditolak: total bukan 100, orang luar, persen di luar 0..100', async () => {
    expect(
      await code(setGoalShares(nBersama, { goalId, parts: parts(60, 50), expectedPlan: null })),
    ).toBe('invalid');
    expect(
      await code(
        previewGoalShares(nBersama, {
          goalId,
          parts: [
            { userId: n.id, percent: 50 },
            { userId: randomUUID(), percent: 50 },
          ],
        }),
      ),
    ).not.toBe('ok');
    expect(
      await code(setGoalShares(nBersama, { goalId, parts: parts(101, -1), expectedPlan: null })),
    ).not.toBe('ok');
  });

  it('tujuan wajib di ruang konteks: dari Pribadi, tujuan Bersama tidak tersentuh', async () => {
    for (const run of [
      () => setGoalShares(nPribadi, { goalId, parts: parts(50, 50), expectedPlan: null }),
      () => previewGoalShares(nPribadi, { goalId, parts: parts(50, 50) }),
      () => stopGoalShares(nPribadi, { goalId, expectedPlan: randomUUID() }),
    ]) {
      await expect(run()).rejects.toThrow();
    }
    // Pasangan di ruangnya sendiri juga tidak menyentuh (Pribadi Farida).
    await expect(
      setGoalShares(fPribadi, { goalId, parts: parts(50, 50), expectedPlan: null }),
    ).rejects.toThrow();
  });

  it('setoran sungguhan lewat transfer: setoran bersih, setor/diambil, dan uang bersama dari SQL', async () => {
    await setGoalShares(nBersama, { goalId, parts: parts(50, 50), expectedPlan: null });
    const kas = await wallet(nPribadi, 'Kas N', 'operasional', 5_000_000);
    await createSpaceTransfer(nPribadi, {
      clientId: randomUUID(),
      fromAccountId: kas,
      toSpaceId: nBersama.spaceId,
      toAccountId: tab,
      amount: 1_000_000,
      fee: 0,
      allowNegative: false,
    });
    const s = (await loadTujuan(nBersama)).shares[goalId];
    expect(s?.people[0]).toMatchObject({
      netDeposit: 1_000_000,
      totalIn: 1_000_000,
      totalOut: 0,
      shareAmount: 10_000_000,
    });
    expect(s?.people[1]).toMatchObject({ netDeposit: 0, totalIn: 0, totalOut: 0 });
    expect(s?.sharedMoney).toBe(0);
    const v = (await loadTujuan(fBersama)).shares[goalId];
    expect(v?.people[1]).toMatchObject({ userId: n.id, netDeposit: 1_000_000 });
  });
});
