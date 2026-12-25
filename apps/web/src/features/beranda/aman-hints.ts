import type { AmanHint } from '@/features/ledger/types';

/**
 * Salinan catatan kartu Aman (AK-01, AK-03) untuk kartu Beranda dan balasan WhatsApp. Murni,
 * server-safe. Catatan tidak mengubah angka atau status Aman.
 */
export const AMAN_HINT = {
  noBudgetTitle: 'Anggaran periode ini belum diisi.',
  noBudgetBody:
    'Sisa anggaran wajib belum ikut dihitung, jadi angka di atas bisa terlalu longgar. Periode lalu ada anggaran wajib.',
  noBudgetLink: 'Salin anggaran periode lalu',
  noIncomeIntro: (days: number) =>
    days === 0 ? 'Periode baru mulai hari ini' : `Periode baru mulai ${String(days)} hari lalu`,
  noIncomeBody: 'dan belum ada pemasukan tercatat, jadi saldo bisa terlihat kecil.',
  noIncomeLink: 'Catat pemasukan',
  /** Satu baris untuk WhatsApp. */
  waNoBudget:
    'Catatan: anggaran periode ini belum diisi (periode lalu ada). Salin di app: Rencana.',
  waNoIncome: (days: number) =>
    `Catatan: ${AMAN_HINT.noIncomeIntro(days).toLowerCase()} ${AMAN_HINT.noIncomeBody}`,
} as const;

export function waHintLines(hints: readonly AmanHint[] | undefined): string[] {
  const out: string[] = [];
  for (const h of hints ?? []) {
    out.push(h.kind === 'no_budget' ? AMAN_HINT.waNoBudget : AMAN_HINT.waNoIncome(h.days));
  }
  return out;
}
