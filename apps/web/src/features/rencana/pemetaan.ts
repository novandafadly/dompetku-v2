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

export interface DaftarPemetaan {
  versi: string;
  kategori: KategoriPemetaan[];
  sumber: string;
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
  sisaTotal: number;
  konflik: string[];
}
