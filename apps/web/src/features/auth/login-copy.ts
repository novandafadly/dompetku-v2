/**
 * Salinan galat masuk (JS-04, CY-02). Satu kalimat yang sama untuk semua kegagalan masuk
 * (kata sandi, kode pemulihan, passkey tak dikenali) agar tidak membocorkan jenis akun: salinan
 * tidak bercabang menurut ada tidaknya passkey atau autentikator. Server-safe.
 */
export const LOGIN_FAILED =
  'Masuk belum berhasil. Periksa email dan kata sandimu. Kalau akunmu memakai passkey atau baru ganti HP, masuk dengan passkey atau kode pemulihan.';

/** Lupa kata sandi: kata sandi baru saja tidak membuka akun yang punya faktor kedua. */
export const RESET_FACTOR_NOTE =
  'Kata sandi baru saja belum cukup bila akunmu memakai passkey atau aplikasi autentikator. Di HP baru kamu tetap perlu passkey, kode autentikator, atau kode pemulihan.';

/** Memilih aplikasi autentikator saat akun sudah punya satu: yang lama tidak diganti atau dihapus. */
export const TOTP_ALREADY =
  'Akunmu sudah punya aplikasi autentikator, jadi yang baru tidak ditambahkan dari sini. Yang lama tetap berlaku. Kalau HP lamamu hilang, masuk dengan kode pemulihan.';
