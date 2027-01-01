import { describe, expect, it } from 'vitest';
import { hitungBeli, hitungPorsi, MAKS_RUPIAH } from './hitung';

const dasar = { saldo: 4_500_000, tagihan: 1_200_000, wajib: 800_000, hari: 10, harga: 1_500_000 };

describe('hitungBeli', () => {
  it('contoh dokumen: aman Rp2.500.000, tiket Rp1.500.000, sisa Rp100.000 per hari', () => {
    expect(hitungBeli(dasar)).toEqual({
      kind: 'hasil',
      aman: 2_500_000,
      sesudah: 1_000_000,
      hari: 10,
      perHari: 100_000,
      kurang: 0,
      bisa: true,
      habis: false,
    });
  });
  it('jaket Rp200.000 per hari', () => {
    const r = hitungBeli({ ...dasar, harga: 500_000 });
    expect(r).toMatchObject({ kind: 'hasil', sesudah: 2_000_000, perHari: 200_000 });
  });
  it('ponsel: belum bisa, kurang Rp500.000, per hari 0', () => {
    const r = hitungBeli({ ...dasar, harga: 3_000_000 });
    expect(r).toMatchObject({ kurang: 500_000, bisa: false, perHari: 0, sesudah: -500_000 });
  });
  it('tepat habis: bisa, habis, per hari 0', () => {
    expect(hitungBeli({ ...dasar, harga: 2_500_000 })).toMatchObject({
      bisa: true,
      habis: true,
      kurang: 0,
      perHari: 0,
    });
  });
  it('per hari dibulatkan ke bawah seperti SQL', () => {
    expect(hitungBeli({ ...dasar, harga: 1_499_999, hari: 3 })).toMatchObject({
      sesudah: 1_000_001,
      perHari: 333_333,
    });
  });
  it('satu hari: seluruh sisa', () => {
    expect(hitungBeli({ ...dasar, hari: 1 })).toMatchObject({ perHari: 1_000_000 });
  });
  it('aman negatif sebelum membeli: belum bisa, kurang = harga + minus', () => {
    const r = hitungBeli({ ...dasar, saldo: 1_000_000, harga: 100_000 });
    expect(r).toMatchObject({
      aman: -1_000_000,
      sesudah: -1_100_000,
      kurang: 1_100_000,
      bisa: false,
    });
  });
  it('tagihan dan anggaran kosong = 0', () => {
    expect(hitungBeli({ ...dasar, tagihan: null, wajib: null })).toMatchObject({ aman: 4_500_000 });
  });
  it('kosong atau nol: belum bisa dihitung, bukan angka', () => {
    expect(hitungBeli({ ...dasar, saldo: null })).toEqual({ kind: 'belum', perlu: 'saldo' });
    expect(hitungBeli({ ...dasar, hari: null })).toEqual({ kind: 'belum', perlu: 'hari' });
    expect(hitungBeli({ ...dasar, hari: 0 })).toEqual({ kind: 'belum', perlu: 'hari' });
    expect(hitungBeli({ ...dasar, harga: null })).toEqual({ kind: 'belum', perlu: 'harga' });
    expect(hitungBeli({ ...dasar, harga: 0 })).toEqual({ kind: 'belum', perlu: 'harga' });
  });
  it('saldo Rp0 sah: hasil dengan kurang', () => {
    expect(hitungBeli({ ...dasar, saldo: 0 })).toMatchObject({ kind: 'hasil', bisa: false });
  });
  it('nilai sangat besar: dibatasi, tanpa NaN atau Infinity', () => {
    const r = hitungBeli({
      saldo: Number.MAX_SAFE_INTEGER,
      tagihan: 0,
      wajib: 0,
      hari: 999,
      harga: Number.MAX_SAFE_INTEGER,
    });
    expect(r).toMatchObject({ kind: 'hasil', hari: 366, sesudah: 0, bisa: true });
    if (r.kind === 'hasil') {
      for (const v of [r.aman, r.sesudah, r.perHari, r.kurang])
        expect(Number.isSafeInteger(v)).toBe(true);
    }
    const b = hitungBeli({ saldo: MAKS_RUPIAH, tagihan: 0, wajib: 0, hari: 1, harga: 1 });
    expect(b).toMatchObject({ perHari: MAKS_RUPIAH - 1 });
  });
  it('NaN dan Infinity dianggap kosong', () => {
    expect(hitungBeli({ ...dasar, saldo: Number.NaN })).toEqual({ kind: 'belum', perlu: 'saldo' });
    expect(hitungBeli({ ...dasar, harga: Number.POSITIVE_INFINITY })).toEqual({
      kind: 'belum',
      perlu: 'harga',
    });
  });
});

const porsi = {
  target: 10_000_000,
  kamuPersen: 60,
  setorKamu: 2_000_000,
  setorPasangan: 1_000_000,
};

describe('hitungPorsi', () => {
  it.each([
    [50, 3_000_000, 4_000_000],
    [60, 4_000_000, 3_000_000],
    [70, 5_000_000, 2_000_000],
  ])('contoh %i: sisa kamu %i, sisa pasangan %i', (persen, kamu, pasangan) => {
    const r = hitungPorsi({ ...porsi, kamuPersen: persen });
    expect(r).toMatchObject({ kind: 'hasil', progres: 30, tercapai: false });
    if (r.kind === 'hasil') {
      expect(r.kamu.sisa).toBe(kamu);
      expect(r.pasangan.sisa).toBe(pasangan);
    }
  });
  it('pembulatan: pasangan ke bawah, sisa ke kamu, jumlah porsi = target', () => {
    const r = hitungPorsi({
      ...porsi,
      target: 1_000_001,
      kamuPersen: 50,
      setorKamu: 0,
      setorPasangan: 0,
    });
    if (r.kind !== 'hasil') throw new Error('hasil');
    expect(r.pasangan.porsi).toBe(500_000);
    expect(r.kamu.porsi).toBe(500_001);
    expect(r.kamu.porsi + r.pasangan.porsi).toBe(r.target);
  });
  it('setoran melebihi porsi: sisa 0, lebih tercatat, porsi pasangan tidak berubah', () => {
    const r = hitungPorsi({ ...porsi, setorKamu: 7_000_000 });
    if (r.kind !== 'hasil') throw new Error('hasil');
    expect(r.kamu).toMatchObject({ sisa: 0, lebih: 1_000_000 });
    expect(r.pasangan).toMatchObject({ porsi: 4_000_000, sisa: 3_000_000, lebih: 0 });
  });
  it('porsi 0% dan 100%', () => {
    const nol = hitungPorsi({ ...porsi, kamuPersen: 0 });
    if (nol.kind !== 'hasil') throw new Error('hasil');
    expect(nol.kamu).toMatchObject({ porsi: 0, sisa: 0, lebih: 2_000_000 });
    expect(nol.pasangan.porsi).toBe(10_000_000);
    const penuh = hitungPorsi({ ...porsi, kamuPersen: 100 });
    if (penuh.kind !== 'hasil') throw new Error('hasil');
    expect(penuh.pasangan.porsi).toBe(0);
    expect(penuh.kamu.porsi).toBe(10_000_000);
  });
  it('target tercapai: progres dibatasi 100', () => {
    const r = hitungPorsi({ ...porsi, setorKamu: 9_000_000, setorPasangan: 9_000_000 });
    expect(r).toMatchObject({ progres: 100, tercapai: true });
  });
  it('progres dibulatkan ke bawah', () => {
    const r = hitungPorsi({ ...porsi, setorKamu: 3_333_333, setorPasangan: 0 });
    expect(r).toMatchObject({ progres: 33 });
  });
  it('setoran kosong = 0', () => {
    expect(hitungPorsi({ ...porsi, setorKamu: null, setorPasangan: null })).toMatchObject({
      terkumpul: 0,
      progres: 0,
    });
  });
  it('target kosong/0 atau porsi tidak sah: belum bisa dihitung', () => {
    expect(hitungPorsi({ ...porsi, target: null })).toEqual({ kind: 'belum', perlu: 'target' });
    expect(hitungPorsi({ ...porsi, target: 0 })).toEqual({ kind: 'belum', perlu: 'target' });
    for (const p of [null, -1, 101, 50.5, Number.NaN]) {
      expect(hitungPorsi({ ...porsi, kamuPersen: p })).toEqual({ kind: 'belum', perlu: 'porsi' });
    }
  });
  it('target sangat besar: bilangan bulat aman', () => {
    const r = hitungPorsi({ ...porsi, target: Number.MAX_SAFE_INTEGER, kamuPersen: 99 });
    if (r.kind !== 'hasil') throw new Error('hasil');
    expect(r.target).toBe(MAKS_RUPIAH);
    for (const v of [r.kamu.porsi, r.pasangan.porsi, r.kamu.sisa, r.progres]) {
      expect(Number.isSafeInteger(v)).toBe(true);
    }
    expect(r.kamu.porsi + r.pasangan.porsi).toBe(MAKS_RUPIAH);
  });
});
