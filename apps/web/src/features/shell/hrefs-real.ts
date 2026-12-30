import type { Route } from 'next';
import type { Ruang } from '@dompetku/demo-data';

// Pembuat tautan yang hanya dipakai layar mode nyata. Sengaja di luar `hrefs.ts`: modul itu ikut
// termuat di setiap rute (termasuk Beranda prototipe, batas 162 kB), jadi tambahannya dipisah.

/** Dompet ruang itu dengan sheet Tambah dompet terbuka (`?tambah=1`), query yang dibawa tetap ada. */
export function buildAddWalletHref(ruang: Ruang, query: string): Route {
  return `/${ruang}/dompet${query === '' ? '?' : `${query}&`}tambah=1` as Route;
}

/** Halaman Aktivitas Bersama (S8, K5): hanya ruang Bersama, di luar tab. */
export function buildAktivitasHref(query: string): Route {
  return `/bersama/aktivitas${query}` as Route;
}
