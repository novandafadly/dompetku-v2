import type { IsoDate, Rupiah } from '@dompetku/domain';

/**
 * View-model Tujuan tabungan (S13, bingkai `docs/design/s13-bingkai.md`). Dirangkai di server
 * (`server/ledger/tujuan.ts`) dari `api.list_goals`; semua angka (`saved`, `remaining`, `pct`,
 * `reached`, `periodsLeft`, `perPeriod`) datang dari SQL (`app.goal_progress`). UI hanya memilih
 * kalimat dari nilai itu (perbandingan dengan 0/null), tidak menjumlah atau membagi.
 */

export type GoalStatus = 'active' | 'completed' | 'archived';

export interface GoalVM {
  goalId: string;
  name: string;
  accountId: string;
  accountName: string;
  /** Dompetnya sudah diarsipkan: tujuan tidak bisa dipulihkan (dompet tidak bisa dipulihkan). */
  accountArchived: boolean;
  status: GoalStatus;
  target: Rupiah;
  targetOn: IsoDate | null;
  /** ISO WIB `YYYY-MM-DD` hari selesai/diarsip, `null` untuk tujuan aktif. */
  completedOn: IsoDate | null;
  archivedOn: IsoDate | null;
  /** Tanggal WIB tujuan dibuat (awal hitungan porsi `Sejak tujuan dibuat`). */
  createdOn: IsoDate;
  /** Nama pembuat (hanya Bersama dua anggota); `null` = tidak ditampilkan. */
  createdByName: string | null;
  /** Saldo dompet saat ini (bisa minus). */
  balance: Rupiah;
  /** `max(0, saldo)`. */
  saved: Rupiah;
  /** `max(0, target − saldo)`. */
  remaining: Rupiah;
  /** `least(100, floor(saved × 100 / target))`. */
  pct: number;
  reached: boolean;
  /** Jumlah periode gajian sampai tanggal target; `null` = tanpa tanggal, lewat tanggal, atau tercapai. */
  periodsLeft: number | null;
  /** `ceil(remaining / periodsLeft)`; `null` = tidak ada laju (tanpa tanggal, lewat, tercapai). */
  perPeriod: Rupiah | null;
  /** Hanya baris selesai/arsip: dompetnya sudah dipakai tujuan aktif lain. */
  accountHasOtherActive: boolean;
  /**
   * Penanda versi baris tujuan (`app.goals.version`, naik di setiap perubahan termasuk selesai/arsip).
   * Lembar Ubah mengirim versi yang dilihat saat dibuka; beda = `goal_changed`, tanpa efek.
   */
  version: number;
}

/**
 * Satu orang pada porsi setoran Tujuan Bersama (0164). Semua rupiah dari `api.goal_shares`/`api.preview_goal_shares`.
 * `needThisMonth`/`periodNet`/`periodRemaining` hanya terisi untuk pemanggil: baris pasangan `null` dari server.
 */
export interface GoalSharePerson {
  userId: string;
  name: string;
  /** Orang ini adalah pemanggil (kartu menulis `Kamu`). */
  isYou: boolean;
  percent: number;
  /** Setoran bersih sejak tanggal mulai (setor - diambil). */
  netDeposit: Rupiah;
  totalIn: Rupiah;
  totalOut: Rupiah;
  shareAmount: Rupiah;
  remainingShare: Rupiah;
  overAmount: Rupiah;
  needThisMonth: Rupiah | null;
  periodNet: Rupiah | null;
  periodRemaining: Rupiah | null;
}

/** Porsi aktif satu tujuan (dua orang, pemanggil lebih dulu) dengan keterangan versinya. */
export interface GoalShareVM {
  goalId: string;
  /** Versi yang dilihat; dikirim balik saat simpan/hentikan (DK409 bila sudah berubah). */
  planId: string;
  versionNo: number;
  setByName: string;
  setByYou: boolean;
  /** Tanggal WIB porsi diatur. */
  setOn: IsoDate;
  startsOn: IsoDate;
  sharedMoney: Rupiah;
  /** Asal uang bersama (dari SQL, hanya nama): `Saldo awal`, nama dompet asal transfer, dan `other` = ada lainnya. */
  sharedSources: { names: string[]; other: boolean };
  periodStartsOn: IsoDate;
  periodEndsOn: IsoDate;
  people: [GoalSharePerson, GoalSharePerson];
  /**
   * Persen versi tepat sebelum versi aktif; `null` bila porsi pertama atau versi aktif diatur
   * sesudah porsi dihentikan.
   */
  /** Persen versi sebelumnya (urutan sama dengan `people`), `null` bila porsi pertama. */
  previous: { name: string; percent: number }[] | null;
}

/** Porsi setoran untuk kartu dan lembar (kosong/false di Pribadi dan Bersama solo). */
export interface GoalShareContext {
  /** Bersama dua anggota: kartu aktif menawarkan `Atur porsi`. */
  canShare: boolean;
  /** Porsi aktif per id tujuan (hanya tujuan aktif yang punya). */
  shares: Record<string, GoalShareVM>;
  /** Tujuan aktif yang porsinya terakhir berakhir (dihentikan atau akun pasangan ditutup). */
  stoppedShares: string[];
  /** Dua anggota (pemanggil lebih dulu), untuk lembar Atur porsi; kosong bila bukan Bersama dua anggota. */
  members: { userId: string; name: string }[];
}

/** Keadaan terbaru satu tujuan untuk layar konflik lembar Ubah (`goal_changed`). */
export interface GoalLatest {
  goal: GoalVM;
  /** Nama pasangan yang terakhir mengubah; `null` = pemanggil sendiri atau tidak diketahui. */
  changedBy: string | null;
  /** Pemanggil sendiri yang terakhir mengubah (layar atau tab lain). */
  byYou: boolean;
}

/** Anggota lain di Bersama dua anggota (kalimat `Tujuan ini juga hilang dari Rencana {nama}`). */
export interface GoalData extends GoalShareContext {
  goals: GoalVM[];
  /** Nama anggota lain; `null` = Pribadi atau Bersama solo. */
  partnerName: string | null;
}

/** Jawaban pratinjau porsi (`api.preview_goal_shares`). */
export interface GoalSharePreview {
  startsOn: IsoDate;
  sharedMoney: Rupiah;
  /** Target tujuan dan yang dibagi (= jumlah dua porsi), keduanya dari SQL. */
  target: Rupiah;
  toShare: Rupiah;
  periodStartsOn: IsoDate;
  periodEndsOn: IsoDate;
  people: [GoalSharePerson, GoalSharePerson];
}

/** Teks tujuan di baris daftar Dompet (S13-TJ10): tujuan aktif satu dompet tabungan. */
export interface GoalLineVM {
  name: string;
  pct: number;
  reached: boolean;
}
