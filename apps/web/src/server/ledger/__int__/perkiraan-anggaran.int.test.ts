import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadBeranda } from '../beranda';
import { createBill, loadRencana, setBudget } from '../rencana';
import { createTrip } from '../trip';
import { archiveCategory, createEntry, voidEntry } from '../write';
import { createLedgerHarness, resetLedger } from './harness';
import {
  categoryNamed,
  clockEnv,
  ctxAt,
  seedS9,
  TODAY,
  type Ctx,
  type S9Fixture,
  type Clock,
} from './s9';

const h = createLedgerHarness();
let clock: Clock;
let fx: S9Fixture;
let ctx: Ctx;
let kopi: string;
beforeEach(async () => {
  await resetLedger(h);
  clock = await clockEnv(h);
  fx = await seedS9(h, clock);
  ctx = await ctxAt(clock.at(TODAY), fx.n, 'pribadi');
  kopi = await categoryNamed(h, ctx.spaceId, 'Kopi & Camilan');
});
afterEach(async () => {
  await clock.restore();
});
afterAll(async () => {
  await h.close();
});

function anggarkan(categoryId: string, amount: number, ruang = ctx) {
  return setBudget(ruang, { categoryId, month: '2026-11', amount, wajib: false });
}
function belanja(
  categoryId: string,
  occurredOn: string,
  amount: number,
  ruang = ctx,
  accountId = fx.ids.bca,
) {
  return createEntry(ruang, {
    clientId: randomUUID(),
    kind: 'expense',
    categoryId,
    accountId,
    occurredOn,
    amount,
  });
}
async function rutin(categoryId: string, dates = ['2026-10-26', '2026-11-02', '2026-11-05']) {
  for (const tanggal of dates) await belanja(categoryId, tanggal, 100_000);
}
async function cari(ruang = ctx, id = kopi) {
  const data = await loadRencana(ruang);
  const row = data.budgets.find((b) => b.categoryId === id);
  if (!row) throw new Error('Anggaran induk tidak ada');
  return row;
}

describe('Perkiraan pada peringatan hampir habis', () => {
  it('tepat 80% memperluas toples yang sama di Beranda dan Rencana, ruang lain tetap terpisah', async () => {
    await anggarkan(kopi, 375_000);
    await rutin(kopi);
    // 23 Okt–24 Nov. 14 hari penuh, satu hari puncak dikeluarkan dari laju.
    // floor(200.000 × 18 / 13) − 75.000 = 201.923. Pengeluaran hari ini hanya memotong sisa.
    const asal = await cari();
    expect(asal).toMatchObject({ pct: 80, remaining: 75_000, perkiraanLewat: 201_923 });
    const tagihan = await loadRencana(ctx, { tanpaPerkiraan: true });
    expect(tagihan.budgets.find((b) => b.categoryId === kopi)?.perkiraanLewat).toBeUndefined();
    const home = await loadBeranda(ctx);
    if (home.budgetsNear === 'error') throw new Error('Kartu gagal');
    expect(home.budgetsNear.items.filter((b) => b.categoryId === kopi)).toEqual([asal]);
    const lain = await ctxAt(ctx.pools, fx.f, 'pribadi');
    expect(JSON.stringify(await loadRencana(lain))).not.toContain(kopi);
    await belanja(kopi, '2026-11-06', 10_000);
    expect((await cari()).perkiraanLewat).toBe(211_923);
  });
  it('tidak memberi perkiraan di bawah 80%, sudah habis, lewat atau terarsip', async () => {
    await rutin(kopi);
    for (const nominal of [375_001, 300_000, 290_000]) {
      await anggarkan(kopi, nominal);
      expect((await cari()).perkiraanLewat).toBeUndefined();
    }
    await anggarkan(kopi, 375_000);
    await archiveCategory(ctx, { categoryId: kopi });
    expect((await cari()).perkiraanLewat).toBeUndefined();
  });
  it('melewati sekali bayar, transaksi bertumpuk sehari, hari dominan, dan kategori tagihan terjadwal', async () => {
    await anggarkan(kopi, 375_000);
    await belanja(kopi, '2026-11-03', 300_000);
    expect(await cari()).toMatchObject({ pct: 80, remaining: 75_000 });
    expect((await cari()).perkiraanLewat).toBeUndefined();
    await anggarkan(kopi, 625_000);
    await rutin(kopi, ['2026-11-03', '2026-11-03']);
    expect((await cari()).perkiraanLewat).toBeUndefined();
    await belanja(kopi, '2026-11-04', 10_000);
    await belanja(kopi, '2026-11-05', 10_000);
    expect((await cari()).perkiraanLewat).toBeUndefined();
    await anggarkan(fx.ids.tagihanCat, 375_000);
    await rutin(fx.ids.tagihanCat);
    expect((await cari(ctx, fx.ids.tagihanCat)).perkiraanLewat).toBeUndefined();
    expect((await cari(ctx, fx.ids.makan)).perkiraanLewat).toBeUndefined();
  });
  it('memeriksa jadwal tagihan tanpa mengandalkan nama kategori', async () => {
    await anggarkan(kopi, 375_000);
    await rutin(kopi);
    const buat = (startsOn: string) =>
      createBill(ctx, {
        clientId: randomUUID(),
        name: 'Paket ' + startsOn,
        amount: 25_000,
        categoryId: kopi,
        dayOfMonth: 12,
        startsOn,
        accountId: fx.ids.bca,
      });
    await buat('2026-12-01');
    expect((await cari()).perkiraanLewat).toBe(201_923);
    await buat('2026-11-01');
    expect((await cari()).perkiraanLewat).toBeUndefined();
  });
  it('satu belanja besar tidak mengaktifkan lagi pola belanja lama', async () => {
    await anggarkan(kopi, 500_000);
    await belanja(kopi, '2026-10-23', 100_000);
    await belanja(kopi, '2026-10-24', 110_000);
    await belanja(kopi, '2026-11-05', 200_000);
    expect((await cari()).perkiraanLewat).toBeUndefined();
  });
  it('memerlukan tujuh hari penuh dan tiga tanggal berbeda, mengabaikan entri batal', async () => {
    await anggarkan(kopi, 375_000);
    await rutin(kopi, ['2026-10-23', '2026-10-24']);
    const ketiga = await belanja(kopi, '2026-10-25', 100_000);
    const pada = (hari: string) => ctxAt(clock.at(hari + 'T10:00:00+07:00'), fx.n, 'pribadi');
    expect((await cari(await pada('2026-10-29'))).perkiraanLewat).toBeUndefined();
    const tujuh = await pada('2026-10-30');
    expect((await cari(tujuh)).perkiraanLewat).toBe(758_333);
    expect((await cari()).perkiraanLewat).toBeUndefined();
    await voidEntry(ctx, {
      clientId: randomUUID(),
      entryId: ketiga.entryId,
      expectedVersion: ketiga.version,
    });
    await anggarkan(kopi, 250_000);
    expect((await cari(tujuh)).perkiraanLewat).toBeUndefined();
  });
  it('tidak menambah pesan jika laju masih aman atau di hari terakhir', async () => {
    await anggarkan(kopi, 375_000);
    ctx = await ctxAt(clock.at('2026-11-21T10:00:00+07:00'), fx.n, 'pribadi');
    await rutin(kopi, ['2026-11-12', '2026-11-16', '2026-11-18']);
    for (const hari of ['2026-11-21', '2026-11-24']) {
      const akhir = await ctxAt(clock.at(hari + 'T10:00:00+07:00'), fx.n, 'pribadi');
      expect(await cari(akhir)).toMatchObject({ pct: 80 });
      expect((await cari(akhir)).perkiraanLewat).toBeUndefined();
    }
  });
  it('rincian dihitung sekali dan sewa tidak diproyeksikan walaupun dicicil', async () => {
    const ruang = await ctxAt(ctx.pools, fx.n, 'bersama');
    const induk = await categoryNamed(h, ruang.spaceId, 'Belanja Dapur');
    const anak = await categoryNamed(h, ruang.spaceId, 'Sayur & Buah');
    const sewa = await categoryNamed(h, ruang.spaceId, 'Sewa Rumah');
    await anggarkan(induk, 400_000, ruang);
    await anggarkan(anak, 400_000, ruang);
    await anggarkan(sewa, 150_000, ruang);
    for (const d of ['2026-10-29', '2026-11-02', '2026-11-05']) {
      await belanja(anak, d, 60_000, ruang, fx.ids.kas);
      await belanja(sewa, d, 40_000, ruang, fx.ids.kas);
    }
    const data = await loadRencana(ruang);
    expect(data.budgets.filter((b) => b.perkiraanLewat !== undefined)).toMatchObject([
      { categoryId: induk, spent: 330_000, perkiraanLewat: 179_230 },
    ]);
    expect(data.subBudgets.some((b) => b.perkiraanLewat !== undefined)).toBe(false);
  });
  it('biaya bulanan di kategori langganan tidak diproyeksikan sebagai belanja harian', async () => {
    const langganan = await categoryNamed(h, ctx.spaceId, 'Langganan');
    await anggarkan(langganan, 200_000);
    await belanja(langganan, '2026-10-26', 54_000);
    await belanja(langganan, '2026-10-30', 59_000);
    await belanja(langganan, '2026-11-03', 55_000);
    expect(await cari(ctx, langganan)).toMatchObject({ pct: 84, remaining: 32_000 });
    expect((await cari(ctx, langganan)).perkiraanLewat).toBeUndefined();
  });
  it('belanja yang terikat trip tidak diproyeksikan sesudah trip selesai', async () => {
    const hiburan = await categoryNamed(h, ctx.spaceId, 'Hiburan');
    const { tripId } = await createTrip(ctx, {
      clientId: randomUUID(),
      name: 'Liburan',
      startsOn: '2026-10-30',
      endsOn: '2026-11-02',
    });
    await anggarkan(hiburan, 1_500_000);
    for (const d of ['2026-10-30', '2026-10-31', '2026-11-01', '2026-11-02']) {
      await createEntry(ctx, {
        clientId: randomUUID(),
        kind: 'expense',
        categoryId: hiburan,
        accountId: fx.ids.bca,
        occurredOn: d,
        amount: 320_000,
        tripId,
      });
    }
    expect(await cari(ctx, hiburan)).toMatchObject({ remaining: 220_000 });
    expect((await cari(ctx, hiburan)).perkiraanLewat).toBeUndefined();
  });
});
