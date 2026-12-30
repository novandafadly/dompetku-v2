import type { IsoDate, Rupiah } from '@dompetku/domain';
import type { AccountVM, CategoryVM, PeriodVM } from '@/features/ledger/types';

/**
 * View-model Rencana (S9: anggaran per kategori induk dan tagihan rutin dasar). Dirangkai di server
 * (`server/ledger/rencana.ts`) dari ruang ini saja dan diserialisasi ke payload RSC: Rencana
 * Bersama tidak pernah memuat tagihan, anggaran, kategori, atau dompet Pribadi (B13). Semua angka
 * uang dari SQL (`api.budget_overview`, `api.bill_list`, `api.bills_due`); UI hanya memformat.
 */

/** Satu kategori induk pengeluaran + anggaran periode itu (`api.budget_overview`). */
export interface BudgetOverviewVM {
  categoryId: string;
  name: string;
  icon: string;
  /** `null` = belum dianggarkan. */
  budget: Rupiah | null;
  wajib: boolean;
  /** Realisasi periode (wajib: tanpa bayar tagihan periode lain, review Task 7). */
  spent: Rupiah;
  /** floor(spent × 100 / budget); `null` bila belum dianggarkan. */
  pct: number | null;
  /** budget − spent, negatif bila lewat; `null` bila belum dianggarkan. */
  remaining: Rupiah | null;
  /** Hanya untuk induk hampir habis dengan pola berulang. Selisih di atas batas pada akhir periode. */
  perkiraanLewat?: Rupiah;
  /** Batas belanja per hari dari sisa aktual (`floor(sisa / sisaHari)`), hanya saat ada `perkiraanLewat`. */
  batasHarian?: Rupiah;
  /** Sisa hari periode termasuk hari ini (`days_left` dari `api.pay_period`), hanya saat ada `perkiraanLewat`. */
  sisaHari?: number;
  /** Kategori terarsip yang masih beranggaran di periode ini (UI hanya menawarkan Hapus). */
  archived: boolean;
  /** S10: induknya bila ini rincian (subkategori); `null` = induk. */
  parentId: string | null;
  /** Induk: jumlah anggaran rinciannya di periode ini (SQL); `null` untuk rincian. */
  subAllocated: Rupiah | null;
  /** Rincian: batas atas yang masih boleh diisi (anggaran induk − rincian saudara, SQL); `null` untuk induk. */
  maxAmount: Rupiah | null;
}

/** Perbandingan pengeluaran aktual N hari penuh pertama terhadap periode gajian tepat sebelumnya. */
export interface BudgetComparisonVM {
  /** Jumlah hari penuh pertama yang dibandingkan (`min(hariPenuhKini, panjangPeriodeLalu)`). */
  days: number;
  /** Rentang N hari pertama periode aktif (pengeluaran hari ini tidak masuk). */
  currentFrom: IsoDate;
  currentTo: IsoDate;
  currentSpent: Rupiah;
  /** Rentang N hari pertama periode gajian sebelumnya. */
  previousFrom: IsoDate;
  previousTo: IsoDate;
  previousSpent: Rupiah;
  /** `currentSpent − previousSpent` dari SQL (positif = naik, negatif = turun, 0 = tetap). */
  delta: Rupiah;
}

/** Snapshot satu anggaran induk untuk panel Smart Budget Insight tahap 2 (semua angka dari SQL). */
export interface BudgetInsightSnapshotVM {
  /** Sidik jari keadaan saat ini (SHA-256) untuk mendeteksi perubahan saat Simulasikan ditekan. */
  versi: string;
  categoryId: string;
  name: string;
  wajib: boolean;
  budget: Rupiah;
  spent: Rupiah;
  remaining: Rupiah;
  pct: number;
  /** Jumlah alokasi anggaran rincian pada periode aktif (batas minimum nominal induk). */
  subAllocated: Rupiah;
  /** Batas belanja per hari aktual = `floor(max(remaining, 0) / daysLeft)`. */
  dailyLimit: Rupiah;
  /** Sisa hari termasuk hari ini (`days_left` dari `api.pay_period`). */
  daysLeft: number;
  periodFrom: IsoDate;
  periodTo: IsoDate;
  periodLabel: string;
  /** Proyeksi belanja besok s.d. akhir periode (#150); `null` bila syarat #150 tidak terpenuhi. */
  projectedSpend: Rupiah | null;
  /** Perkiraan lewat batas saat ini (syarat #150 terpenuhi dan `pct >= 80`); `null` selain itu. */
  perkiraanLewat: Rupiah | null;
  /** Aman Dipakai aktual dari `api.safe_to_spend`; `null` bila ruang tanpa dompet operasional aktif. */
  amanAktual: Rupiah | null;
  /** Perbandingan N hari penuh pertama dengan periode lalu; `null` bila data pembanding belum memadai. */
  comparison: BudgetComparisonVM | null;
}

/** Hasil simulasi satu nominal anggaran induk baru (semua hitungan dari SQL, tanpa menyimpan). */
export interface BudgetSimulationOutcomeVM {
  budget: Rupiah;
  remaining: Rupiah;
  pct: number;
  /** Status aktual dengan nominal simulasi: masih bersisa, tepat habis, atau sudah lewat. */
  status: 'ok' | 'full' | 'over';
  /** Batas belanja per hari simulasi = `floor(max(remaining, 0) / daysLeft)`; 0 bila sisa <= 0. */
  dailyLimit: Rupiah;
  /**
   * Perkiraan lewat batas terhadap nominal baru memakai `projectedSpend` #150 (walau persen baru
   * turun di bawah 80%). `null` bila status bukan `'ok'`, tanpa proyeksi, atau sudah tertutup.
   */
  perkiraanLewat: Rupiah | null;
  /** True bila proyeksi belanja sebelumnya sudah tertutup oleh sisa simulasi (`remaining >= projectedSpend`). */
  covered: boolean;
  /** Aman Dipakai hasil simulasi (Wajib berubah sesuai selisih cadangan minimal nol; biasa tetap sama). */
  amanSimulasi: Rupiah | null;
}

/** Respons aksi simulasi: selalu memuat snapshot terbaru + penanda usang bila data berubah. */
export interface BudgetSimulationResultVM {
  snapshot: BudgetInsightSnapshotVM;
  /** True bila anggaran, pengeluaran, atau periode berubah sejak snapshot `versi` sebelumnya. */
  stale: boolean;
  /** Hasil simulasi atas snapshot terbaru; `null` bila `stale` true atau melanggar batas rincian. */
  simulation: BudgetSimulationOutcomeVM | null;
  /** Galat domain validasi nominal terhadap snapshot terbaru (mis. di bawah total rincian). */
  validationError?: 'sub_exceeds_parent';
}

/** Satu tagihan ruang ini (`api.bill_list`) + nama kategori/dompet ruang yang sama. */
export interface BillListVM {
  billId: string;
  name: string;
  /** Perkiraan nominal tagihan (K12). */
  amount: Rupiah;
  categoryId: string;
  categoryName: string;
  /** Induk kategori tagihan (= `categoryId` bila induk): salinan `obligation_double`. */
  rootCategoryId: string;
  accountId: string | null;
  accountName: string | null;
  dayOfMonth: number;
  startsOn: IsoDate;
  endsOn: IsoDate | null;
  archived: boolean;
  /** Kemunculan terbuka paling awal (termasuk lewat); `null` bila terarsip atau tidak ada. */
  nextDueOn: IsoDate | null;
  nextOccurrenceId: string | null;
  /** Periode (0152): `week` tiap N minggu dari `startsOn`, `month` tiap N bulan pada `dayOfMonth`. */
  repeatUnit: BillRepeatUnit;
  repeatEvery: number;
}

/** Satuan periode tagihan. */
export type BillRepeatUnit = 'week' | 'month';

/**
 * Total kartu Anggaran (`budgetTotalsTx`, dijumlah di SQL): hanya kategori beranggaran;
 * `pct` = floor(spent × 100 / budget), 0 bila tanpa anggaran.
 */
export interface BudgetTotalsVM {
  budget: Rupiah;
  spent: Rupiah;
  remaining: Rupiah;
  pct: number;
}

/** Satu kemunculan tagihan (`api.bills_due`). */
export interface BillDueVM {
  occurrenceId: string;
  billId: string;
  name: string;
  /** Lunas = nominal entri bayar (K12), selain itu nominal kemunculan. */
  amount: Rupiah;
  dueOn: IsoDate;
  /** due_on − hari ini (WIB server): negatif = lewat. */
  daysUntil: number;
  overdue: boolean;
  posted: boolean;
  skipped: boolean;
  entryId: string | null;
  /** Tanggal entri bayar (`occurred_on`); `null` bila belum dibayar. */
  paidOn: IsoDate | null;
}

/** Anggaran periode lalu (K13: tombol `Salin anggaran periode lalu`). */
export interface PreviousBudgetsVM {
  labelMonth: IsoDate;
  budgetCount: number;
  wajibCount: number;
  /** categoryId → nominal anggaran periode lalu. */
  amounts: Record<string, Rupiah>;
}

/** Pola ulang saran langganan dari `api.detect_subscriptions` (0171). */
export type SubscriptionCadence = 'monthly' | 'yearly';

/** Satu saran langganan dari `api.detect_subscriptions` (S16-LG1, diperluas 0171). */
export interface SubscriptionSuggestionVM {
  name: string;
  amount: Rupiah;
  /** Jumlah bulan berulang (bulanan) atau jumlah kemunculan tahunan (tahunan). */
  months: number;
  lastOn: IsoDate;
  dayOfMonth: number;
  categoryId: string | null;
  accountId: string | null;
  cadence: SubscriptionCadence;
  /** Harga tetap sebelumnya bila nominal baru naik; `null` bila harga tetap. */
  previousAmount: Rupiah | null;
  /** Selisih kenaikan (`amount - previousAmount`, SQL bigint); `null` bila harga tetap. */
  priceDiff: Rupiah | null;
  /**
   * Tanggal Mulai bawaan bila dijadikan tagihan: ulang tahun berikutnya dari transaksi terakhir untuk
   * langganan tahunan (`yearlyAnniversary`); `null` untuk bulanan (bawaan sheet = hari ini).
   */
  startsOn: IsoDate | null;
}

/** Total perkiraan langganan terdeteksi yang belum jadi tagihan (SQL bigint, 0171). */
export interface SubscriptionTotalsVM {
  monthly: Rupiah;
  yearly: Rupiah;
}

export type KalenderDays = 30 | 60 | 90;

/** Satu tagihan jatuh tempo (materialisasi atau proyeksi) pada satu hari di kalender arus kas. */
export interface KalenderBillVM {
  billId: string;
  name: string;
  amount: Rupiah;
  dueOn: IsoDate;
  overdue: boolean;
  projected: boolean;
}

/** Satu hari dari `api.cashflow_calendar` (S16-KL2); seluruh nominal dari SQL. */
export interface KalenderDayVM {
  day: IsoDate;
  opening: Rupiah;
  billsAmount: Rupiah;
  billsCount: number;
  overdueCount: number;
  closing: Rupiah;
  short: boolean;
  bills: KalenderBillVM[];
}

export interface KalenderData {
  daysWindow: KalenderDays;
  today: IsoDate;
  startBalance: Rupiah;
  lowestBalance: Rupiah;
  lowestDay: IsoDate;
  firstShortDay: IsoDate | null;
  totalBillsCount: number;
  totalBillsAmount: Rupiah;
  days: KalenderDayVM[];
}

export interface RencanaData {
  /** Periode berjalan (anggaran berlabel `period.labelMonth`). */
  period: PeriodVM;
  previous: PreviousBudgetsVM;
  /** Kategori induk (S9). */
  budgets: BudgetOverviewVM[];
  /** Rincian (S10): beranggaran, atau aktif dari induk beranggaran (kandidat Tambah rincian). */
  subBudgets: BudgetOverviewVM[];
  /** Total kartu Anggaran, dari SQL. */
  totals: BudgetTotalsVM;
  bills: BillListVM[];
  /** Kemunculan sampai akhir periode berjalan (termasuk lewat; lunas/dilewati di periode ini). */
  due: BillDueVM[];
  /** Kemunculan sesudah akhir periode berjalan yang sudah dimaterialisasi (kelompok Berikutnya). */
  upcoming: BillDueVM[];
  /** Saran tagihan rutin dari pola berulang (`api.detect_subscriptions`, S16-LG1 / 0171). */
  subscriptions: SubscriptionSuggestionVM[];
  /** Total perkiraan bulanan & tahunan dari saran langganan terdeteksi (SQL bigint; `null` bila kosong). */
  subscriptionTotals?: SubscriptionTotalsVM | null;
  /** Hari ini WIB dari server (`app.today()`): bawaan tanggal Mulai/Bayar, bukan jam Node. */
  today: IsoDate;
  /** Dompet ruang ini (sheet Bayar/Tagihan): Bersama tanpa dompet Pribadi. */
  accounts: AccountVM[];
  /** Kategori aktif ruang ini. */
  categories: CategoryVM[];
}
