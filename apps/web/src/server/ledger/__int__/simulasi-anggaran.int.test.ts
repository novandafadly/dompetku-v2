import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadBeranda } from '../beranda';
import { createBill, loadRencana, setBudget } from '../rencana';
import { muatInsightAnggaran, simulasiAnggaran } from '../simulasi-anggaran';
import { createGoal, loadTujuan } from '../tujuan';
import { createTrip } from '../trip';
import {
  createAccount,
  createCategory,
  createEntry,
  NotInSpaceError,
  updateCategory,
  voidEntry,
} from '../write';
import { createLedgerHarness, resetLedger } from './harness';
import {
  categoryNamed,
  clockEnv,
  ctxAt,
  seedS9,
  TODAY,
  type Clock,
  type Ctx,
  type S9Fixture,
} from './s9';

const h = createLedgerHarness();
let clock: Clock;
let fx: S9Fixture;
let ctx: Ctx;
let kopi: string;

function must<T>(value: T | null | undefined, label = 'nilai'): T {
  if (value === null || value === undefined) throw new Error(`${label} kosong`);
  return value;
}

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

function anggarkan(
  categoryId: string,
  amount: number,
  opts: { ruang?: Ctx; month?: string; wajib?: boolean } = {},
) {
  return setBudget(opts.ruang ?? ctx, {
    categoryId,
    month: opts.month ?? '2026-11',
    amount,
    wajib: opts.wajib ?? false,
  });
}

function belanja(
  categoryId: string,
  occurredOn: string,
  amount: number,
  opts: { ruang?: Ctx; accountId?: string; tripId?: string } = {},
) {
  return createEntry(opts.ruang ?? ctx, {
    clientId: randomUUID(),
    kind: 'expense',
    categoryId,
    accountId: opts.accountId ?? fx.ids.bca,
    occurredOn,
    amount,
    ...(opts.tripId ? { tripId: opts.tripId } : {}),
  });
}

async function bukaRiwayatLama(
  persona: S9Fixture['n'],
  ruang: 'pribadi' | 'bersama',
  tanggal: string,
) {
  const lamaCtx = await ctxAt(clock.at(`${tanggal}T09:00:00+07:00`), persona, ruang);
  return createAccount(lamaCtx, {
    clientId: randomUUID(),
    name: 'Dompet Lama ' + randomUUID().slice(0, 6),
    pocket: 'operasional',
    walletType: 'bank',
    openingBalance: 10_000_000,
  });
}

describe('Smart Budget Insight tahap 2: batas per hari, pembanding, dan simulasi', () => {
  it('contoh utama: batas harian dibulatkan ke bawah, perbandingan setara, simulasi Wajib memengaruhi Aman Dipakai', async () => {
    // Periode gajian November (payday_rule = 25): 23 Okt – 24 Nov 2026 (33 hari).
    // Pilih hari ini = 15 Nov 2026 -> sisa hari termasuk hari ini = 24 - 15 + 1 = 10 hari.
    // Hari penuh yang sudah lewat = 23 Okt s.d. 14 Nov = 23 hari; periode lalu 25 Sep – 22 Okt = 28 hari -> N = 23 hari.
    const hariIni = await ctxAt(clock.at('2026-11-15T10:00:00+07:00'), fx.n, 'pribadi');
    const { accountId: dompetLama } = await bukaRiwayatLama(fx.n, 'pribadi', '2026-09-20');

    // Periode lalu (23 hari pertama = 25 Sep – 17 Okt): total Rp1.750.000.
    await belanja(kopi, '2026-09-28', 1_000_000, { ruang: hariIni, accountId: dompetLama });
    await belanja(kopi, '2026-10-10', 750_000, { ruang: hariIni, accountId: dompetLama });
    // Di luar N hari pertama periode lalu (18 Okt): tidak boleh ikut pembanding.
    await belanja(kopi, '2026-10-18', 500_000, { ruang: hariIni, accountId: dompetLama });

    // Periode aktif (23 Okt – 14 Nov): total Rp2.000.000 pada beberapa hari agar lolos pola #150.
    // Hari puncak = 11 Nov (600.000 <= 2.000.000/2) dikeluarkan; sisa dasar = 1.400.000.
    // Proyeksi belanja besok (16 Nov – 24 Nov = 9 hari) dari (23 - 1 = 22 hari dasar):
    // floor(1.400.000 * 9 / 22) = 572.727.
    await belanja(kopi, '2026-10-25', 500_000, { ruang: hariIni });
    await belanja(kopi, '2026-11-01', 450_000, { ruang: hariIni });
    await belanja(kopi, '2026-11-08', 450_000, { ruang: hariIni });
    await belanja(kopi, '2026-11-11', 600_000, { ruang: hariIni });
    // Belanja hari ini (15 Nov): masuk sisa anggaran, TIDAK masuk pembanding hari penuh.
    await belanja(kopi, '2026-11-15', 49_993, { ruang: hariIni });

    await anggarkan(kopi, 2_500_000, { ruang: hariIni, wajib: true });

    // Cek toples di Rencana dan Beranda konsisten (sisa Rp450.007 / 10 hari = Rp45.000/hari).
    const rencana = await loadRencana(hariIni);
    const toplesRencana = rencana.budgets.find((b) => b.categoryId === kopi);
    expect(toplesRencana).toMatchObject({
      budget: 2_500_000,
      spent: 2_049_993,
      remaining: 450_007,
      pct: 81,
      perkiraanLewat: 122_720,
      batasHarian: 45_000,
      sisaHari: 10,
    });
    const beranda = await loadBeranda(hariIni);
    if (beranda.budgetsNear === 'error') throw new Error('Kartu gagal');
    expect(beranda.budgetsNear.items.find((b) => b.categoryId === kopi)).toEqual(toplesRencana);

    // Muat snapshot panel.
    const snap = must(await muatInsightAnggaran(hariIni, { categoryId: kopi }), 'snapshot');
    const amanAktual = must(snap.amanAktual, 'amanAktual');
    expect(snap).toMatchObject({
      categoryId: kopi,
      wajib: true,
      budget: 2_500_000,
      spent: 2_049_993,
      remaining: 450_007,
      dailyLimit: 45_000,
      daysLeft: 10,
      projectedSpend: 572_727,
      perkiraanLewat: 122_720,
      comparison: {
        days: 23,
        currentFrom: '2026-10-23',
        currentTo: '2026-11-14',
        currentSpent: 2_000_000,
        previousFrom: '2026-09-25',
        previousTo: '2026-10-17',
        previousSpent: 1_750_000,
        delta: 250_000,
      },
    });

    // Simulasikan kenaikan Wajib +100.000 menjadi Rp2.600.000 (persen turun ke 78% < 80%, tapi proyeksi #150 tetap dipakai!).
    const sim = must(
      await simulasiAnggaran(hariIni, {
        categoryId: kopi,
        nominal: 2_600_000,
        versi: snap.versi,
      }),
      'sim',
    );
    expect(sim.stale).toBe(false);
    expect(sim.simulation).toEqual({
      budget: 2_600_000,
      remaining: 550_007,
      pct: 78,
      status: 'ok',
      dailyLimit: 55_000,
      perkiraanLewat: 22_720,
      covered: false,
      amanSimulasi: amanAktual - 100_000,
    });

    // Simulasikan nominal yang menutup proyeksi sepenuhnya (Rp2.700.000 -> sisa 650.007 >= 572.727).
    const tertutup = await simulasiAnggaran(hariIni, {
      categoryId: kopi,
      nominal: 2_700_000,
      versi: snap.versi,
    });
    expect(tertutup?.simulation).toEqual({
      budget: 2_700_000,
      remaining: 650_007,
      pct: 75,
      status: 'ok',
      dailyLimit: 65_000,
      perkiraanLewat: null,
      covered: true,
      amanSimulasi: amanAktual - 200_000,
    });
  });

  it('batas harian: sisa kurang dari hari, nol, negatif, satu hari tersisa, dan WIB tengah malam', async () => {
    // Sisa kurang dari jumlah hari: 15 Nov (10 hari tersisa), sisa = Rp9 -> floor(9 / 10) = Rp0.
    const tgl15 = await ctxAt(clock.at('2026-11-15T10:00:00+07:00'), fx.n, 'pribadi');
    await belanja(kopi, '2026-11-01', 100_000, { ruang: tgl15 });
    await belanja(kopi, '2026-11-05', 100_000, { ruang: tgl15 });
    await belanja(kopi, '2026-11-10', 100_000, { ruang: tgl15 });
    await anggarkan(kopi, 300_009, { ruang: tgl15 });

    const snapKecil = must(await muatInsightAnggaran(tgl15, { categoryId: kopi }), 'snapKecil');
    expect(snapKecil).toMatchObject({ remaining: 9, daysLeft: 10, dailyLimit: 0 });
    const toplesKecil = (await loadRencana(tgl15)).budgets.find((b) => b.categoryId === kopi);
    expect(toplesKecil).toMatchObject({ remaining: 9, batasHarian: 0, sisaHari: 10 });

    // Tepat habis (nol) -> batas Rp0, status full.
    const simNol = await simulasiAnggaran(tgl15, {
      categoryId: kopi,
      nominal: 300_000,
      versi: snapKecil.versi,
    });
    expect(simNol?.simulation).toMatchObject({
      remaining: 0,
      status: 'full',
      dailyLimit: 0,
      perkiraanLewat: null,
    });

    // Negatif (lewat batas) -> batas Rp0, status over terpisah dari perkiraan.
    const simNeg = await simulasiAnggaran(tgl15, {
      categoryId: kopi,
      nominal: 250_000,
      versi: snapKecil.versi,
    });
    expect(simNeg?.simulation).toMatchObject({
      remaining: -50_000,
      status: 'over',
      dailyLimit: 0,
      perkiraanLewat: null,
    });

    // Satu hari tersisa (hari terakhir periode: 24 Nov 2026): batas = seluruh sisa positif; perkiraan = null.
    await anggarkan(kopi, 350_000, { ruang: tgl15 });
    const hariTerakhir = await ctxAt(clock.at('2026-11-24T23:55:00+07:00'), fx.n, 'pribadi');
    const snapAkhir = await muatInsightAnggaran(hariTerakhir, { categoryId: kopi });
    expect(snapAkhir).toMatchObject({
      remaining: 50_000,
      daysLeft: 1,
      dailyLimit: 50_000,
      projectedSpend: null,
      perkiraanLewat: null,
    });

    // Lewat tengah malam WIB (00:05 WIB 25 Nov = periode Desember baru): 25 Nov – 22 Des (24-25 Des libur Natal -> gajian efektif 23 Des), 28 hari.
    const periodeBaru = await ctxAt(clock.at('2026-11-25T00:05:00+07:00'), fx.n, 'pribadi');
    await anggarkan(kopi, 400_000, { ruang: periodeBaru, month: '2026-12' });
    const snapBaru = await muatInsightAnggaran(periodeBaru, { categoryId: kopi });
    expect(snapBaru).toMatchObject({
      periodFrom: '2026-11-25',
      periodTo: '2026-12-22',
      daysLeft: 28,
      dailyLimit: Math.floor(400_000 / 28),
    });
  });

  it('regresi penyaring #150: batas harian tidak muncul pada biaya tetap, langganan, jadwal tagihan, dan trip', async () => {
    const langganan = await categoryNamed(h, ctx.spaceId, 'Langganan');
    const hiburan = await categoryNamed(h, ctx.spaceId, 'Hiburan');
    await anggarkan(langganan, 200_000);
    for (const d of ['2026-10-26', '2026-10-30', '2026-11-03']) {
      await belanja(langganan, d, 55_000);
    }
    const { tripId } = await createTrip(ctx, {
      clientId: randomUUID(),
      name: 'Trip Uji',
      startsOn: '2026-10-28',
      endsOn: '2026-10-31',
    });
    await anggarkan(hiburan, 400_000);
    for (const d of ['2026-10-28', '2026-10-29', '2026-10-30']) {
      await belanja(hiburan, d, 110_000, { tripId });
    }
    await anggarkan(kopi, 375_000);
    for (const d of ['2026-10-26', '2026-11-02', '2026-11-05']) {
      await belanja(kopi, d, 100_000);
    }
    await createBill(ctx, {
      clientId: randomUUID(),
      name: 'Paket Kopi',
      amount: 25_000,
      categoryId: kopi,
      dayOfMonth: 12,
      startsOn: '2026-11-01',
      accountId: fx.ids.bca,
    });

    const data = await loadRencana(ctx);
    for (const id of [langganan, hiburan, kopi]) {
      const row = data.budgets.find((b) => b.categoryId === id);
      expect(row?.perkiraanLewat).toBeUndefined();
      expect(row?.batasHarian).toBeUndefined();
      expect(row?.sisaHari).toBeUndefined();
      const snap = await muatInsightAnggaran(ctx, { categoryId: id });
      expect(snap?.projectedSpend).toBeNull();
      expect(snap?.perkiraanLewat).toBeNull();
    }
  });

  it('perbandingan: periode berbeda panjang, tanpa riwayat vs nol diketahui, kategori baru, ganti nama, rincian, dan batal', async () => {
    // 1. Tanpa riwayat ruang (seedS9 saldo awal 1 Okt > awal periode lalu 25 Sep): comparison = null, simulasi tetap jalan.
    await anggarkan(kopi, 375_000);
    await belanja(kopi, '2026-10-26', 100_000);
    await belanja(kopi, '2026-11-02', 100_000);
    await belanja(kopi, '2026-11-05', 100_000);
    const tanpaRiwayat = await muatInsightAnggaran(ctx, { categoryId: kopi });
    expect(tanpaRiwayat?.comparison).toBeNull();
    expect(tanpaRiwayat?.dailyLimit).toBe(Math.floor(75_000 / 19));

    // 2. Setelah ruang punya entri <= awal periode lalu (25 Sep): kategori bawaan tanpa belanja periode lalu = nol yang diketahui!
    const { accountId: dompetLama } = await bukaRiwayatLama(fx.n, 'pribadi', '2026-09-25');
    const nolDiketahui = await muatInsightAnggaran(ctx, { categoryId: kopi });
    expect(nolDiketahui?.comparison).toEqual({
      days: 14,
      currentFrom: '2026-10-23',
      currentTo: '2026-11-05',
      currentSpent: 300_000,
      previousFrom: '2026-09-25',
      previousTo: '2026-10-08',
      previousSpent: 0,
      delta: 300_000,
    });

    // 3. Kategori kustom baru di ruang lama: tetap "Belum ada data pembanding" (comparison = null).
    const { categoryId: baru } = await createCategory(ctx, {
      clientId: randomUUID(),
      type: 'expense',
      name: 'Hobi Baru',
      icon: 'Star',
    });
    await anggarkan(baru, 200_000);
    await belanja(baru, '2026-11-03', 100_000);
    expect((await muatInsightAnggaran(ctx, { categoryId: baru }))?.comparison).toBeNull();

    // 4. Transaksi batal di periode lalu dan periode ini tidak masuk; turun dan tetap dihitung benar; ganti nama tidak memutus ID.
    const batalLalu = await belanja(kopi, '2026-09-27', 500_000, { accountId: dompetLama });
    await belanja(kopi, '2026-09-29', 300_000, { accountId: dompetLama });
    const batalKini = await belanja(kopi, '2026-11-04', 200_000);
    await voidEntry(ctx, {
      clientId: randomUUID(),
      entryId: batalLalu.entryId,
      expectedVersion: batalLalu.version,
    });
    await voidEntry(ctx, {
      clientId: randomUUID(),
      entryId: batalKini.entryId,
      expectedVersion: batalKini.version,
    });
    // Ganti nama kategori kopi -> tetap cocok lewat ID!
    await updateCategory(ctx, {
      categoryId: kopi,
      name: 'Ngopi Harian',
      icon: 'Coffee',
      parentId: null,
    });
    const tetap = await muatInsightAnggaran(ctx, { categoryId: kopi });
    expect(tetap?.name).toBe('Ngopi Harian');
    expect(tetap?.comparison).toMatchObject({
      currentSpent: 300_000,
      previousSpent: 300_000,
      delta: 0,
    });

    // Tambah belanja periode lalu agar periode ini lebih rendah (turun).
    await belanja(kopi, '2026-10-02', 120_000, { accountId: dompetLama });
    expect((await muatInsightAnggaran(ctx, { categoryId: kopi }))?.comparison).toMatchObject({
      currentSpent: 300_000,
      previousSpent: 420_000,
      delta: -120_000,
    });

    // 5. Rincian (subkategori) di ruang Bersama digabung tepat sekali.
    const bersama = await ctxAt(clock.at(TODAY), fx.n, 'bersama');
    const { accountId: kasLama } = await bukaRiwayatLama(fx.n, 'bersama', '2026-09-20');
    const dapur = await categoryNamed(h, bersama.spaceId, 'Belanja Dapur');
    const sayur = await categoryNamed(h, bersama.spaceId, 'Sayur & Buah');
    await anggarkan(dapur, 500_000, { ruang: bersama });
    await belanja(dapur, '2026-09-26', 80_000, { ruang: bersama, accountId: kasLama });
    await belanja(sayur, '2026-10-01', 120_000, { ruang: bersama, accountId: kasLama });
    await belanja(dapur, '2026-10-28', 100_000, { ruang: bersama, accountId: fx.ids.kas });
    // Catatan: seedS9 sudah punya belanja Sayur & Buah Rp150.000 pada 4 Nov di Bersama.
    const compSub = await muatInsightAnggaran(bersama, { categoryId: dapur });
    expect(compSub?.comparison).toMatchObject({
      days: 14,
      currentSpent: 250_000,
      previousSpent: 200_000,
      delta: 50_000,
    });

    // 6. Periode berbeda panjang: periode lalu 28 hari (25 Sep – 22 Okt), hari ini 22 Nov (30 hari penuh sudah lewat pada 23 Okt – 24 Nov).
    // N harus dipotong ke 28 hari pertama pada kedua periode!
    const akhirBulan = await ctxAt(clock.at('2026-11-22T10:00:00+07:00'), fx.n, 'pribadi');
    // Belanja pada hari ke-29 periode aktif (20 Nov): harus di luar jendela 28 hari pertama (23 Okt – 19 Nov)!
    await belanja(kopi, '2026-11-20', 99_000, { ruang: akhirBulan });
    const potong = await muatInsightAnggaran(akhirBulan, { categoryId: kopi });
    expect(potong?.comparison).toEqual({
      days: 28,
      currentFrom: '2026-10-23',
      currentTo: '2026-11-19',
      currentSpent: 300_000,
      previousFrom: '2026-09-25',
      previousTo: '2026-10-22',
      previousSpent: 420_000,
      delta: -120_000,
    });
  });

  it('simulasi: Wajib vs biasa, cadangan minimum nol, Aman Dipakai negatif, validasi rincian, dan tanpa mutasi data', async () => {
    // 1. Anggaran biasa: naik & turun tidak pernah mengubah Aman Dipakai.
    await anggarkan(kopi, 500_000, { wajib: false });
    await belanja(kopi, '2026-10-26', 100_000);
    await belanja(kopi, '2026-11-02', 100_000);
    await belanja(kopi, '2026-11-05', 100_000);

    const snapBiasa = must(await muatInsightAnggaran(ctx, { categoryId: kopi }), 'snapBiasa');
    expect(snapBiasa.wajib).toBe(false);
    for (const nominal of [700_000, 350_000, 200_000]) {
      const res = await simulasiAnggaran(ctx, {
        categoryId: kopi,
        nominal,
        versi: snapBiasa.versi,
      });
      expect(res?.simulation?.amanSimulasi).toBe(snapBiasa.amanAktual);
    }

    // 2. Anggaran Wajib: turun di bawah realisasi -> cadangan simulasi minimal nol (tidak negatif!).
    await anggarkan(kopi, 500_000, { wajib: true });
    const snapWajib = must(await muatInsightAnggaran(ctx, { categoryId: kopi }), 'snapWajib');
    const amanWajib = must(snapWajib.amanAktual, 'amanWajib');
    // Sisa lama = 200.000 -> cadangan lama = 200.000.
    // Turun ke 100.000 (spent = 300.000 -> sisa = -200.000) -> cadangan simulasi = 0, jadi Aman naik tepat 200.000 (bukan 400.000!).
    const turunWajib = await simulasiAnggaran(ctx, {
      categoryId: kopi,
      nominal: 100_000,
      versi: snapWajib.versi,
    });
    expect(turunWajib?.simulation).toMatchObject({
      remaining: -200_000,
      status: 'over',
      dailyLimit: 0,
      amanSimulasi: amanWajib + 200_000,
    });

    // 3. Aman Dipakai negatif (defisit): tetap negatif setelah simulasi Wajib.
    await anggarkan(kopi, 20_000_000, { wajib: true });
    const snapDefisit = must(await muatInsightAnggaran(ctx, { categoryId: kopi }), 'snapDefisit');
    const amanDefisit = must(snapDefisit.amanAktual, 'amanDefisit');
    expect(amanDefisit).toBeLessThan(0);
    const simDefisit = must(
      await simulasiAnggaran(ctx, {
        categoryId: kopi,
        nominal: 20_500_000,
        versi: snapDefisit.versi,
      }),
      'simDefisit',
    );
    const amanSimDefisit = must(simDefisit.simulation?.amanSimulasi, 'amanSimDefisit');
    expect(amanSimDefisit).toBe(amanDefisit - 500_000);
    expect(amanSimDefisit).toBeLessThan(0);

    // 4. Validasi batas alokasi rincian: nominal di bawah subAllocated ditolak.
    const bersama = await ctxAt(clock.at(TODAY), fx.n, 'bersama');
    const dapur = await categoryNamed(h, bersama.spaceId, 'Belanja Dapur');
    const sayur = await categoryNamed(h, bersama.spaceId, 'Sayur & Buah');
    await anggarkan(dapur, 600_000, { ruang: bersama });
    await anggarkan(sayur, 400_000, { ruang: bersama });
    const snapSub = must(await muatInsightAnggaran(bersama, { categoryId: dapur }), 'snapSub');
    expect(snapSub.subAllocated).toBe(400_000);

    const terlaluKecil = await simulasiAnggaran(bersama, {
      categoryId: dapur,
      nominal: 399_999,
      versi: snapSub.versi,
    });
    expect(terlaluKecil).toMatchObject({
      stale: false,
      simulation: null,
      validationError: 'sub_exceeds_parent',
    });

    const pasRincian = await simulasiAnggaran(bersama, {
      categoryId: dapur,
      nominal: 400_000,
      versi: snapSub.versi,
    });
    expect(pasRincian?.validationError).toBeUndefined();
    expect(pasRincian?.simulation?.budget).toBe(400_000);

    // 5. Pastikan simulasi TIDAK mengubah saldo, entri, tagihan, anggaran, atau tujuan tabungan.
    const { accountId: tabungan } = await createAccount(ctx, {
      clientId: randomUUID(),
      name: 'Dana Liburan',
      pocket: 'tabungan',
      walletType: 'bank',
      openingBalance: 1_000_000,
    });
    await createGoal(ctx, {
      clientId: randomUUID(),
      accountId: tabungan,
      name: 'Target Uji',
      target: 5_000_000,
      targetOn: '2027-06-01',
    });
    const sebelumBeranda = await loadBeranda(ctx);
    const sebelumRencana = await loadRencana(ctx);
    const sebelumTujuan = await loadTujuan(ctx);

    await simulasiAnggaran(ctx, {
      categoryId: kopi,
      nominal: 1_500_000,
      versi: snapDefisit.versi,
    });

    expect(await loadBeranda(ctx)).toEqual(sebelumBeranda);
    expect(await loadRencana(ctx)).toEqual(sebelumRencana);
    expect(await loadTujuan(ctx)).toEqual(sebelumTujuan);
  });

  it('regresi: anggaran periode lalu bukan bukti riwayat; pengguna baru tidak mendapat pembanding palsu', async () => {
    // Ruang dibuka 1 Okt (periode lalu mulai 25 Sep). Anggaran Kopi ada untuk 2026-10 dan 2026-11,
    // belanja hanya di periode ini: nol periode lalu BUKAN nol yang diketahui.
    await anggarkan(kopi, 600_000, { month: '2026-10' });
    await anggarkan(kopi, 600_000);
    await belanja(kopi, '2026-11-02', 330_000);
    const baru = must(await muatInsightAnggaran(ctx, { categoryId: kopi }), 'baru');
    expect(baru.comparison).toBeNull();

    // Ruang lama (entri 25 Sep). Kategori kustom dibuat di tengah periode lalu (10 Okt) dengan anggaran
    // periode lalu: tanpa jejak belanja sebanding, tetap tanpa pembanding.
    await bukaRiwayatLama(fx.n, 'pribadi', '2026-09-25');
    const tengah = await ctxAt(clock.at('2026-10-10T09:00:00+07:00'), fx.n, 'pribadi');
    const { categoryId: kustom } = await createCategory(tengah, {
      clientId: randomUUID(),
      type: 'expense',
      name: 'Hobi Tengah',
      icon: 'Star',
    });
    await anggarkan(kustom, 200_000, { month: '2026-10' });
    await anggarkan(kustom, 200_000);
    await belanja(kustom, '2026-11-03', 100_000);
    expect((await muatInsightAnggaran(ctx, { categoryId: kustom }))?.comparison).toBeNull();
  });

  it('versi: belanja pasangan di kategori lain tidak membuat anggaran biasa usang; anggaran Wajib tetap usang', async () => {
    const bersamaN = await ctxAt(clock.at(TODAY), fx.n, 'bersama');
    const bersamaF = await ctxAt(clock.at(TODAY), fx.f, 'bersama');
    const dapur = await categoryNamed(h, bersamaN.spaceId, 'Belanja Dapur');
    const lain = await categoryNamed(h, bersamaN.spaceId, 'Listrik & Air');
    await anggarkan(dapur, 500_000, { ruang: bersamaN });
    const biasa = must(await muatInsightAnggaran(bersamaN, { categoryId: dapur }), 'biasa');
    await belanja(lain, '2026-11-05', 40_000, { ruang: bersamaF, accountId: fx.ids.kas });
    const sesudahBiasa = must(
      await simulasiAnggaran(bersamaN, {
        categoryId: dapur,
        nominal: 600_000,
        versi: biasa.versi,
      }),
      'sesudahBiasa',
    );
    expect(sesudahBiasa.stale).toBe(false);

    await anggarkan(dapur, 500_000, { ruang: bersamaN, wajib: true });
    const wajib = must(await muatInsightAnggaran(bersamaN, { categoryId: dapur }), 'wajib');
    await belanja(lain, '2026-11-05', 40_000, { ruang: bersamaF, accountId: fx.ids.kas });
    const sesudahWajib = must(
      await simulasiAnggaran(bersamaN, {
        categoryId: dapur,
        nominal: 600_000,
        versi: wajib.versi,
      }),
      'sesudahWajib',
    );
    expect(sesudahWajib.stale).toBe(true);
  });

  it('dua pengguna, akses lintas ruang ditolak, perubahan oleh pasangan, dan pergantian periode menghasilkan stale', async () => {
    const bersamaN = await ctxAt(clock.at(TODAY), fx.n, 'bersama');
    const bersamaF = await ctxAt(clock.at(TODAY), fx.f, 'bersama');
    const pribadiF = await ctxAt(clock.at(TODAY), fx.f, 'pribadi');
    const dapur = await categoryNamed(h, bersamaN.spaceId, 'Belanja Dapur');
    await anggarkan(dapur, 500_000, { ruang: bersamaN });
    await anggarkan(kopi, 375_000, { ruang: ctx });

    // Akses lintas ruang ditolak (DK404 -> NotInSpaceError).
    await expect(muatInsightAnggaran(bersamaN, { categoryId: kopi })).rejects.toBeInstanceOf(
      NotInSpaceError,
    );
    await expect(muatInsightAnggaran(pribadiF, { categoryId: kopi })).rejects.toBeInstanceOf(
      NotInSpaceError,
    );
    await expect(muatInsightAnggaran(ctx, { categoryId: dapur })).rejects.toBeInstanceOf(
      NotInSpaceError,
    );
    await expect(
      simulasiAnggaran(bersamaF, { categoryId: kopi, nominal: 500_000 }),
    ).rejects.toBeInstanceOf(NotInSpaceError);

    // Novanda membuka panel di Bersama.
    const snapN = must(await muatInsightAnggaran(bersamaN, { categoryId: dapur }), 'snapN');

    // Farida mengubah anggaran di Bersama -> simulasi Novanda dengan versi lama menandai stale + memuat angka baru.
    await anggarkan(dapur, 650_000, { ruang: bersamaF });
    const sesudahUbahAnggaran = must(
      await simulasiAnggaran(bersamaN, {
        categoryId: dapur,
        nominal: 700_000,
        versi: snapN.versi,
      }),
      'sesudahUbahAnggaran',
    );
    expect(sesudahUbahAnggaran).toMatchObject({
      stale: true,
      simulation: null,
      snapshot: { budget: 650_000 },
    });

    // Farida mencatat pengeluaran baru -> versi dari snapshot terbaru ikut basi.
    await belanja(dapur, '2026-11-05', 50_000, { ruang: bersamaF, accountId: fx.ids.kas });
    const sesudahBelanja = must(
      await simulasiAnggaran(bersamaN, {
        categoryId: dapur,
        nominal: 700_000,
        versi: sesudahUbahAnggaran.snapshot.versi,
      }),
      'sesudahBelanja',
    );
    expect(sesudahBelanja.stale).toBe(true);
    expect(sesudahBelanja.snapshot.spent).toBe(200_000);

    // Dengan versi terbaru, simulasi berhasil.
    const ulang = must(
      await simulasiAnggaran(bersamaN, {
        categoryId: dapur,
        nominal: 700_000,
        versi: sesudahBelanja.snapshot.versi,
      }),
      'ulang',
    );
    expect(ulang.stale).toBe(false);
    expect(ulang.simulation?.remaining).toBe(500_000);

    // Pergantian periode: maju ke periode Desember dan anggarkan kategori sama -> versi November jadi stale!
    const desemberN = await ctxAt(clock.at('2026-11-26T10:00:00+07:00'), fx.n, 'bersama');
    await anggarkan(dapur, 650_000, { ruang: desemberN, month: '2026-12' });
    const gantiPeriode = await simulasiAnggaran(desemberN, {
      categoryId: dapur,
      nominal: 700_000,
      versi: ulang.snapshot.versi,
    });
    expect(gantiPeriode).toMatchObject({
      stale: true,
      simulation: null,
      snapshot: { periodFrom: '2026-11-25', periodTo: '2026-12-22' },
    });
  });
});
