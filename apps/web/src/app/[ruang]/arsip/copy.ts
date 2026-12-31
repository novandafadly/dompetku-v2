import { fullDateLabel, todayWIB } from '@dompetku/domain';

/** Teks arsip Bersama: alasan penutupan dan tanggal (WIB). Tanpa isi keuangan. */
export function dateLabel(iso: string): string {
  return fullDateLabel(todayWIB(new Date(iso)));
}

export function reasonLabel(reason: string, byMe: boolean): string {
  switch (reason) {
    case 'left':
      return byMe ? 'kamu keluar' : 'pasanganmu keluar';
    case 'removed':
      return byMe ? 'kamu mengeluarkan pasangan' : 'kamu dikeluarkan';
    case 'account_deletion':
      return byMe ? 'kamu meminta hapus akun' : 'pasanganmu meminta hapus akun';
    case 'joined_other':
      return byMe ? 'kamu bergabung ke Bersama lain' : 'pasanganmu bergabung ke Bersama lain';
    default:
      return 'berakhir';
  }
}
