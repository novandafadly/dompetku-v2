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
- Pendaftaran berjalan lewat daftar tunggu `/beta` (lihat "Ajakan ikut beta").

## Ajakan ikut beta

Semua ajakan memakai `konfigurasiBeta()` lewat `alamatBeta(sumber)` (`src/features/beta/ajakan.tsx`). Bila konfigurasi kosong, prototipe, atau dijeda (`SAKUVO_BETA_PAUSED=1`), semua ajakan hilang dan **Coba simulasi** kembali menjadi tombol utama dengan teks kecil "Tanpa daftar · Pakai data contoh".

Bila terbuka, di `/` dan `/berdua`:

1. **Hero:** tombol utama **Ikut beta gratis** (`/beta?dari=sakuvo|berdua`); **Coba simulasi** (Berdua: **Coba bagi porsi**) menjadi tombol kedua bergaris. Teks kecil: "Gratis selama beta · Simulasi tanpa daftar".
2. **HP (≤ 825 px):** tombol daftar menempel di bawah layar. Murni CSS: elemen terakhir halaman dengan `position: sticky`, alas `safe-area-inset-bottom`, muncul lewat `animation-timeline: scroll()` sesudah gulir 380 px (tidak dobel dengan tombol hero) dan pergi lagi di bagian penutup yang sudah memuat tombol yang sama, jadi footer tidak tertutup. Peramban tanpa `animation-timeline` menampilkannya terus. `scroll-padding-bottom` menjaga fokus papan ketik tetap terlihat. Tidak tampil di desktop.
3. **Sesudah simulasi:** satu baris ajakan dengan tombol yang sama. **Penutup** sebelum footer: judul, "Gratis selama beta. Akses lewat undangan", tombol.
4. **`/beta` (tampilan daftar saja):** di bawah formulir, "Yang kamu dapat" (semua fitur gratis selama beta, beta berlangsung 1 bulan, Sendiri atau Berdua lewat undangan email) dan "Sesudah kamu daftar" (konfirmasi kode, tunggu undangan lewat email, buat akun). Tidak muncul di tahap kode, keluar, atau selesai.

Janji dibatasi pada yang benar: gratis selama beta, akses lewat undangan. Tanpa tanggal mulai, jumlah tempat, diskon, angka pengguna, atau testimoni. Pita `AjakanBeta` di atas halaman dibuang: ia hilang saat gulir dan menjadi dobel dengan tombol hero dan tombol menempel.

Tangkapan layar: `ajakan-sakuvo-hp-{atas,tengah,bawah}.png`, `ajakan-berdua-hp-*.png`, `ajakan-beta-hp.png`, dan `ajakan-*-desktop*.png` di folder ini.
