import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { toLedgerError } from '../errors';
import { resolveSpace } from '../space';
import {
  archiveGoal,
  createGoal,
  loadGoalForAccount,
  loadTujuan,
  previewGoalShares,
  setGoalShares,
  stopGoalShares,
} from '../tujuan';
import {
  archiveAccount,
  createAccount,
  createSpaceTransfer,
  createTransfer,
  voidEntry,
  type LedgerCtx,
} from '../write';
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

  it('riwayat: sesudah berhenti lalu diatur lagi tidak ada "Sebelumnya"; ganti langsung memakai versi tepat sebelumnya', async () => {
    const p1 = await setGoalShares(nBersama, { goalId, parts: parts(50, 50), expectedPlan: null });
    const p2 = await setGoalShares(nBersama, {
      goalId,
      parts: parts(60, 40),
      expectedPlan: p1.planId,
    });
    expect((await loadTujuan(nBersama)).shares[goalId]?.previous?.map((x) => x.percent)).toEqual([
      50, 50,
    ]);
    await stopGoalShares(nBersama, { goalId, expectedPlan: p2.planId });
    await setGoalShares(nBersama, { goalId, parts: parts(70, 30), expectedPlan: null });
    const after = (await loadTujuan(nBersama)).shares[goalId];
    expect(after?.people[0].percent).toBe(70);
    expect(after?.previous).toBeNull();
    // Ganti lagi: yang sebelumnya = 70:30, bukan versi yang lebih lama.
    const cur = after?.planId ?? '';
    await setGoalShares(nBersama, { goalId, parts: parts(20, 80), expectedPlan: cur });
    expect((await loadTujuan(nBersama)).shares[goalId]?.previous?.map((x) => x.percent)).toEqual([
      70, 30,
    ]);
  });

  it('pratinjau: target dan "yang dibagi" (jumlah dua porsi) dari SQL; melewati target = 0', async () => {
    const p = await previewGoalShares(nBersama, { goalId, parts: parts(30, 70) });
    expect(p.target).toBe(20_000_000);
    expect(p.toShare).toBe(p.people[0].shareAmount + p.people[1].shareAmount);
    expect(p.toShare).toBe(20_000_000 - p.sharedMoney);
    const big = await wallet(nBersama, 'Dompet Besar', 'tabungan', 30_000_000);
    const g2 = (
      await createGoal(nBersama, {
        clientId: randomUUID(),
        accountId: big,
        name: 'Sudah lewat',
        target: 24_000_000,
      })
    ).goalId;
    const q = await previewGoalShares(nBersama, { goalId: g2, parts: parts(50, 50) });
    expect(q.sharedMoney).toBe(30_000_000);
    expect(q.toShare).toBe(0);
  });

  it('asal uang bersama: Saldo awal, dompet asal transfer, dan lainnya; setoran anggota tidak dihitung', async () => {
    const t2 = await wallet(nBersama, 'Tab Asal Sumber', 'tabungan', 1_000_000);
    const g2 = (
      await createGoal(nBersama, {
        clientId: randomUUID(),
        accountId: t2,
        name: 'Sumber',
        target: 9_000_000,
      })
    ).goalId;
    const kasRumah = await wallet(nBersama, 'Kas Rumah', 'operasional', 5_000_000);
    await createTransfer(nBersama, {
      clientId: randomUUID(),
      fromAccountId: kasRumah,
      toAccountId: t2,
      amount: 400_000,
      fee: 0,
      allowNegative: false,
    });
    const kas = await wallet(nPribadi, 'Kas N Sumber', 'operasional', 5_000_000);
    await createSpaceTransfer(nPribadi, {
      clientId: randomUUID(),
      fromAccountId: kas,
      toSpaceId: nBersama.spaceId,
      toAccountId: t2,
      amount: 700_000,
      fee: 0,
      allowNegative: false,
    });
    await setGoalShares(nBersama, { goalId: g2, parts: parts(50, 50), expectedPlan: null });
    const s = (await loadTujuan(nBersama)).shares[g2];
    expect(s?.sharedMoney).toBe(1_400_000);
    expect(s?.sharedSources).toEqual({ names: ['Saldo awal', 'Kas Rumah'], other: false });
    expect(s?.people[0].netDeposit).toBe(700_000);
  });

  it('akun pasangan ditutup (account_closed): "dihentikan" tetap terbaca walau ruang bukan dua anggota; tanpa canShare', async () => {
    await setGoalShares(nBersama, { goalId, parts: parts(50, 50), expectedPlan: null });
    await h.admin.query('begin');
    await h.admin.query("select set_config('dompetku.purge', 'on', true)");
    await h.admin.query(
      `update app.goal_share_plans set ended_at = now(), ended_reason = 'account_closed' where goal_id = $1`,
      [goalId],
    );
    await h.admin.query('delete from app.space_members where space_id = $1 and user_id = $2', [
      nBersama.spaceId,
      f.id,
    ]);
    await h.admin.query('commit');
    const d = await loadTujuan(nBersama);
    expect(d.canShare).toBe(false);
    expect(d.members).toEqual([]);
    expect(d.shares).toEqual({});
    expect(d.stoppedShares).toEqual([goalId]);
    expect((await loadGoalForAccount(nBersama, tab)).stoppedShares).toEqual([goalId]);
  });

  describe('Setor lewat Transfer antar ruang (PR 3)', () => {
    const SECRET = 'Dompet Rahasia Nova';
    let kas: string;

    const setor = (amount: number, over: { clientId?: string; allowNegative?: boolean } = {}) =>
      createSpaceTransfer(nPribadi, {
        clientId: over.clientId ?? randomUUID(),
        fromAccountId: kas,
        toSpaceId: nBersama.spaceId,
        toAccountId: tab,
        amount,
        fee: 0,
        allowNegative: over.allowNegative ?? false,
      });

    beforeEach(async () => {
      kas = await wallet(nPribadi, SECRET, 'operasional', 3_000_000);
      await setGoalShares(nBersama, { goalId, parts: parts(50, 50), expectedPlan: null });
    });

    it('hasilnya space_transfer (bukan transfer biasa); setoran bersih penyetor naik di api.goal_shares', async () => {
      await setor(400_000);
      const { rows } = await h.admin.query<{ kind: string; n: string }>(
        `select e.kind::text, count(*)::text as n from app.entries e
           join app.entry_lines l on l.entry_id = e.id and l.space_id = e.space_id
          where l.account_id = $1 and e.voided_at is null group by e.kind order by e.kind`,
        [tab],
      );
      expect(rows).toEqual([{ kind: 'space_transfer', n: '1' }]);
      const s = (await loadTujuan(nBersama)).shares[goalId];
      expect(s?.people[0]).toMatchObject({ userId: n.id, netDeposit: 400_000, totalIn: 400_000 });
      expect(s?.people[1]).toMatchObject({ userId: f.id, netDeposit: 0 });
      // Setoran orang bukan "uang bersama".
      expect(s?.sharedMoney).toBe(0);
    });

    it('nama dompet Pribadi tidak ikut di data Bersama, juga untuk pasangan', async () => {
      await setor(400_000);
      const dumps = [
        JSON.stringify(await loadTujuan(nBersama)),
        JSON.stringify(await loadTujuan(fBersama)),
        JSON.stringify(await loadGoalForAccount(fBersama, tab)),
      ];
      for (const d of dumps) {
        expect(d).not.toContain(SECRET);
        expect(d).not.toContain(kas);
      }
    });

    it('ambil kembali ke Pribadi mengurangi setoran bersih (diambil tercatat terpisah)', async () => {
      await setor(400_000);
      const own = await wallet(nPribadi, 'Tujuan Ambil', 'operasional', 0);
      await createSpaceTransfer(nBersama, {
        clientId: randomUUID(),
        fromAccountId: tab,
        toSpaceId: nPribadi.spaceId,
        toAccountId: own,
        amount: 100_000,
        fee: 0,
        allowNegative: false,
      });
      const s = (await loadTujuan(nBersama)).shares[goalId];
      expect(s?.people[0]).toMatchObject({
        netDeposit: 300_000,
        totalIn: 400_000,
        totalOut: 100_000,
      });
    });

    it('batalkan setoran (Urungkan): setoran bersih kembali ke 0 dan saldo tujuan turun', async () => {
      const a = await setor(400_000);
      await voidEntry(nPribadi, {
        clientId: randomUUID(),
        entryId: a.entryId,
        expectedVersion: a.version,
      });
      const d = await loadTujuan(nBersama);
      expect(d.shares[goalId]?.people[0]).toMatchObject({ netDeposit: 0, totalIn: 0, totalOut: 0 });
      expect(d.goals.find((g) => g.goalId === goalId)?.balance).toBe(0);
    });

    it('saldo kurang ditolak tanpa efek; ketuk ganda dengan kunci sama = satu entri', async () => {
      expect(await code(setor(9_000_000))).toBe('saldo_negatif');
      const key = randomUUID();
      const [x, y] = await Promise.all([
        setor(250_000, { clientId: key }),
        setor(250_000, { clientId: key }),
      ]);
      expect(x.entryId).toBe(y.entryId);
      const s = (await loadTujuan(nBersama)).shares[goalId];
      expect(s?.people[0]).toMatchObject({ netDeposit: 250_000, totalIn: 250_000 });
    });

    it('dompet tujuan baru diarsipkan: Setor ditolak dengan account_archived', async () => {
      const goalWallet = await wallet(nBersama, 'Tab Sementara', 'tabungan', 0);
      const g = (
        await createGoal(nBersama, {
          clientId: randomUUID(),
          accountId: goalWallet,
          name: 'Sementara',
          target: 1_000_000,
        })
      ).goalId;
      await archiveGoal(fBersama, { goalId: g });
      await archiveAccount(fBersama, goalWallet);
      expect(
        await code(
          createSpaceTransfer(nPribadi, {
            clientId: randomUUID(),
            fromAccountId: kas,
            toSpaceId: nBersama.spaceId,
            toAccountId: goalWallet,
            amount: 10_000,
            fee: 0,
            allowNegative: false,
          }),
        ),
      ).toBe('account_archived');
    });
  });
});
