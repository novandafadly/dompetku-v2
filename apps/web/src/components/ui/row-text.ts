/** Teks baris daftar: judul satu baris dan sub redup (dipakai bersama semua jenis baris). */
export const rowTitle = 'block truncate text-body/tight font-semibold text-text';
/**
 * Judul baris transaksi: satu baris di layar lebar; di bawah 360 px boleh dua baris (ellipsis di
 * baris kedua) supaya `Setor modal Tabungan…` tidak terpotong jadi 12 karakter oleh nominalnya.
 */
export const rowTitleWrap =
  'block truncate text-body/tight font-semibold text-text max-narrow:line-clamp-2 max-narrow:break-words max-narrow:whitespace-normal';
export const rowSub = 'block truncate text-meta font-medium text-text-muted';
