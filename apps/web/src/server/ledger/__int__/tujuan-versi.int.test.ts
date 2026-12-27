import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { toLedgerError } from '../errors';
import { resolveSpace } from '../space';
import {
  archiveGoal,
  completeGoal,
  createGoal,
  loadGoalForAccount,
  loadGoalLatest,
  loadTujuan,
  setGoalShares,
  updateGoal,
} from '../tujuan';
import { createAccount, createTransfer, type LedgerCtx } from '../write';
import { createLedgerHarness, resetLedger, seedPersonas, type Persona } from './harness';

/**
 * Tujuan Bersama PR 4: `api.update_goal` dengan penanda versi tujuan (0164 `p_goal_version`).
 * Skenario QB-04: pasangan menaikkan target, yang kedua hanya mengganti nama lalu Simpan; target
 * tidak boleh kembali ke angka lama. Dengan dan tanpa porsi; klien lama tanpa versi tetap bisa.
 */

const h = createLedgerHarness();

afterAll(async () => {
  await h.close();
});

async function ctxOf(p: Persona, ruang: 'pribadi' | 'bersama'): Promise<LedgerCtx> {
  const { spaceId } = await resolveSpace(h.pools, p.id, ruang);
  return { pools: h.pools, userId: p.id, spaceId };
}

const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return 'ok';
  } catch (e) {
    return toLedgerError(e)?.code ?? 'lain';
  }
};

describe('Ubah tujuan Bersama: bentrok versi (PR 4)', () => {
  let n: Persona;
  let f: Persona;
  let nBersama: LedgerCtx;
  let fBersama: LedgerCtx;
  let tab: string;
  let goalId: string;

  const goalOf = async (ctx: LedgerCtx) => {
    const g = (await loadTujuan(ctx)).goals.find((x) => x.goalId === goalId);
    if (!g) throw new Error('tujuan hilang');
    return g;
  };

  beforeEach(async () => {
    await resetLedger(h);
    const ps = await seedPersonas(h, { farida: 'bergabung' });
    if (!ps.f) throw new Error('persona kurang');
    n = ps.n;
    f = ps.f;
    nBersama = await ctxOf(n, 'bersama');
    fBersama = await ctxOf(f, 'bersama');
    tab = (
      await createAccount(nBersama, {
        clientId: randomUUID(),
        name: 'Tabungan Bersama',
        pocket: 'tabungan',
        walletType: 'bank',
        openingBalance: 0,
      })
    ).accountId;
    goalId = (
      await createGoal(nBersama, {
        clientId: randomUUID(),
        accountId: tab,
        name: 'Rumah',
        target: 30_000_000,
        targetOn: '2099-12-31',
      })
    ).goalId;
  });

  it('GoalVM membawa versi dari app.goals, naik di setiap perubahan baris', async () => {
    const v1 = (await goalOf(nBersama)).version;
    await updateGoal(nBersama, {
      goalId,
      name: 'Rumah',
      target: 31_000_000,
      targetOn: '2099-12-31',
    });
    expect((await goalOf(nBersama)).version).toBe(v1 + 1);
    // Sisi pasangan melihat versi yang sama.
    expect((await goalOf(fBersama)).version).toBe(v1 + 1);
  });

  it('QB-04 tanpa porsi: target Raka tetap 40 juta; yang kedua ditolak tanpa efek dan melihat angka terbaru', async () => {
    const seen = await goalOf(fBersama); // pasangan membuka lembar di versi ini (target 30 juta)
    await updateGoal(nBersama, {
      goalId,
      name: 'Rumah',
      target: 40_000_000,
      targetOn: '2099-12-31',
      goalVersion: (await goalOf(nBersama)).version,
    });
    const verdict = await code(
      updateGoal(fBersama, {
        goalId,
        name: 'Rumah impian',
        target: seen.target,
        targetOn: '2099-12-31',
        goalVersion: seen.version,
      }),
    );
    expect(verdict).toBe('goal_changed');
    const after = await goalOf(nBersama);
    expect(after.target).toBe(40_000_000);
    expect(after.name).toBe('Rumah');
    const latest = await loadGoalLatest(fBersama, { goalId });
    expect(latest?.goal.target).toBe(40_000_000);
    expect(latest).toMatchObject({ changedBy: n.name, byYou: false });
  });

  it('QB-04 dengan porsi: target dan porsi rupiah tidak tertimpa', async () => {
    await setGoalShares(nBersama, {
      goalId,
      parts: [
        { userId: n.id, percent: 50 },
        { userId: f.id, percent: 50 },
      ],
      expectedPlan: null,
      start: 'goal',
    });
    const seen = await goalOf(fBersama);
    await updateGoal(nBersama, {
      goalId,
      name: 'Rumah',
      target: 40_000_000,
      targetOn: '2099-12-31',
      goalVersion: seen.version,
    });
    expect(
      await code(
        updateGoal(fBersama, {
          goalId,
          name: 'Rumah impian',
          target: seen.target,
          targetOn: '2099-12-31',
          goalVersion: seen.version,
        }),
      ),
    ).toBe('goal_changed');
    const d = await loadTujuan(fBersama);
    expect(d.goals.find((g) => g.goalId === goalId)?.target).toBe(40_000_000);
    // Persen tetap, porsi rupiah mengikuti target baru (50% dari 40 juta).
    const people = d.shares[goalId]?.people ?? [];
    expect(people.map((p) => p.percent).sort()).toEqual([50, 50]);
    expect(people.map((p) => p.shareAmount)).toEqual([20_000_000, 20_000_000]);
  });

  it('versi yang dilihat dipakai ulang sesudah konflik: simpan di atas versi terbaru berhasil', async () => {
    const seen = await goalOf(fBersama);
    await updateGoal(nBersama, {
      goalId,
      name: 'Rumah',
      target: 40_000_000,
      targetOn: '2099-12-31',
    });
    expect(
      await code(
        updateGoal(fBersama, {
          goalId,
          name: 'Rumah impian',
          target: 30_000_000,
          targetOn: '2099-12-31',
          goalVersion: seen.version,
        }),
      ),
    ).toBe('goal_changed');
    const latest = await loadGoalLatest(fBersama, { goalId });
    if (!latest) throw new Error('tanpa keadaan terbaru');
    await updateGoal(fBersama, {
      goalId,
      name: 'Rumah impian',
      target: 30_000_000,
      targetOn: '2099-12-31',
      goalVersion: latest.goal.version,
    });
    expect((await goalOf(nBersama)).target).toBe(30_000_000);
  });

  it('satu orang dua layar: bentrok dengan dirinya sendiri, changedBy = you', async () => {
    const seen = await goalOf(nBersama);
    await updateGoal(nBersama, {
      goalId,
      name: 'Rumah',
      target: 35_000_000,
      targetOn: '2099-12-31',
      goalVersion: seen.version,
    });
    expect(
      await code(
        updateGoal(nBersama, {
          goalId,
          name: 'Rumah baru',
          target: 30_000_000,
          targetOn: '2099-12-31',
          goalVersion: seen.version,
        }),
      ),
    ).toBe('goal_changed');
    const own = await loadGoalLatest(nBersama, { goalId });
    expect(own).toMatchObject({ byYou: true, changedBy: null });
  });

  it('B4: pasangan menyelesaikan/mengarsipkan lebih dulu: bentrok dengan status terbaru, tanpa efek', async () => {
    const seen = await goalOf(fBersama);
    await createTransfer(nBersama, {
      clientId: randomUUID(),
      fromAccountId: (
        await createAccount(nBersama, {
          clientId: randomUUID(),
          name: 'Kas Rumah',
          pocket: 'operasional',
          walletType: 'bank',
          openingBalance: 40_000_000,
        })
      ).accountId,
      toAccountId: tab,
      amount: 30_000_000,
      fee: 0,
      allowNegative: false,
    });
    await completeGoal(nBersama, { goalId });
    expect(
      await code(
        updateGoal(fBersama, {
          goalId,
          name: 'Rumah impian',
          target: 30_000_000,
          targetOn: '2099-12-31',
          goalVersion: seen.version,
        }),
      ),
    ).toBe('goal_changed');
    const latest = await loadGoalLatest(fBersama, { goalId });
    expect(latest?.goal.status).toBe('completed');
    expect(latest).toMatchObject({ changedBy: n.name, byYou: false });
    await archiveGoal(nBersama, { goalId });
    expect((await loadGoalLatest(fBersama, { goalId }))?.goal.status).toBe('archived');
  });

  it('B5: klien rilis lama tanpa versi tetap bisa menyimpan (tanpa cek)', async () => {
    await updateGoal(nBersama, {
      goalId,
      name: 'Rumah',
      target: 40_000_000,
      targetOn: '2099-12-31',
    });
    await updateGoal(fBersama, {
      goalId,
      name: 'Rumah impian',
      target: 30_000_000,
      targetOn: '2099-12-31',
    });
    const g = await goalOf(nBersama);
    expect(g.name).toBe('Rumah impian');
    expect(g.target).toBe(30_000_000);
  });

  /**
   * Pasangan menyimpan di tengah muat (READ COMMITTED): versi dibaca SEBELUM datanya, jadi versi
   * yang dilaporkan tidak pernah lebih baru daripada data yang menyertainya. Pool tiruan
   * menjalankan perubahan pasangan tepat sebelum kueri versi; pada urutan terbalik (data dulu, lalu
   * versi) hasilnya versi 2 dengan nama lama, dan simpan berikutnya menimpa tanpa peringatan.
   */
  function racingPools(onVersionRead: () => Promise<void>): LedgerCtx['pools'] {
    let fired = false;
    const app = {
      connect: async () => {
        const client = await h.pools.app.connect();
        const query = client.query.bind(client) as (...a: unknown[]) => unknown;
        client.query = (async (...a: unknown[]) => {
          const text = typeof a[0] === 'string' ? a[0] : '';
          if (!fired && text.includes('from app.goals where')) {
            fired = true;
            await onVersionRead();
          }
          return query(...a);
        }) as typeof client.query;
        return client;
      },
    } as unknown as pg.Pool;
    return { ...h.pools, app };
  }

  const partnerRenames = async () => {
    await h.admin.query("update app.goals set name = 'Rumah baru' where id = $1", [goalId]);
  };

  it('muat daftar: versi dibaca sebelum data; versi 2 tidak pernah menyertai data lama', async () => {
    const g = (await loadTujuan({ ...nBersama, pools: racingPools(partnerRenames) })).goals.find(
      (x) => x.goalId === goalId,
    );
    expect(g).toBeDefined();
    // Invarian: versi tidak lebih baru daripada datanya (lebih lama = paling buruk peringatan palsu).
    if (g?.version === 2) expect(g.name).toBe('Rumah baru');
  });

  it('muat satu dompet: versi dibaca sebelum data; versi 2 tidak pernah menyertai data lama', async () => {
    const { goal } = await loadGoalForAccount(
      { ...nBersama, pools: racingPools(partnerRenames) },
      tab,
    );
    expect(goal).not.toBeNull();
    if (goal?.version === 2) expect(goal.name).toBe('Rumah baru');
  });

  it('tujuan di ruang lain tidak terbaca lewat loadGoalLatest', async () => {
    const nPribadi = await ctxOf(n, 'pribadi');
    expect(await code(loadGoalLatest(nPribadi, { goalId }))).not.toBe('ok');
  });
});
