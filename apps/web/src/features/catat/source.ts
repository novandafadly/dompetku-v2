import type { IsoDate, Rupiah } from '@dompetku/domain';
import type { ComponentType } from 'react';
import type { AccountVM, CategoryVM, LedgerErrorCode, Ruang } from '@/features/ledger/types';
import type { SplitContextVM } from '@/features/ledger/patungan-types';
import type { TripChoiceVM } from '@/features/ledger/trip-types';
import type { CatatFotoProps } from './catat-foto';

/**
 * Sumber data sheet Catat. Prototipe memakai `demoCatatSource` (store demo, sinkron dibungkus
 * `Promise.resolve`); mode nyata memakai `realCatatSource` (Server Action) di `app/[ruang]/_real`.
 * Sheet dan `useCatat` hanya mengenal antarmuka ini.
 */

export type CatatType = 'expense' | 'income' | 'transfer';

/**
 * Setor/tarik modal trading (S12-TR4) dan isi/cairkan aset (S14-AS5): sheet transfer dengan jenis dan
 * arah terkunci. Setor/Isi = tujuan dompet ini, sumber dompet biasa; Tarik/Cairkan = sebaliknya.
 * Dompet Kantor, Trading lain, dan aset tidak ditawarkan di sisi lawan; tanpa transfer antar ruang.
 */
export interface CatatPreset {
  kind: 'setor' | 'tarik' | 'isi' | 'cairkan';
  account: { id: string; name: string };
  /** Sisa modal dompet ini (SQL): pratinjau `di atas sisa modal` saat Tarik (0 untuk aset). */
  capitalLeft: Rupiah;
}

export interface CatatDraft {
  type: CatatType;
  amount: Rupiah | null;
  categoryId?: string;
  accountId: string;
  /** Hanya transfer: dompet tujuan (ruang yang sama, atau `toRuang` bila antar ruang). */
  counterAccountId?: string;
  /** Transfer antar ruang (S7-C1): ruang dompet tujuan; tidak ada = transfer satu ruang. */
  toRuang?: Ruang;
  /**
   * Transfer antar ruang: catatan yang sengaja dibagikan ke kaki Bersama. Keterangan (`description`)
   * tetap hanya di kaki Pribadi.
   */
  sharedNote?: string;
  /** Talangan kantor (S7-C2): hanya pengeluaran Pribadi dari dompet bukan Kantor. */
  reimbursable?: boolean;
  /**
   * Bagi tagihan Bersama (S12-CT1): pengeluaran Bersama dibayar dari dompet Pribadi `accountId`
   * (bukan `draft.accountId`). `partnerShare` = bagian anggota lain (tidak ada = sama rata).
   */
  split?: { accountId: string; partnerShare?: Rupiah };
  date: IsoDate;
  /**
   * Tanggal dipilih pengguna. Bila tidak, sumber nyata tidak mengirim `occurredOn` sehingga server
   * memakai `app.today()` (tanggal klien bisa basi bila sheet dibuka melewati tengah malam WIB).
   */
  dateChosen: boolean;
  description?: string;
  /** Trip tujuan pengeluaran ini (S15-TR14): hanya pengeluaran biasa non-Kantor non-talangan. */
  tripId?: string;
  ruang: Ruang;
  /** Kunci idempoten (UUID v4): lahir saat sheet dibuka, tetap sama saat "Coba lagi". */
  clientId: string;
}

export interface CatatOptions {
  accounts: AccountVM[];
  categories: CategoryVM[];
  /** Dompet bawaan (operasional terakhir dipakai); bila kosong, operasional pertama. */
  defaultAccountId?: string;
  /**
   * Bersama dua anggota (S12-CT1): penonton dan anggota lain. Ada = toggle `Dibayar dari dompet
   * pribadi` tersedia; prototipe dan ruang lain tidak punya.
   */
  split?: SplitContextVM;
  /**
   * Trip aktif ruang ini untuk pemilih (S15-TR14); tidak ada = tidak ada trip yang bisa dipilih.
   * Prototipe tidak punya.
   */
  trips?: TripChoiceVM[];
}

export type SaveOutcome =
  | {
      ok: true;
      entryId: string;
      version: number;
      replayed: boolean;
      toast: string;
      /** Tagihan patungan (S12): `Urungkan` menghapus tagihan, bukan entri biasa. */
      splitId?: string;
    }
  | {
      ok: false;
      code: LedgerErrorCode;
      field?: string;
      /** Aplikasi di HP berasal dari rilis lama: Server Action tidak dikenal server (FE-01). */
      stale?: true;
    };

export type CatatStatus =
  'idle' | 'menyimpan' | 'galat' | 'saldo_kurang' | 'idem_mismatch' | 'field';

/**
 * Event produk Catat dari sheet ke sumber. Hanya penanda alur: tanpa nominal, deskripsi, atau id
 * entri/kategori/dompet. `ruang` = ruang sheet saat event terjadi (server menurunkan `space_kind`).
 */
export type CatatTrackEvent =
  | { event: 'catat_dibuka'; ruang: Ruang; flowId: string }
  | {
      event: 'catat_disimpan' | 'catat_batal';
      ruang: Ruang;
      flowId: string;
      taps: number;
      durationMs: number;
    };

export type FreeTextSourceKind = 'rules' | 'gemini' | 'anthropic';

export interface FreeTextQuotaVM {
  used: number;
  limit: number;
  remaining: number;
  exhausted: boolean;
}

export interface FreeTextPreview {
  type: 'income' | 'expense';
  amount: Rupiah;
  description: string;
  accountId: string | null;
  categoryId: string | null;
  occurredOn: IsoDate | null;
  source: FreeTextSourceKind;
  quota?: FreeTextQuotaVM;
}

export type FreeTextErrorCode =
  | 'empty'
  | 'no_amount'
  | 'too_large'
  | 'future_date'
  | 'too_old_date'
  | 'bad_date'
  | 'ambiguous_amount'
  | 'transfer'
  | 'quota_exceeded'
  | 'network';

export type FreeTextOutcome =
  | { ok: true; preview: FreeTextPreview }
  | { ok: false; code: FreeTextErrorCode; quota?: FreeTextQuotaVM; amount?: number };

export type ReceiptReadErrorCode =
  | 'invalid_image'
  | 'file_too_large'
  | 'not_configured'
  | 'quota_exceeded'
  | 'rate_limited'
  | 'unreadable'
  | 'network'
  | 'offline';

/** Hasil baca struk (foto), jenis selalu pengeluaran. Hanya mengisi formulir; tidak pernah menyimpan. */
export interface ReceiptReadPreview {
  /** null = total tidak terbaca: kolom nominal dibiarkan, orang mengisi sendiri. */
  amount: Rupiah | null;
  /** Total terbaca tetapi model ragu: nominal diisi dan ditandai "Perlu cek". */
  needsCheck: boolean;
  description: string;
  categoryId: string | null;
  occurredOn: IsoDate | null;
  /** Tanggal pada struk ditolak pemeriksaan tanggal: tidak diisi, orang memilih tanggal sendiri. */
  dateIssue?: 'future_date' | 'too_old_date' | 'bad_date';
  source: Exclude<FreeTextSourceKind, 'rules'>;
  quota: FreeTextQuotaVM;
}

export type ReceiptReadOutcome =
  | { ok: true; preview: ReceiptReadPreview }
  | { ok: false; code: ReceiptReadErrorCode; quota?: FreeTextQuotaVM };

/** Isian dari struk yang boleh mengisi kolom kosong (disusun di chunk foto). */
export interface ReceiptFill {
  amount?: Rupiah;
  categoryId?: string;
  date?: IsoDate;
  description?: string;
  /** Kolom isian struk lama yang belum diubah orang dan tidak ada di bacaan baru: dikosongkan. */
  clear?: ('amount' | 'category' | 'date' | 'description')[];
}

/** Kolom formulir yang diisi atau dibiarkan (sudah terisi) oleh hasil baca struk. */
export interface ReceiptApplied {
  filled: ('amount' | 'category' | 'date' | 'description')[];
  kept: ('amount' | 'category' | 'date' | 'description')[];
}

/** Bagian foto struk (komponen malas dari sumber nyata; tidak ada di prototipe). */
export type ReceiptPhotoSection = ComponentType<CatatFotoProps>;

export type ReceiptPrepareOutcome =
  | { ok: true; blob: Blob }
  | { ok: false; error: 'type' | 'unreadable' | 'too_large' | 'unsupported' };

export type ReceiptAttachOutcome = { ok: true } | { ok: false; code: string };

export interface CatatSource {
  ruangLabel: Record<Ruang, string>;
  options(ruang: Ruang): CatatOptions | Promise<CatatOptions>;
  /** 6 kategori saran; dipanggil sekali per (ruang, jenis) selama sheet terbuka. */
  chips(
    ruang: Ruang,
    type: 'income' | 'expense',
    hour: number,
  ): CategoryVM[] | Promise<CategoryVM[]>;
  /**
   * Dompet tujuan transfer antar ruang (S7-C1): dompet aktif bukan Kantor di `toRuang`, tanpa saldo
   * yang ditampilkan. Mode nyata: dimuat saat halaman "Ruang lain…" dibuka, tidak lewat props.
   */
  spaceTransferTargets(toRuang: Ruang): AccountVM[] | Promise<AccountVM[]>;
  /**
   * Nama anggota lain Bersama untuk placeholder `Catatan untuk Bersama`; tidak ada = teks umum
   * `Terlihat oleh anggota Bersama`.
   */
  sharedAudience?(): string | undefined;
  /**
   * Catat teks bebas (S17, mode nyata saja): baca-saja, hanya mengisi pratinjau draf Catat.
   * Tidak ada di prototipe sehingga perilaku prototipe 100% tidak berubah.
   */
  parseFreeText?(ruang: Ruang, text: string): Promise<FreeTextOutcome>;
  /** Komponen bagian foto struk; hanya sumber nyata yang punya, dimuat malas di sana. */
  photoSection?: ReceiptPhotoSection;
  /** Siapkan foto di browser (digambar ulang, JPEG, tanpa EXIF, <= 1,8 MB). Tidak mengirim apa pun. */
  prepareReceipt?(file: File): Promise<ReceiptPrepareOutcome>;
  /**
   * Baca struk dari foto (mode nyata saja; tidak ada di prototipe). Foto dikirim ke Google Gemini
   * atau Anthropic Claude HANYA saat dipanggil, yaitu saat orang menekan "Baca struk". Baca-saja.
   */
  readReceipt?(ruang: Ruang, photo: Blob): Promise<ReceiptReadOutcome>;
  /** Tempelkan foto struk (sudah disiapkan di browser) ke transaksi yang baru tersimpan. */
  attachReceipt?(ruang: Ruang, entryId: string, photo: Blob): Promise<ReceiptAttachOutcome>;
  save(draft: CatatDraft & { allowNegative: boolean }): Promise<SaveOutcome>;
  /** Isian yang belum tersimpan dari sesi sebelumnya (sesi habis, aplikasi lama); mode nyata saja. */
  recoverDraft?(): CatatDraft | null;
  /** Buang isian cadangan (dipulihkan atau dibuang pengguna). */
  dropDraft?(): void;
  undo(saved: {
    entryId: string;
    version: number;
    ruang: Ruang;
    splitId?: string;
  }): Promise<boolean>;
  /** Event produk; kirim-dan-lupakan, tidak pernah melempar. Prototipe tidak menulis apa pun. */
  track?(e: CatatTrackEvent): void;
}

/** Bentuk `then` cukup untuk membedakan hasil sinkron (prototipe) dari Promise (nyata). */
export function isPromise<T>(v: T | Promise<T>): v is Promise<T> {
  return typeof (v as { then?: unknown } | null)?.then === 'function';
}
