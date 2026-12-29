export type Kelompok = 'kebutuhan' | 'keinginan';

export interface KategoriPemetaan {
  categoryId: string;
  nama: string;
  lama: number | null;
  kelompok: Kelompok | null;
  saran: Kelompok | null;
  wajib: boolean;
  tagihan: boolean;
  rincian: number;
  terpakai: number;
  riwayat: number | null;
}

/** Tagihan periode ini per kategori induk. Di tinjauan: hanya selisih yang melebihi anggaran yang berlaku. */
export interface TagihanPemetaan {
  categoryId: string;
  nama: string;
  jumlah: number;
}

export interface DaftarPemetaan {
  versi: string;
  kategori: KategoriPemetaan[];
  sumber: string;
  tagihan: TagihanPemetaan[];
}

export interface InputPemetaan {
  month: string;
  versi: string;
  pendapatan: string;
  kebutuhan: number;
  keinginan: number;
  tabungan: number;
  pilihan: { categoryId: string; kelompok: Kelompok; nominal: string }[];
}

export interface ReviewPemetaan {
  baris: (KategoriPemetaan & { baru: number; tujuan: Kelompok })[];
  kebutuhan: { target: number; dialokasikan: number; sisa: number };
  keinginan: { target: number; dialokasikan: number; sisa: number };
  tabungan: number;
  diLuar: number;
  tagihan: { baris: TagihanPemetaan[]; total: number };
  sisaTotal: number;
  konflik: string[];
}
