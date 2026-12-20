# Tiga arah visual DompetKu

**Status usulan.** Papan ini membandingkan Beranda dan Catat di ruang Pribadi. Ketiga konsep memakai skenario dan data fiktif yang sama pada 25 November 2026. Panel Malam dan Meong tetap menjadi acuan aplikasi hingga pemilik memilih arah berikutnya.

Buka [index.html](index.html) dari checkout lengkap di peramban modern. Font dan ilustrasi menggunakan jalur relatif ke `apps/web`. Tampilan bisa dibuka tanpa server, koneksi internet atau akun. Di laptop, lihat ketiga panel berdampingan. Pada layar sempit gulir ke bawah untuk melihat B dan C. Pilih **Beranda** atau **Catat** di atas untuk beralih bersama. Di A dan C, **Lihat perhitungan** membuka rincian yang langsung terlihat di B.

## Beranda

![A menggunakan panel gelap dan cincin waktu, B menampilkan kalender dan hitungan terbuka, C memakai ilustrasi Meong](beranda.png)

| Konsep                     | Apa yang diuji                                                                          | Risiko yang perlu diamati                                                                               |
| -------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| A · Panel Malam Evolution  | Angka dominan, warna limau dan enam garis terang untuk enam hari. Rincian bisa dibuka.  | Apakah cincin dianggap persentase saldo? Apakah orang menemukan rincian?                                |
| B · Financial Intelligence | Kalender enam hari dan rincian operasional, tagihan dan anggaran wajib selalu terlihat. | Apakah lebih mudah menjelaskan selisih saldo? Apakah banyak angka memperlambat pencarian nominal utama? |
| C · Meong Signature        | Maskot, nominal terpusat dan ringkasan Langganan dengan bahasa sehari-hari.             | Apakah maskot membantu mengingat produk? Apakah ungu disangka penanda ruang Bersama?                    |

Jawaban untuk moderator. Aman dipakai Rp13.244.500 sampai 30 Nov, kira-kira Rp2.207.416 per hari selama enam hari termasuk hari ini. Saldo operasional Rp13.270.500, tagihan Rp0 dan sisa anggaran wajib Rp26.000. Langganan terpakai Rp154.000 dari Rp180.000. Persentase utuh mengikuti tampilan acuan.

## Catat

![A menampilkan kisi kategori, B menunjukkan dampak pengeluaran, C menyusun ringkasan seperti struk](catat.png)

Catatan contoh adalah kopi susu Rp35.000 dari BCA hari ini, hanya terlihat di Pribadi. A menonjolkan pilihan kategori. B menampilkan dampak pengeluaran sebelum konfirmasi. C menekankan rincian seperti struk dan siapa yang melihatnya. Tanyakan ke mana uang akan dicatat dan siapa yang akan melihatnya. Minta peserta menjelaskan jawabannya tanpa dituntun.

Semua nilai merupakan contoh statis. Perubahan nominal pada B berlaku untuk contoh ini saja. Perhitungan dampak di aplikasi harus berasal dari SQL yang mempertimbangkan kategori dan sisa anggaran wajib. Papan tidak mengirim atau menyimpan transaksi. Gunakan prototipe interaktif terpisah untuk mengukur waktu dan ketukan.

## Cara memutuskan

1. Pakai papan ini untuk diskusi internal. Untuk tes lima detik, perlihatkan satu konsep saja pada paparan pertama dan rotasi konsep antarpeserta. Catat jumlah jawaban benar untuk nominal, periode, dan ruang tujuan per kelompok. Laporkan penyebutnya.
2. Mulai dari A sebagai pembanding karena memakai identitas saat ini. Pertimbangkan kalender B jika arti cincin membingungkan. Pertahankan maskot C hanya jika tidak mengganggu pengenalan nominal dan ruang. Warna dan tata letak berbeda bersamaan sehingga hasil awal menilai konsep secara utuh.
3. Setelah pemilik memilih, verifikasi versi Bersama, kedua tema, pengaturan warna profil, nominal panjang atau negatif, tagihan terlambat dan keadaan kosong. Uji dengan keyboard perangkat fisik. Jaga akses ke seluruh jenis transaksi dan pilihan kategori. Jangan memakai hasil papan untuk menyatakan aplikasi siap rilis.

## Verifikasi dan pemutakhiran

- Referensi visual mengikuti [DESIGN.md](../../../DESIGN.md), [Meong](../meong-tema-kucing.md) dan [PRD §7](../../product/PRD.md). Warna B dan C adalah eksperimen. Papan menggunakan Plus Jakarta Sans dan SVG proyek, tanpa pustaka atau JavaScript tambahan.
- Chromium pada lebar 320, 390, 970, 971, 1024 dan 1280 px tidak menunjukkan luapan horizontal atau gambar rusak pada kedua layar. Pemeriksaan axe pada 1280 px dengan tag wcag2a, wcag2aa, wcag21aa dan wcag22aa tidak menemukan pelanggaran. Ini pemeriksaan awal untuk papan saja.
- Jika mengubah HTML atau CSS, periksa seluruh lebar di atas. Uji kedua tab dengan keyboard, buka kedua rincian, lalu cek arah tautan Catat di masing-masing panel. Simpan tangkapan satu halaman penuh pada lebar 1280 px, tinggi viewport 900 px, skala 1, setelah font dan gambar termuat. Gunakan `#beranda` untuk `beranda.png` dan `#catat` untuk `catat.png`. Jalankan `pnpm exec prettier --check docs/design/studi-pilot` dari root proyek.

### Versi satu berkas

Untuk tinjauan lokal lintas alat, dari akar repo setelah instalasi, jalankan `node docs/design/studi-pilot/kemas.mjs > ../DompetKu-Konsep.html` jika tujuan belum ada. Skrip menyematkan CSS, font beserta lisensi OFL dan gambar. Buka hasilnya tanpa server. Jangan commit salinan HTML terkemas. Sumber yang diedit tetap `index.html` dan `studi.css`. Gunakan data fiktif dan minta izin pemilik sebelum membagikan ke luar tim.
