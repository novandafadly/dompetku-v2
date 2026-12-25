import type { IsoDate } from '@dompetku/domain';
import type { AccountVM } from '@/features/ledger/types';

type Opened = Pick<AccountVM, 'name' | 'openedOn'>;

/**
 * Tanggal paling awal yang boleh dipilih. Server menolak tanggal sebelum salah satu dompet yang
 * terlibat dibuka (`before_opening`), jadi transfer mengikuti dompet yang dibuka paling akhir.
 * `limiting` = dompet yang membatasi, untuk pesan galat.
 */
export function earliestDate(
  payer: Opened | undefined,
  counter: Opened | undefined,
): { min: IsoDate | undefined; limiting: Opened | undefined } {
  if (payer === undefined) return { min: counter?.openedOn, limiting: counter };
  if (counter !== undefined && counter.openedOn > payer.openedOn) {
    return { min: counter.openedOn, limiting: counter };
  }
  return { min: payer.openedOn, limiting: payer };
}
