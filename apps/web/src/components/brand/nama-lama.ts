/**
 * Nama lama yang SENGAJA masih muncul: entri autentikator dan passkey dibuat dengan issuer/rpName
 * "DompetKu" (server/auth/config.ts, tidak boleh berubah supaya passkey dan kode 6 digit lama tetap
 * berlaku). Pengguna perlu tahu mencarinya dengan nama itu. Satu-satunya berkas tampilan yang
 * boleh memuat nama lama (dijaga nama-lama.test.ts).
 */
export const NAMA_ENTRI_AUTENTIKATOR = 'DompetKu';

export const PETUNJUK_ENTRI_AUTENTIKATOR = `Di aplikasi autentikator, entrinya bernama “${NAMA_ENTRI_AUTENTIKATOR}”, nama lama Sakuvo. Kode yang sudah kamu pakai tetap berlaku.`;

export const PETUNJUK_ENTRI_BARU = `Di aplikasi autentikator, entri ini akan bernama “${NAMA_ENTRI_AUTENTIKATOR}”, nama lama Sakuvo.`;
