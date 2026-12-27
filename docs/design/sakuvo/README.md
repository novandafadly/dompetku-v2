# Sakuvo • Lima layar interaktif

**[Unduh demo lima layar](lima-layar.html)** · [Lihat ilustrasi konsep](lima-layar.svg) · [Strategi komersialisasi](../../product/sakuvo.md)

Di GitHub, buka berkas HTML lalu pilih **Download raw file**. Buka berkas yang diunduh di peramban modern dengan JavaScript aktif. Tidak perlu server atau akun. Simulasi ini memakai data fiktif, tanpa pengiriman data dan tanpa penyimpanan permanen.

![Ilustrasi konsep Beranda, Rencana, Dompet, Catat dan Bersama](lima-layar.svg)

Gambar ini merupakan ilustrasi tata letak ringkas. Tangkapan layar uji pada bagian versi awal di bawah hanya berlaku untuk versi awal.

## Coba satu alur lengkap

1. Di **Beranda**, lihat Rp3 juta yang bisa dipakai selama 15 hari. Buka “Dari mana angka ini?” dan ketuk cicilan ponsel untuk melihat saldo setelah tagihan itu.
2. Di **Rencana**, pilih toples Keinginan. Buka riwayat Kopi & camilan. Penggunaan awal Rp180.000 dari batas Rp500.000.
3. Di **Catat**, pilih Rp25.000, Rekening harian dan Kopi & camilan. Periksa dampaknya sebelum menyimpan di demo. Angka aman sekarang Rp2.975.000 dan pemakaian kopi Rp205.000.
4. Di **Dompet**, geser kartu atau pakai panah. Saldo Rekening harian menjadi Rp3.225.000. Tunai tetap Rp1.000.000. Pilih Urungkan di riwayat untuk membalik catatan.
5. Di **Bersama**, lihat porsi tujuan Liburan berdua. Sisa bagianku Rp2 juta dan sisa porsi pasangan Rp1,6 juta. Transaksi pribadi tidak mengubahnya. Coba Catat di ruang ini untuk memilih Kas bersama secara otomatis.
6. Uji tema gelap, lalu pilih **Atur ulang demo**. Membuka ulang berkas juga menghapus catatan demo.

## Sistem desain yang diusulkan

- **Warna dan identitas** — Ikuti [Panel Malam](../../../DESIGN.md). Pertahankan lime untuk Catat, ungu untuk Bersama dan teks status selain warna. Gunakan langit senja sebagai ilustrasi waktu. Garis atap dekoratif sehingga tidak dibaca sebagai grafik saldo.
- **Tipografi dan jarak** — Angka utama 29–47 px, judul layar 23–32 px, isi 15 px dengan angka tabular. Panel radius 20 px, jarak antarpanel 13–18 px. Demo memakai font sistem. Aplikasi tetap memakai font dan token proyek.
- **Tiga toples** — Contoh pembagian 50/30/20 dari Rp10 juta. Dua toples belanja menunjukkan saldo anggaran tersisa. Garis putus-putus menandai acuan waktu. Toples ketiga menunjukkan dana yang sudah ditabung. Satu ikan mewakili satu persepuluh penuh. Angka tetap terlihat.
- **Laju belanja** — Bandingkan pemakaian Rp3,75 juta dari Rp8 juta dengan 16 hari penuh dari 31 hari. Hari ini masuk 15 hari tersisa. Ini indikator laju, bukan prediksi pendapatan. Cincin per kategori menunjukkan persentase terpakai.
- **Jejak tagihan** — Urut menurut jatuh tempo. Satu ketukan membuka saldo sesudah setiap tagihan dengan asumsi tidak ada transaksi lain. Pertahankan peringatan yang terlambat di aplikasi.
- **Kartu dompet** — Gunakan ilustrasi Meong dengan latar berbeda. Geser, pilih kartu atau gunakan tombol panah. Akses cepat Catat hanya satu di navigasi utama. Hindari tombol mengambang menutupi angka.
- **Tujuan pasangan** — Tampilkan saldo gabungan dan sisa porsi pribadi lebih dulu. Rincian kontribusi pasangan dapat dibuka. Data pribadi anggota tidak muncul di ringkasan Bersama.
- **Gerak dan akses** — Utamakan kontrol bawaan, tombol dengan nama aksesibel, fokus terlihat dan ukuran sentuh 44 px. Panah dan toples memakai transformasi singkat jika gerakan diizinkan. Uji keyboard dan pembaca layar di perangkat sebelum integrasi.

## Serah terima ke Claude Code

- Demo berdiri sendiri dan tidak diimpor aplikasi. Ukuran sumber UTF-8 30.299 byte termasuk 16.735 byte logika simulasi sebelum kompresi. Tanpa pustaka, font jarak jauh, pelacak atau gambar eksternal. Ilustrasi SVG di atas hanya untuk dokumentasi.
- Nilai dan hitungan demo hanya untuk eksplorasi. Jangan pindahkan hitungan saldo di browser ke produk. Gunakan SQL, akses per ruang dan komponen Meong yang ada. Jangan kirim data kedua ruang ke browser untuk disaring di sisi klien. Alokasi 50/30/20, ilustrasi senja, kartu dan riwayat enam bulan adalah usulan desain.
- Pemeriksaan baru mencakup eksekusi fungsi JavaScript dengan simulasi elemen halaman, perpindahan layar, matematika contoh, catatan pribadi dan bersama, penolakan nominal tidak valid, pembatalan, pengaturan ulang dan pemeriksaan struktur ilustrasi. Uji peramban belum dijalankan untuk versi ini karena lingkungan lokal tidak tersambung. Hasil tes versi awal tidak boleh dipakai sebagai bukti performa versi ini.
- Urutan uji integrasi yang disarankan adalah Rencana dan toples, Jejak tagihan, lalu kartu Dompet dan Catat. Uji lebar 320, 390, 768 dan 1280 px, keyboard layar kecil, nominal panjang, perubahan orientasi, geser kartu, anggaran terlampaui dan gerak terbatas. Bandingkan ukuran rute serta kecepatan membuka Catat dan menyimpan sebelum serta sesudah perubahan.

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
