# Sakuvo • Arah desain gabungan

**[Coba demo revisi](lima-layar.html)** · [Strategi komersialisasi](../../product/sakuvo.md) · [Aturan visual aplikasi](../../../DESIGN.md)

Buka berkas HTML di GitHub, pilih **Download raw file** dan buka berkas di peramban modern dengan JavaScript aktif. Semua angka fiktif. Memuat ulang halaman menghapus catatan demo.

## Keputusan desain

Gunakan aplikasi saat ini sebagai dasar. Pertahankan alur yang sudah cepat dan informasi yang penting untuk keputusan keuangan. Referensi visual memberi alternatif untuk diuji. [Ilustrasi lima layar](lima-layar.svg) adalah arsip eksplorasi pertama. Navigasi, kartu geser dan tiga toples di ilustrasi itu telah digantikan dalam demo revisi.

- **Navigasi.** Pertahankan Beranda, Transaksi, Catat, Dompet dan Rencana. Pribadi dan Bersama adalah pilihan ruang di atas. Saat berpindah ruang dari Dompet atau Transaksi, pengguna tetap di halaman yang sama. Seluruh daftar mengikuti ruang aktif.
- **Beranda.** Pertahankan Aman Dipakai, tanggal gajian, status, Meong dan perubahan langit pada aplikasi. Prioritaskan tagihan dekat dan anggaran yang harus diperhatikan. Uji rincian perhitungan yang dapat dibuka saat tidak ada peringatan. Jangan sembunyikan kekurangan saldo atau kewajiban terlambat. Ilustrasi senja di demo adalah contoh satu waktu.
- **Catat.** Pertahankan lembar cepat, input teks seperti “kopi 25rb”, pilihan kategori, fitur pindah ruang eksplisit dan Urungkan. Uji satu baris “Aman setelah dicatat” yang tidak menambah langkah atau menutupi Simpan. Dalam demo, lembar hanya menyimulasikan pengeluaran angka. Batal atau Escape kembali ke layar asal.
- **Dompet.** Tampilkan daftar saldo agar pengguna dapat membandingkan semua dompet dalam ruang aktif tanpa menggeser kartu. Pilih baris untuk melihat rincian. Pertahankan kelompok, aset, kekayaan bersih dan pencocokan saldo di produk. Kartu dekoratif belum menjadi prioritas.
- **Rencana.** Pertahankan toples ikan per kategori, struktur kategori dan periode gajian pengguna. Uji penanda waktu pada total anggaran dan tren enam bulan ketika rincian dibuka. Angka 50/30/20 hanya contoh opsional. Hindari menilai sewa yang dibayar sekali di awal bulan dengan asumsi pengeluaran merata setiap hari.
- **Tagihan.** [Jalur tagihan](../../../apps/web/src/app/%5Bruang%5D/_real/jalur.tsx) sudah memiliki jejak kaki, pilihan 30/60/90 hari dan saldo sesudah tiap tanggal. Pertahankan pengelompokan per tanggal dan peringatan. Demo hanya menampilkan beberapa tagihan dalam satu bulan.
- **Bersama.** Uji ringkasan satu tujuan di Beranda Bersama. Tampilkan sisa porsi pengguna dan beri akses ke rincian kontribusi. Pertahankan setoran, aktivitas, patungan dan pengaturan porsi di aplikasi.

## Coba satu alur lengkap

1. Di **Pribadi → Beranda**, lihat Rp3 juta aman dipakai. Pilih Lihat semua pada tagihan, buka cicilan ponsel, lalu kembali ke Anggaran di Rencana.
2. Pilih toples **Kopi & camilan**. Terpakai Rp180.000 dari Rp500.000. Buka riwayat enam bulan.
3. Buka **Catat** lalu pilih Batal. Rincian yang dibuka tetap tersedia. Coba lagi dengan Rp25.000 dari Rekening harian dan kategori Kopi & camilan. Perkiraan menjadi Rp2.975.000. Setelah Simpan, penggunaan kopi menjadi Rp205.000.
4. Di **Dompet**, bandingkan Rekening harian Rp3.225.000 dan Tunai Rp1.000.000. Beralih ke **Bersama** di atas. Hanya Kas bersama yang terlihat di daftar dan pilihan Catat.
5. Di **Transaksi**, pastikan catatan kopi hanya ada di Pribadi. Urungkan di Pribadi. Kembali ke Beranda Bersama untuk mengecek sisa porsi tujuan liburan sebesar Rp2 juta.

## Serah terima ke Claude Code

- Terapkan perubahan kecil secara terpisah. Uji dahulu apakah pengguna bisa mencatat kopi dari halaman mana pun tanpa kehilangan konteks, membandingkan saldo sekali lihat dan membedakan saldo pribadi dari saldo bersama. Bandingkan jumlah ketukan, waktu, kesalahan memilih ruang dan keterbacaan dengan versi saat ini.
- Gunakan token, komponen dan otorisasi aplikasi yang ada. Pertahankan perhitungan SQL dan batas 162 kB JavaScript per rute. Data kedua ruang tersedia di satu berkas hanya untuk simulasi fiktif. Validasi hak akses harus dilakukan di server. Jangan menyalin logika uang demo ke layanan.
- Demo mandiri berukuran 29.740 byte sebelum kompresi, tanpa aset atau pustaka eksternal. Fungsi JavaScript diperiksa dengan simulasi elemen halaman untuk navigasi, catatan, pemilihan dompet, validasi, pembatalan, pergantian ruang dan pengaturan ulang. Belum ada verifikasi browser untuk revisi ini. Periksa fokus dan Escape pada dialog, keyboard layar kecil, tema, pembaca layar, serta lebar 320, 390 dan 1280 piksel sebelum integrasi.

---

## Versi awal • Uji beranda ringan

**Pertanyaan desain** — Setelah lima detik, bisakah pengguna menyebut jumlah yang aman dipakai, sampai tanggal berapa, dan apakah itu uang pribadi atau bersama?

[Coba beranda](beranda.html) dengan mengunduh satu berkas HTML dan membukanya di peramban modern. Pilih **Bersama**, buka **Dari mana angka ini?**, cek dua tagihan lainnya, lalu ganti tema. Gunakan Tab, tombol panah pada pemilih ruang dan Enter pada rincian jika memakai papan ketik.

[Beranda Pribadi di desktop](pribadi.png) · [Beranda Bersama di ponsel](bersama.png) · [Hipotesis bisnis](../../product/sakuvo.md)

## Apa yang berubah di contoh ini?

Pada [layar awal](../profil-screens/beranda-dark-390.png), satu nominal tampil tiga kali ketika belum ada potongan. Dua kartu kosong muncul sebelum panduan untuk mulai mencatat. Di [desktop](../profil-screens/beranda-light-1280.png), ruang kosong di bawah dua kartu itu mendorong riwayat transaksi ke baris berikutnya.

| Yang diuji                                                    | Alasan dan pengaman                                                                                                                                                                   |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Jumlah aman, batas tanggal dan estimasi harian di satu tempat | Tampilkan angka yang membantu pengguna mengambil keputusan. Rincian saldo dan potongan terbuka dalam satu ketukan. Peringatan lewat batas tetap perlu terlihat tanpa membuka rincian. |
| Satu Meong di Pribadi, dua di Bersama                         | Pertahankan karakter [Panel Malam](../../../DESIGN.md). Warna, jumlah kucing, nama ruang dan pilihan aktif saling melengkapi. Satu jendela menyala untuk setiap hari tersisa.         |
| Tagihan terlambat dulu, lalu yang terdekat                    | Contoh Bersama menaruh iuran terlambat di atas listrik yang akan jatuh tempo. Jelaskan bahwa tagihan sudah mengurangi angka aman agar pengguna tidak menguranginya dua kali.          |
| Anggaran dengan persentase dan rincian                        | Pengguna bisa membedakan anggaran wajib yang mengurangi angka aman dari pengeluaran opsional. Hindari grafik besar untuk satu rasio.                                                  |

**Batas contoh** — Eksplorasi ringkasan beranda dengan data dari [contoh desain](../claude-design/contoh-data.json) dan salinan SVG malam dari [MeongScene](../../../apps/web/src/components/meong/scene.tsx). Logo sementara. Tidak ada autentikasi, penyimpanan, formulir Catat atau perubahan pada rute aplikasi. Kedua ruang dalam HTML berisi data fiktif. Saat implementasi, kirim hanya data ruang yang telah diotorisasi di server. Menyembunyikan isi lewat CSS tidak melindungi data. Gunakan kembali komponen, token, data dan perhitungan SQL aplikasi.

## Apa yang sebaiknya diuji berikutnya?

1. **Akun baru.** Tampilkan satu langkah yang relevan di bawah angka utama. Jika saldo sudah ada tetapi belum ada tagihan, coba “Tambahkan tagihan agar perkiraan lebih lengkap”. Tetap sediakan jalur melewati langkah ini. Jangan mengesankan bahwa perkiraan sudah mencakup kewajiban yang belum dicatat.
2. **Catat.** Pertahankan tombol utama yang mudah dijangkau ibu jari. Saat lembar terbuka, fokuskan kolom nominal atau teks sesuai mode terakhir. Tampilkan status penyimpanan tanpa menggeser tombol. Tampilkan sukses hanya setelah server mengonfirmasi. Uji ketukan ganda, kegagalan jaringan, perbaikan data dan Urungkan.
3. **Duo.** Uji kartu tujuan yang menampilkan progres bersama serta sisa porsi pengguna aktif. Ukur apakah pasangan memahami porsi masing-masing dan batas akses data. Prioritaskan tagihan terlambat jika ada.
4. **Halaman pemasaran.** Uji pengalih Pribadi dan Bersama dengan data demo di sakuvo.id. Ukur berapa orang yang mencoba kedua ruang dan mendaftar. Hindari pengiriman nominal dan isi transaksi ke analitik.

## Batas performa dan hasil pemeriksaan

- HTML mandiri berukuran 34.373 byte atau 5.646 byte dengan `gzip -n -9 -c beranda.html`. Ukuran terkompresi adalah simulasi. Tanpa JavaScript aplikasi, font eksternal, pustaka grafik atau permintaan aset tambahan. PNG untuk dokumentasi tidak dimuat oleh contoh.
- Chromium lokal pada lebar 320, 390, 790, 810 dan 1200 piksel, dua ruang dan dua tema. Saat rincian dibuka, tidak ada gulir horizontal atau label kontrol dan ringkasan dengan tinggi di bawah 44 piksel. Pemindaian axe pada lebar 390 di empat kombinasi tidak melaporkan pelanggaran. Tab, Spasi, panah kanan dan Enter berhasil mengganti tema, memilih ruang dan membuka rincian. Saat pengurangan gerak aktif, durasi transisi panah nol detik. Tetap perlu uji manual dengan pembaca layar dan pengguna.
- Pada revisi aplikasi `1e3ff9e`, sembilan rute prototipe lulus [uji ukuran JavaScript](../../../apps/web/tests/e2e/budget.spec.ts) dengan [batas 162 kB per rute](../../adr/0002-js-budget.md). Angka tersebut berbeda dari ukuran HTML di atas. Contoh ini tidak memberikan hasil pengukuran kecepatan produksi.

**Cara membandingkan sebelum dan sesudah integrasi**

1. Bandingkan dua build produksi memakai data demo identik, perangkat Android kelas menengah dan profil jaringan yang sama. Pisahkan cache kosong dari kunjungan ulang. Ulangi alur buka Beranda, pindah ruang, buka Catat, simpan dan urungkan. Amati juga koneksi lambat.
2. Catat ukuran JS per rute, waktu sampai kolom siap menerima input, dan waktu dari Simpan sampai konfirmasi. Ukur waktu respons server secara terpisah. Respons visual cepat saat menyimpan tidak menjamin transaksi selesai lebih cepat.
3. Untuk pengguna nyata, pantau persentil ke-75 terpisah antara ponsel dan desktop. Sasaran LCP ≤ 2,5 detik, INP ≤ 200 milidetik dan CLS ≤ 0,1. Periksa juga penurunan dibanding versi sebelumnya meski masih di bawah ambang. Hindari merekam isi layar, nama dompet atau nominal.
4. Bandingkan kesalahan memilih ruang, ketepatan membaca jumlah aman dan waktu menyelesaikan pencatatan. Bila tampilan terlihat menarik tetapi pengguna salah membaca saldo atau lebih lambat mencatat, perbaiki urutan informasinya sebelum rilis.

## Rujukan dan penerapan

- [web.dev, Web Vitals](https://web.dev/articles/vitals) dan [optimasi INP](https://web.dev/articles/optimize-inp) untuk ambang, persentil, dan pengukuran respons saat halaman masih memuat.
- [web.dev, optimasi LCP](https://web.dev/articles/optimize-lcp) untuk memprioritaskan elemen utama. Bila gambar utama menjadi elemen LCP, jangan memuatnya secara lambat dengan lazy loading.
- [MDN, details dan summary](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/details) untuk membuka rincian tanpa pustaka tambahan.
- [web.dev, animasi hemat kerja peramban](https://web.dev/articles/animations-guide) dan [MDN, prefers-reduced-motion](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/At-rules/@media/prefers-reduced-motion) untuk membatasi animasi pada perubahan kecil. Contoh hanya memutar panah dan memberi umpan balik tekan jika pengguna mengizinkan gerakan.
- [W3C, ukuran sasaran penunjuk](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html) membedakan batas minimum 24 × 24 piksel CSS dengan pengecualian dan ukuran lanjutan 44 × 44. Ikuti sasaran 44 piksel yang sudah dipilih proyek.
