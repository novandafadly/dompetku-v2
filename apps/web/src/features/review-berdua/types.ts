import type { IsoDate, Rupiah } from '@dompetku/domain';
import type { SplitBalanceVM } from '@/features/ledger/patungan-types';
import type { ReviewData } from '@/server/ledger/review';

/** View-model Review berdua (0170). Semua rupiah dari SQL; UI hanya memilih kalimat. */

export interface MoneyMember {
  userId: string;
  name: string;
  isMe: boolean;
  setoran: Rupiah;
  diambil: Rupiah;
  /** Belanja bersama yang dibayar dari dompet pribadinya (patungan). */
  splitPaid: Rupiah;
}

export interface SharedMoney {
  from: IsoDate;
  to: IsoDate;
  days: number;
  prevDays: number;
  opening: Rupiah;
  closing: Rupiah;
  /** Akhir − awal. */
  change: Rupiah;
  income: Rupiah;
  spending: Rupiah;
  other: Rupiah;
  hasActivity: boolean;
  members: MoneyMember[];
}

export interface CategoryChange {
  categoryId: string;
  name: string;
  delta: Rupiah;
}

export interface AgreementMember {
  userId: string;
  name: string;
  isMe: boolean;
  /** Setoran nyata pada periode kesepakatan. */
  deposited: Rupiah;
  agreed: Rupiah | null;
  proposed: Rupiah | null;
  prefill: Rupiah | null;
}

export interface Agreement {
  /** Hari 1 bulan label periode yang disepakati. */
  labelMonth: IsoDate;
  together: boolean;
  /** Berdua, tetapi salah satu masih memakai mode Sendiri. */
  sendiriMode: boolean;
  canPropose: boolean;
  agreed: { id: string; note: string | null; proposedBy: string; approvedOn: IsoDate } | null;
  open: { id: string; note: string | null; proposedBy: string; mine: boolean } | null;
  prefillNote: string | null;
  myRemaining: Rupiah | null;
  members: AgreementMember[];
}

export interface GoalProgress {
  goalId: string;
  name: string;
  saved: Rupiah;
  target: Rupiah;
}

export interface ReviewBerduaData {
  review: ReviewData;
  money: SharedMoney;
  changes: CategoryChange[];
  /** Kesepakatan periode yang dilihat (setoran nyata terhadapnya). */
  viewed: Agreement;
  /** Kesepakatan periode sesudahnya (yang bisa diusulkan). */
  next: Agreement;
  goals: GoalProgress[];
  split: SplitBalanceVM | null;
}

export type ReviewPrompt =
  { ready: false } | { ready: true; labelMonth: IsoDate; from: IsoDate; to: IsoDate };
