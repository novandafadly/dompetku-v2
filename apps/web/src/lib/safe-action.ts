import { unstable_isUnrecognizedActionError, unstable_rethrow } from 'next/navigation';

/** Salinan galat form saat Server Action tidak sampai ke server (BE-05, FE-02). */
export const ACTION_NETWORK_MESSAGE =
  'Belum terkirim. Periksa koneksi lalu coba lagi. Isianmu tidak hilang.';
export const ACTION_STALE_MESSAGE = 'DompetKu baru diperbarui. Muat ulang halaman, lalu coba lagi.';

/** Keadaan galat tanpa kolom: dipakai semua form `useActionState` bentuk `{ kind: 'error' }`. */
export const errorState = (message: string) => ({ kind: 'error' as const, message });

/**
 * Bungkus Server Action untuk `useActionState`: jaringan putus atau klien rilis lama tidak
 * melempar ke batas galat (halaman diganti, isian hilang) tetapi menjadi pesan di form.
 * Kendali alur Next (redirect, notFound) dilempar ulang: `unstable_rethrow` WAJIB paling dulu.
 */
export function guardAction<S extends { kind: string }>(
  action: (prev: S, form: FormData) => Promise<S>,
  fallback: (message: string) => S,
): (prev: S, form: FormData) => Promise<S> {
  // Satu penerbangan sekaligus: `useActionState` mengantre panggilan kedua (klik ganda, Enter
  // berulang) dan mengirimnya juga. Tombol memuat memakai `aria-disabled`, bukan `disabled`, jadi
  // penjagaan kirim ganda ada di sini, terutama untuk masuk dan kode pemulihan yang menghitung
  // percobaan.
  let running = false;
  return async (prev, form) => {
    if (running) return prev;
    running = true;
    try {
      return await action(prev, form);
    } catch (e) {
      unstable_rethrow(e);
      return fallback(
        unstable_isUnrecognizedActionError(e) ? ACTION_STALE_MESSAGE : ACTION_NETWORK_MESSAGE,
      );
    } finally {
      running = false;
    }
  };
}
