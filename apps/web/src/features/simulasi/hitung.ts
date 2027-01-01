/**
 * Hitungan simulasi publik di `/` ("Bisa beli sekarang?") dan `/berdua` ("Berapa bagianku?").
 * Fungsi murni, rupiah bulat, jalan di perangkat pengunjung. Rumusnya sama dengan aplikasi:
 * - Bisa Beli?: `server/ledger/bisa-beli.ts` + `api.safe_to_spend` (0120): aman = saldo - tagihan -
 *   anggaran wajib; sesudah = aman - harga; per hari = lantai(maks(sesudah, 0) / hari); kurang =
 *   maks(-sesudah, 0); hari = tanggal gajian - hari ini (>= 1).
 * - Porsi: `app.goal_share_calc` (0164): porsi rupiah = lantai(persen x target / 100), sisa
 *   pembulatan ke pemilik ruang; sisa porsi = maks(porsi - setoran, 0); lebih = maks(setoran - porsi, 0).
 */

/** Batas atas isian uang: Rp 10 triliun, sama dengan batas harga di aplikasi. */
export const MAKS_RUPIAH = 10_000_000_000_000;
/** Hari sampai gajian paling jauh yang bisa diisi (tiga angka). */
export const MAKS_HARI = 366;

export function batasi(n: number | null, maks: number): number | null {
  if (n === null || !Number.isFinite(n)) return null;
  return Math.min(Math.max(Math.trunc(n), 0), maks);
}

export interface MasukanBeli {
  saldo: number | null;
  /** Kosong dianggap Rp 0. */
  tagihan: number | null;
  /** Kosong dianggap Rp 0. */
  wajib: number | null;
  hari: number | null;
  harga: number | null;
}

export type HasilBeli =
  | { kind: 'belum'; perlu: 'saldo' | 'hari' | 'harga' }
  | {
      kind: 'hasil';
      /** Uang aman dipakai sebelum membeli; negatif bila saldo belum menutup kewajiban. */
      aman: number;
      sesudah: number;
      hari: number;
      perHari: number;
      kurang: number;
      bisa: boolean;
      /** Tepat habis: bisa, tetapi tidak ada sisa. */
      habis: boolean;
    };

export function hitungBeli(m: MasukanBeli): HasilBeli {
  const saldo = batasi(m.saldo, MAKS_RUPIAH);
  if (saldo === null) return { kind: 'belum', perlu: 'saldo' };
  const hari = batasi(m.hari, MAKS_HARI);
  if (hari === null || hari < 1) return { kind: 'belum', perlu: 'hari' };
  const harga = batasi(m.harga, MAKS_RUPIAH);
  if (harga === null || harga < 1) return { kind: 'belum', perlu: 'harga' };
  const tagihan = batasi(m.tagihan, MAKS_RUPIAH) ?? 0;
  const wajib = batasi(m.wajib, MAKS_RUPIAH) ?? 0;
  const aman = saldo - tagihan - wajib;
  const sesudah = aman - harga;
  const kurang = Math.max(-sesudah, 0);
  return {
    kind: 'hasil',
    aman,
    sesudah,
    hari,
    perHari: Math.floor(Math.max(sesudah, 0) / hari),
    kurang,
    bisa: kurang === 0,
    habis: sesudah === 0,
  };
}

export interface MasukanPorsi {
  target: number | null;
  /** Persen porsi kamu, bilangan bulat 0..100; pasangan = 100 - kamu. */
  kamuPersen: number | null;
  /** Kosong dianggap Rp 0. */
  setorKamu: number | null;
  setorPasangan: number | null;
}

export interface Orang {
  persen: number;
  porsi: number;
  setor: number;
  sisa: number;
  lebih: number;
}

export type HasilPorsi =
  | { kind: 'belum'; perlu: 'target' | 'porsi' }
  | {
      kind: 'hasil';
      target: number;
      kamu: Orang;
      pasangan: Orang;
      terkumpul: number;
      /** 0..100, dibulatkan ke bawah. */
      progres: number;
      tercapai: boolean;
    };

export function hitungPorsi(m: MasukanPorsi): HasilPorsi {
  const target = batasi(m.target, MAKS_RUPIAH);
  if (target === null || target < 1) return { kind: 'belum', perlu: 'target' };
  const persen = m.kamuPersen;
  if (persen === null || !Number.isInteger(persen) || persen < 0 || persen > 100) {
    return { kind: 'belum', perlu: 'porsi' };
  }
  const setorKamu = batasi(m.setorKamu, MAKS_RUPIAH) ?? 0;
  const setorPasangan = batasi(m.setorPasangan, MAKS_RUPIAH) ?? 0;
  const persenPasangan = 100 - persen;
  // Pasangan dibulatkan ke bawah; sisa pembulatan jatuh ke kamu (pemilik ruang di aplikasi).
  const porsiPasangan = Math.floor((persenPasangan * target) / 100);
  const porsiKamu = target - porsiPasangan;
  const orang = (p: number, porsi: number, setor: number): Orang => ({
    persen: p,
    porsi,
    setor,
    sisa: Math.max(porsi - setor, 0),
    lebih: Math.max(setor - porsi, 0),
  });
  const terkumpul = setorKamu + setorPasangan;
  return {
    kind: 'hasil',
    target,
    kamu: orang(persen, porsiKamu, setorKamu),
    pasangan: orang(persenPasangan, porsiPasangan, setorPasangan),
    terkumpul,
    progres: Math.min(100, Math.floor((terkumpul * 100) / target)),
    tercapai: terkumpul >= target,
  };
}
