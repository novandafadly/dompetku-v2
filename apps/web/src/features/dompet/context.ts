import type { DemoState, DemoStore, Ruang } from '@dompetku/demo-data';
import type { IsoDate } from '@dompetku/domain';

/** Konteks demo yang diberikan halaman; fitur tidak mengimpor fitur lain. */
export interface DompetContext {
  state: DemoState;
  store: DemoStore;
  ruang: Ruang;
  today: IsoDate;
}

export const RUANG_NAME: Record<Ruang, string> = { pribadi: 'Pribadi', bersama: 'Bersama' };

export const POCKET_LABEL = {
  operasional: 'Operasional',
  tabungan: 'Tabungan',
  kantor: 'Kas Terpisah',
  trading: 'Trading',
  // S14: aset non-kas (emas, properti, saham, ...); jenisnya di `ASSET_KIND_LABEL`.
  aset: 'Aset',
  // Dompet sistem Bersama: tidak pernah tampil; label hanya agar tipe lengkap.
  patungan: 'Patungan',
} as const;

export const WALLET_TYPE_LABEL = { bank: 'Bank', ewallet: 'E-wallet', cash: 'Tunai' } as const;
