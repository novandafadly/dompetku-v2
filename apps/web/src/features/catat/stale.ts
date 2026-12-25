import { unstable_isUnrecognizedActionError } from 'next/navigation';

/**
 * Klien dari rilis lama memanggil Server Action yang tidak dikenal server rilis baru (FE-01).
 * Memuat ulang halaman memperbaikinya; isian Catat dicadangkan di `draft-store`.
 */
export function isStaleDeploy(e: unknown): boolean {
  return unstable_isUnrecognizedActionError(e);
}
