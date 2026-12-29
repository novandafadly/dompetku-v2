import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadBeranda } from '../beranda';
import { muatPemetaan, periksaPemetaan, terapkanPemetaan, pemetaanSchema } from '../pemetaan';
import {
  archiveBill,
  createBill,
  loadRencana,
  payBill,
  setBudget,
  setOccurrenceSkipped,
} from '../rencana';
import { archiveCategory, createAccount, createEntry } from '../write';
import { createLedgerHarness, resetLedger } from './harness';
import {
  categoryNamed,
  clockEnv,
  ctxAt,
  seedS9,
  TODAY,
  type Clock,
  type S9Fixture,
  type Ctx,
} from './s9';

const h = createLedgerHarness();
let clock: Clock;
let fx: S9Fixture;
let ctx: Ctx;
const month = '2026-11';
beforeEach(async () => {
  await resetLedger(h);
  clock = await clockEnv(h);
  fx = await seedS9(h, clock);
  ctx = await ctxAt(clock.at(TODAY), fx.n, 'pribadi');
});
afterEach(() => clock.restore());
afterAll(() => h.close());

const rencana = (versi: string, pilihan: unknown) =>
  pemetaanSchema.parse({
    month,
    versi,
    pendapatan: '10jt',
    kebutuhan: 50,
    keinginan: 30,
    tabungan: 20,
    pilihan,
  });
const pilih = (categoryId: string, nominal: string, kelompok = 'kebutuhan') => ({
  categoryId,
  nominal,
  kelompok,
});

describe('Pemetaan anggaran', () => {
  it('memeriksa dahulu, menjaga Wajib dan kelompok lain, konfirmasi ulang tidak menimpa', async () => {
    const awal = await loadRencana(ctx);
    const { versi, kategori } = await muatPemetaan(ctx, { month });
    expect(kategori.find((k) => k.categoryId === fx.ids.kesehatan)).toMatchObject({
      wajib: true,
      lama: 500_000,
      terpakai: 100_000,
      saran: 'kebutuhan',
      riwayat: null,
    });
    expect(kategori.find((k) => k.categoryId === fx.ids.tagihanCat)?.tagihan).toBe(true);
    const hiburan = await categoryNamed(h, ctx.spaceId, 'Hiburan');
    const input = rencana(versi, [
      pilih(fx.ids.kesehatan, '600rb'),
      pilih(hiburan, '1jt', 'keinginan'),
    ]);
    expect(await periksaPemetaan(ctx, input)).toMatchObject({
      kebutuhan: { target: 5_000_000, dialokasikan: 600_000, sisa: 4_400_000 },
      keinginan: { target: 3_000_000, dialokasikan: 1_000_000, sisa: 2_000_000 },
      diLuar: 2_300_000,
      sisaTotal: 3_615_000,
      tabungan: 2_000_000,
      konflik: [],
    });
    expect(await loadRencana(ctx)).toEqual(awal);
    await terapkanPemetaan(ctx, input);
    const setelah = await muatPemetaan(ctx, { month });
    expect(setelah.kategori.find((k) => k.categoryId === fx.ids.kesehatan)).toMatchObject({
      wajib: true,
      lama: 600_000,
      kelompok: 'kebutuhan',
    });
    expect(setelah.kategori.find((k) => k.categoryId === hiburan)).toMatchObject({
      wajib: false,
      lama: 1_000_000,
      kelompok: 'keinginan',
    });
    expect((await loadBeranda(ctx)).safe.budgetWajibRemaining).toBe(500_000);
    await expect(terapkanPemetaan(ctx, input)).rejects.toMatchObject({ code: 'DK409' });
    expect(await muatPemetaan(ctx, { month })).toEqual(setelah);
    const lanjut = rencana(setelah.versi, [pilih(fx.ids.kesehatan, '700rb')]);
    expect((await periksaPemetaan(ctx, lanjut)).keinginan.dialokasikan).toBe(1_000_000);
  });
  it('menolak benturan batas pos, total, ID asing, duplikat, dan pergantian periode', async () => {
    const { versi } = await muatPemetaan(ctx, { month });
    const awal = await loadRencana(ctx);
    const baris = pilih(fx.ids.kesehatan, '500rb');
    expect(() => rencana(versi, [baris, baris])).toThrow();
    const lain = await ctxAt(ctx.pools, fx.f, 'pribadi');
    const asing = await categoryNamed(h, lain.spaceId, 'Kesehatan');
    await expect(
      periksaPemetaan(ctx, rencana(versi, [pilih(asing, '500rb')])),
    ).rejects.toMatchObject({ code: 'DK409' });
    const hiburan = await categoryNamed(h, ctx.spaceId, 'Hiburan');
    const gabungan = rencana(versi, [
      pilih(fx.ids.kesehatan, '5jt'),
      pilih(hiburan, '1jt', 'keinginan'),
    ]);
    expect(await periksaPemetaan(ctx, gabungan)).toMatchObject({
      kebutuhan: { sisa: 0 },
      keinginan: { sisa: 2_000_000 },
      diLuar: 2_300_000,
      sisaTotal: -785_000,
    });
    await expect(terapkanPemetaan(ctx, gabungan)).rejects.toMatchObject({ code: 'DK409' });
    const besar = rencana(versi, [pilih(fx.ids.kesehatan, '6jt')]);
    expect((await periksaPemetaan(ctx, besar)).konflik.length).toBeGreaterThan(0);
    await expect(terapkanPemetaan(ctx, besar)).rejects.toMatchObject({ code: 'DK409' });
    await expect(muatPemetaan(ctx, { month: '2026-12' })).rejects.toMatchObject({ code: 'DK409' });
    await expect(muatPemetaan({ ...ctx, userId: fx.f.id }, { month })).rejects.toMatchObject({
      code: 'DK404',
    });
    expect(await loadRencana(ctx)).toEqual(awal);
  });
  it('anggaran berubah atau kategori diarsipkan antara periksa dan terapkan, tidak ada perubahan parsial', async () => {
    const { versi } = await muatPemetaan(ctx, { month });
    const input = rencana(versi, [
      pilih(fx.ids.kesehatan, '700rb'),
      pilih(fx.ids.kanariCat, '1jt'),
    ]);
    expect((await periksaPemetaan(ctx, input)).konflik).toEqual([]);
    await archiveCategory(ctx, { categoryId: fx.ids.kanariCat });
    await expect(terapkanPemetaan(ctx, input)).rejects.toMatchObject({ code: 'DK409' });
    const kini = await muatPemetaan(ctx, { month });
    expect(kini.kategori.some((k) => k.categoryId === fx.ids.kanariCat)).toBe(false);
    const baru = rencana(kini.versi, [pilih(fx.ids.kesehatan, '700rb')]);
    expect((await periksaPemetaan(ctx, baru)).diLuar).toBe(2_300_000);
    await setBudget(ctx, { categoryId: fx.ids.kesehatan, month, wajib: true, amount: 900_000 });
    await expect(terapkanPemetaan(ctx, baru)).rejects.toMatchObject({ code: 'DK409' });
    expect((await loadBeranda(ctx)).safe.budgetWajibRemaining).toBe(800_000);
  });
  it('Sayur & Buah masuk Belanja Dapur satu kali, batas induk tidak boleh di bawah rincian', async () => {
    const ruang = await ctxAt(ctx.pools, fx.n, 'bersama');
    const induk = await categoryNamed(h, ruang.spaceId, 'Belanja Dapur');
    const anak = await categoryNamed(h, ruang.spaceId, 'Sayur & Buah');
    await setBudget(ruang, { month, categoryId: induk, amount: 1_500_000, wajib: false });
    await setBudget(ruang, { month, categoryId: anak, amount: 400_000, wajib: false });
    const { kategori, versi } = await muatPemetaan(ruang, { month });
    expect(kategori.some((k) => k.categoryId === anak)).toBe(false);
    expect(kategori.find((k) => k.categoryId === induk)).toMatchObject({
      rincian: 400_000,
      terpakai: 150_000,
    });
    expect((await periksaPemetaan(ruang, rencana(versi, [pilih(induk, '1,5jt')]))).sisaTotal).toBe(
      6_500_000,
    );
    await expect(
      terapkanPemetaan(ruang, rencana(versi, [pilih(anak, '1jt')])),
    ).rejects.toMatchObject({ code: 'DK409' });
    const kecil = rencana(versi, [pilih(induk, '399rb')]);
    expect((await periksaPemetaan(ruang, kecil)).konflik.length).toBeGreaterThan(0);
    await expect(terapkanPemetaan(ruang, kecil)).rejects.toMatchObject({ code: 'DK409' });
  });
  it('riwayat memakai tiga periode gajian tuntas dan hanya kategori dengan data ketiganya', async () => {
    const lama = await ctxAt(clock.at('2026-07-01T10:00:00+07:00'), fx.n, 'pribadi');
    const { accountId } = await createAccount(lama, {
      clientId: randomUUID(),
      name: 'Tunai',
      pocket: 'operasional',
      walletType: 'cash',
      openingBalance: 3_000_000,
    });
    for (const [occurredOn, amount] of [
      ['2026-07-29', 100_000],
      ['2026-09-03', 200_000],
      ['2026-10-22', 300_000],
    ] as const) {
      await createEntry(ctx, {
        clientId: randomUUID(),
        categoryId: fx.ids.kesehatan,
        kind: 'expense',
        accountId,
        occurredOn,
        amount,
      });
    }
    const { kategori, sumber } = await muatPemetaan(ctx, { month });
    expect(kategori.find((k) => k.categoryId === fx.ids.kesehatan)?.riwayat).toBe(200_000);
    expect(kategori.find((k) => k.categoryId === fx.ids.makan)?.riwayat).toBeNull();
    expect(sumber).toContain('Okt');
  });
  it('tagihan yang baru mulai periode depan belum memengaruhi saran', async () => {
    const hiburan = await categoryNamed(h, ctx.spaceId, 'Hiburan');
    await createBill(ctx, {
      clientId: randomUUID(),
      categoryId: hiburan,
      amount: 100_000,
      name: 'Langganan baru',
      dayOfMonth: 10,
      startsOn: '2026-12-01',
      accountId: fx.ids.bca,
    });
    const { kategori } = await muatPemetaan(ctx, { month });
    expect(kategori.find((k) => k.categoryId === hiburan)?.tagihan).toBe(false);
  });
  it('dua konfirmasi serentak hanya dapat memakai versi awal sekali', async () => {
    const { versi } = await muatPemetaan(ctx, { month });
    const hasil = await Promise.allSettled(
      ['600rb', '700rb'].map((jumlah) =>
        terapkanPemetaan(ctx, rencana(versi, [pilih(fx.ids.kesehatan, jumlah, 'keinginan')])),
      ),
    );
    expect(hasil.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(hasil.find((r) => r.status === 'rejected')).toMatchObject({ reason: { code: 'DK409' } });
    const berikut = await ctxAt(clock.at('2026-12-03T10:00:00+07:00'), fx.n, 'pribadi');
    const { kategori } = await muatPemetaan(berikut, { month: '2026-12' });
    expect(kategori.find((k) => k.categoryId === fx.ids.kesehatan)).toMatchObject({
      lama: null,
      kelompok: null,
      saran: 'keinginan',
    });
  });

  describe('tagihan periode ini', () => {
    const kunci = (r: Awaited<ReturnType<typeof periksaPemetaan>>) =>
      r.kebutuhan.sisa + r.keinginan.sisa - r.diLuar - r.tagihan.total;
    const occurrence = async (billId: string) => {
      const { rows } = await h.admin.query<{ id: string }>(
        "select id from app.bill_occurrences where bill_id = $1 and due_on between '2026-10-25' and '2026-11-24'",
        [billId],
      );
      if (rows.length !== 1 || !rows[0]) throw new Error('kemunculan tidak ada');
      return rows[0].id;
    };
    const tambah = async (nama: string, kategori: string, amount: number) =>
      (
        await createBill(ctx, {
          clientId: randomUUID(),
          name: nama,
          amount,
          categoryId: kategori,
          dayOfMonth: 12,
          startsOn: '2026-11-01',
          accountId: fx.ids.bca,
        })
      ).billId;

    it('mengurangi Belum dialokasikan sekali per tagihan, lewati dan arsip tidak, bayar tetap', async () => {
      const periksa = async () => {
        const { versi } = await muatPemetaan(ctx, { month });
        return periksaPemetaan(ctx, rencana(versi, [pilih(fx.ids.kesehatan, '600rb')]));
      };
      const dasar = await periksa();
      expect(dasar.tagihan).toEqual({
        baris: [{ categoryId: fx.ids.tagihanCat, nama: 'Cicilan & Tagihan', jumlah: 485_000 }],
        total: 485_000,
      });
      expect(dasar.sisaTotal).toBe(kunci(dasar));
      const hiburan2 = await categoryNamed(h, ctx.spaceId, 'Hiburan');
      const besar = await tambah('Kontrakan uji', hiburan2, 4_000_000);
      const dua = await periksa();
      expect(dua.tagihan.total).toBe(4_485_000);
      expect(dua.tagihan.baris.map((t) => t.nama)).toEqual(['Cicilan & Tagihan', 'Hiburan']);
      expect(dua.sisaTotal).toBe(dasar.sisaTotal - 4_000_000);
      // Sudah dibayar tetap dihitung: uangnya bagian dari pendapatan periode ini.
      await payBill(ctx, { clientId: randomUUID(), occurrenceId: await occurrence(besar) });
      expect((await periksa()).tagihan.total).toBe(4_485_000);
      // Dilewati tidak dihitung (tidak ada yang dibayar), batal lewati kembali dihitung.
      const kecil = await occurrence(fx.ids.bill);
      await setOccurrenceSkipped(ctx, kecil, true);
      expect((await periksa()).tagihan.total).toBe(4_000_000);
      await setOccurrenceSkipped(ctx, kecil, false);
      // Tagihan diarsipkan tidak dihitung.
      await archiveBill(ctx, besar);
      expect((await periksa()).tagihan.total).toBe(485_000);
    });

    it('anggaran di induk yang sama menutup tagihan sebesar nominalnya, hanya selisih yang dihitung', async () => {
      const hiburan = await categoryNamed(h, ctx.spaceId, 'Hiburan');
      await tambah('Kontrakan uji', hiburan, 4_000_000);
      const selisih = async (pilihan: ReturnType<typeof pilih>[]) => {
        const { versi } = await muatPemetaan(ctx, { month });
        const r = await periksaPemetaan(
          ctx,
          rencana(versi, [pilih(fx.ids.kesehatan, '600rb'), ...pilihan]),
        );
        return {
          hiburan: r.tagihan.baris.find((t) => t.categoryId === hiburan)?.jumlah ?? 0,
          sisa: r.sisaTotal,
        };
      };
      const tanpa = await selisih([]);
      expect(tanpa.hiburan).toBe(4_000_000);
      // Di bawah tagihan: hanya kekurangannya yang tersisa, Belum dialokasikan tidak melonjak.
      const bawah = await selisih([pilih(hiburan, '100rb', 'keinginan')]);
      expect(bawah.hiburan).toBe(3_900_000);
      expect(bawah.sisa).toBe(tanpa.sisa);
      // Sama dengan atau di atas tagihan: tagihan tidak dihitung lagi, anggaran yang menanggungnya.
      expect((await selisih([pilih(hiburan, '4jt', 'keinginan')])).hiburan).toBe(0);
      const atas = await selisih([pilih(hiburan, '5jt', 'keinginan')]);
      expect(atas.hiburan).toBe(0);
      expect(atas.sisa).toBe(tanpa.sisa - 1_000_000);
      // Anggaran lama yang tidak ikut dipilih juga menutup tagihan sebesar nominalnya.
      await setBudget(ctx, {
        categoryId: hiburan,
        month: '2026-11',
        amount: 100_000,
        wajib: false,
      });
      expect((await selisih([])).hiburan).toBe(3_900_000);
      await setBudget(ctx, {
        categoryId: hiburan,
        month: '2026-11',
        amount: 6_000_000,
        wajib: false,
      });
      expect((await selisih([])).hiburan).toBe(0);
    });

    it('tagihan yang membuat sisa minus muncul sebagai konflik dan ikut versi', async () => {
      const { versi } = await muatPemetaan(ctx, { month });
      const input = rencana(versi, [pilih(fx.ids.kesehatan, '600rb')]);
      expect((await periksaPemetaan(ctx, input)).konflik).toEqual([]);
      const hiburan2 = await categoryNamed(h, ctx.spaceId, 'Hiburan');
      for (const nama of ['Satu', 'Dua', 'Tiga']) await tambah(nama, hiburan2, 4_000_000);
      // Versi lama ditolak: tagihan berubah sejak pratinjau.
      await expect(periksaPemetaan(ctx, input)).rejects.toMatchObject({ code: 'DK409' });
      const baru = await muatPemetaan(ctx, { month });
      expect(baru.versi).not.toBe(versi);
      const review = await periksaPemetaan(
        ctx,
        rencana(baru.versi, [pilih(fx.ids.kesehatan, '600rb')]),
      );
      expect(review.sisaTotal).toBeLessThan(0);
      expect(review.konflik.join(' ')).toContain('tagihan periode ini');
      await expect(
        terapkanPemetaan(ctx, rencana(baru.versi, [pilih(fx.ids.kesehatan, '600rb')])),
      ).rejects.toMatchObject({ code: 'DK409' });
    });
  });
});
