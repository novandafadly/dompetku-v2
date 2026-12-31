/**
 * Batas kirim undangan dari daftar tunggu (layar Pilih pendaftar). Dipakai server dan layar.
 * Gelombang 1 butuh 15 undangan, jadi jalur milik pengelola punya hitungan sendiri; batas 10 per jam
 * untuk undangan pasangan/beta lain dan 3 per 24 jam per penerima tidak berubah.
 */
export const WAITLIST_MAX_PER_SEND = 20;
export const WAITLIST_SENDS_PER_HOUR = 30;
