# Beranda publik Sakuvo

[Desktop](landing-desktop.png) · [Ponsel](landing-mobile.png) · [Janji produk](../../product/sakuvo.md)

Pertanyaan pertama pengunjung adalah “Masih aman sampai gajian?” Contoh Beranda memperlihatkan bagaimana saldo, tagihan, dan sisa anggaran wajib memengaruhi jawabannya. Pilihan belanja berikutnya mengajak pengunjung mencoba **Bisa Beli?** tanpa akun.

## Coba dari awal

1. Buka `/sakuvo`. Baca nominal pada ponsel contoh. Dari saldo Rp4.500.000, tagihan Rp1.200.000 dan sisa anggaran wajib Rp800.000 menyisakan Rp2.500.000 untuk 10 hari.
2. Tekan **Coba simulasi**. Tiket konser Rp1.500.000 menyisakan Rp100.000 per hari. Pilih jaket untuk melihat Rp200.000 per hari. Pilih ponsel untuk melihat kekurangan Rp500.000.
3. Buka **Tanya jawab** untuk memeriksa status beta dan batas privasi ruang. **Masuk** membuka jalur pengguna lama.

Ketiga pilihan memakai contoh tetap. Tidak ada kueri akun, kalkulasi keuangan baru, pelacakan, transaksi, atau pengiriman pilihan. Di aplikasi, perhitungan tetap dilakukan di SQL. Warna Panel Malam dan waktu malam dibatasi pada ilustrasi dan halaman ini. Preferensi tampilan aplikasi tetap utuh.

## Rute dan rilis

- `/sakuvo` tersedia untuk peninjauan di lingkungan aplikasi. Alamat kanonisnya `https://sakuvo.id/`.
- Di host `sakuvo.id` dan `www.sakuvo.id`, hanya `/` yang ditulis ulang ke `/sakuvo`. Di host lain, termasuk prototipe lokal, `/` tetap mengarahkan ke `/pribadi/beranda` dengan status 307.
- Sebelum mengumumkan domain, pastikan DNS dan TLS siap, proxy meneruskan nama host, dan tautan relatif `/masuk`, `/privasi`, serta `/syarat` menuju layanan yang sesuai. Periksa origin autentikasi dan dukungan passkey bersama pengelola aplikasi sebelum mengaktifkan login pada domain baru.
- Tahap ini belum membuka pendaftaran atau daftar minat. Halaman pasangan `/berdua` dikerjakan terpisah.
