/** Salinan layar galat (BE-05); modul kecil tanpa komponen supaya batas galat segmen tetap ringan. */
export const ERROR_COPY = {
  title: 'Ada yang tidak beres',
  description:
    'Halaman ini belum bisa dibuka. Catatanmu aman. Coba muat ulang; kalau masih begitu, coba lagi beberapa saat lagi.',
  // Memuat "404": tes e2e dan pembaca layar mengenalinya sebagai halaman tidak ditemukan.
  notFoundTitle: 'Halaman tidak ditemukan (404)',
  notFoundDescription:
    'Alamat ini tidak ada, atau datanya sudah dihapus. Kembali ke beranda untuk melanjutkan.',
} as const;
