import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadBeranda } from '../beranda';
import { simulasiBeli } from '../bisa-beli';
import { isSpaceNotFoundError } from '../errors';
import { createBill, setBudget } from '../rencana';
import { createAccount } from '../write';
import { createLedgerHarness, resetLedger, seedPersonas } from './harness';
import { categoryNamed, clockEnv, ctxAt, type Clock } from './s9';

const h = createLedgerHarness();
let clock: Clock;
beforeEach(async () => {
  await resetLedger(h);
  clock = await clockEnv(h);
});
afterEach(() => clock.restore());
afterAll(() => h.close());

async function contoh() {
  const { n, f } = await seedPersonas(h, { farida: 'bergabung' });
  if (!f) throw new Error('Pasangan belum ada');
  await h.admin.query('update app.households set payday_rule = 25');
  const ctx = await ctxAt(clock.at('2026-11-15T10:00:00+07:00'), n, 'pribadi');
  const { accountId } = await createAccount(ctx, {
    clientId: randomUUID(),
    name: 'Harian',
    pocket: 'operasional',
    walletType: 'bank',
    openingBalance: 4_500_000,
  });
  await createBill(ctx, {
    clientId: randomUUID(),
    name: 'Sewa',
    amount: 1_200_000,
    accountId,
    categoryId: await categoryNamed(h, ctx.spaceId, 'Cicilan & Tagihan'),
    dayOfMonth: 18,
    startsOn: '2026-11-01',
  });
  await setBudget(ctx, {
    categoryId: await categoryNamed(h, ctx.spaceId, 'Kesehatan'),
    month: '2026-11',
    amount: 800_000,
    wajib: true,
  });
  return { ctx, f, n };
}

describe('Bisa Beli di ruang aktif', () => {
  it('menyisihkan tagihan dan wajib satu kali, tanpa mengubah Beranda', async () => {
    const { ctx } = await contoh();
    const awal = await loadBeranda(ctx);
    expect(await simulasiBeli(ctx, 1_500_000)).toMatchObject({
      sebelum: 2_500_000,
      sesudah: 1_000_000,
      perHari: 100_000,
      kurang: 0,
      sampai: '2026-11-24',
      hari: 10,
      reason: null,
    });
    expect(await simulasiBeli(ctx, 1_500_001)).toMatchObject({ perHari: 99_999 });
    expect(await loadBeranda(ctx)).toEqual(awal);
  });

  it('membedakan dana habis dengan kekurangan', async () => {
    const { ctx } = await contoh();
    expect(await simulasiBeli(ctx, 2_500_000)).toMatchObject({ sesudah: 0, perHari: 0, kurang: 0 });
    expect(await simulasiBeli(ctx, 2_500_001)).toMatchObject({
      sesudah: -1,
      perHari: 0,
      kurang: 1,
    });
  });

  it('mengikuti hari terakhir, tunggakan, dan pergantian periode gajian', async () => {
    const { ctx } = await contoh();
    const akhir = { ...ctx, pools: clock.at('2026-11-24T10:00:00+07:00') };
    expect(await simulasiBeli(akhir, 1_500_000)).toMatchObject({
      hari: 1,
      perHari: 1_000_000,
      reason: { kind: 'overdue', count: 1 },
    });
    expect(await simulasiBeli(akhir, 3_000_000)).toMatchObject({
      kurang: 500_000,
      reason: { kind: 'overdue', count: 1 },
    });
    // Tanggal 24 dan 25 Desember libur. Gajian maju ke tanggal 23.
    const baru = { ...ctx, pools: clock.at('2026-11-25T10:00:00+07:00') };
    expect(await simulasiBeli(baru, 1_500_000)).toMatchObject({
      sampai: '2026-12-22',
      hari: 28,
      reason: { kind: 'overdue', count: 1 },
    });
  });

  it('tanpa dompet operasional tidak ada simulasi, ruang pribadi pasangan ditolak', async () => {
    const { ctx, n, f } = await contoh();
    expect(await simulasiBeli(await ctxAt(ctx.pools, n, 'bersama'), 1)).toBeNull();
    await expect(simulasiBeli({ ...ctx, userId: f.id }, 1)).rejects.toSatisfy(isSpaceNotFoundError);
  });
});
