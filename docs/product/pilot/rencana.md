# DompetKu | Rencana pilot dan keputusan peluncuran

Revisi 2 · adc169c · Gunakan bersama [audit awal](audit-awal.pdf) dan [simulasi pengeluaran](simulasi/index.html). Acuan interaktif diuji di Chromium memakai data demo 25 November 2026. Tangkapan layar portofolio adalah referensi tambahan. Belum ada observasi pengguna nyata atau verifikasi produksi.

> Catatan riwayat. PDF mendahului perbaikan Catat. Lihat [bukti pengujian terbaru](../../koordinasi/status.md) dan [peta layar](peta-layar.md) sebelum menggunakan hasilnya.

## Keputusan produk

Uji dengan pasangan yang berbagi biaya rumah tetapi tetap ingin uang pribadi terpisah. Pertanyaan utama mereka sebelum membeli sesuatu adalah “Berapa yang masih bisa kupakai setelah tagihan?” Uji apakah masing-masing bisa menjawab tanpa perlu membagikan saldo pribadi. Gunakan data fiktif hingga persyaratan privasi dan isolasi dipenuhi.

## Sprint penemuan, 10 hari kerja

| Waktu | Penanggung jawab                   | Hasil dan syarat selesai                                                                                                                                                                                                                                                                                   |
| ----- | ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1–2   | PM dan marketing                   | Rekrut lima pasangan dengan persetujuan. Gali kejadian terakhir mereka salah menghitung uang bebas atau salah membagi biaya. Jangan minta nominal riil.                                                                                                                                                    |
| 1–2   | Backend dan database               | Petakan undangan, kepemilikan, pemisahan antarpasangan, batas kapasitas dan proses ketika pasangan berpisah. Satu database dibatasi satu rumah tangga dan dua profil. Gunakan demo terpisah untuk riset. Bandingkan biaya operasional instalasi terpisah dengan perubahan model untuk banyak rumah tangga. |
| 3–4   | UI/UX dan frontend                 | Bandingkan acuan dan usulan Beranda dan Catat dalam sesi latihan. Uji tema terang dan gelap pada lebar 320, 390 dan 1280 px, pembesaran teks, keyboard, nominal panjang dan keadaan kosong.                                                                                                                |
| 3–5   | Keamanan, database dan operasional | Tinjau bukti pengujian izin ruang, 2FA, pemulihan akun, pencabutan sesi, kebijakan log dan pemulihan cadangan di lingkungan uji. Catat pemilik risiko dan hasil aktual.                                                                                                                                    |
| 5–7   | Riset dan PM                       | Uji peserta secara individu dengan urutan versi bergantian, lalu bersama. Catat keberhasilan, waktu, salah ruang, serta pemahaman siapa yang dapat melihat transaksi.                                                                                                                                      |
| 8–9   | Marketing dan pemilik              | Uji dua judul dengan demo yang sama. Minta komitmen ikut pilot dan alasan bersedia membayar per pasangan. Tetapkan harga percobaan setelah wawancara.                                                                                                                                                      |
| 10    | PM dan Scrum Master                | Putuskan lanjut, revisi atau hentikan. Lampirkan hasil, risiko, pemilik tindakan dan tanggal evaluasi berikutnya.                                                                                                                                                                                          |

Scrum Master menjaga satu daftar tugas, menandai hambatan setiap hari dan membatasi pekerjaan aktif. Pemilik menyetujui biaya, kebijakan data, harga dan rilis. Satu perubahan punya satu pelaksana dan satu peninjau independen.

## Eksperimen desain Panel Malam

Pertahankan angka dominan, warna limau dan navigasi bawah (DESIGN.md). Bandingkan versi sekarang dengan variasi berikut.

- Beranda HP, gambar 01. “Pribadi” tampil di judul, pemilih dan kartu. Ganti judul dengan “Beranda”, pertahankan pemilih ruang dan uji apakah label ketiga masih diperlukan. Tampilkan periode dan angka harian dekat nominal utama. Biarkan peringatan terlihat, sediakan tindakan untuk melihat daftar tagihan terlambat sesuai jumlah sebenarnya. Sediakan rincian perhitungan satu ketukan dari angka utama. Gunakan hasil perhitungan server yang sama.
- Beranda desktop, gambar 01. Uji memindahkan transaksi terakhir ke bawah kartu utama ketika tidak ada checklist. Area kanan memuat tindakan mendesak. Periksa juga keadaan dengan utang dan kontribusi aktif dalam _real/beranda.tsx.
- Catat, gambar 02. Uji “Simpan ke Pribadi” yang berubah sesuai ruang. Tampilkan nama dompet utuh dalam pemilih dan beri label pada ikon yang maknanya belum jelas. Pastikan keyboard tidak menutupi tombol simpan.
- Transaksi, gambar 03. Pertahankan angka rata kanan. Saat nama panjang, izinkan dua baris dan pastikan deskripsi lengkap dapat diakses. Di Dompet, gambar 04, uji apakah pengguna bisa membedakan kekayaan bersih dari uang siap pakai.
- Protokol dengan data demo. Beri waktu lima detik melihat Beranda lalu tanyakan jumlah aman, periode dan risiko terdekat. Minta peserta mencatat kopi Rp35.000 untuk diri sendiri lalu belanja Rp120.000 untuk berdua. Minta mereka memperkirakan apa yang dilihat pasangan dan memeriksanya.
- Target PRD §7 menggantikan usulan 15 detik. Ukur median waktu catat ≤8 detik dan ≥70% catatan dalam ≤3 ketukan. Ketukan dihitung sejak Catat sampai Simpan, tanpa ketikan angka. Ukur durasi sejak dialog dibuka sampai konfirmasi simpan. Laporkan tugas yang gagal secara terpisah agar kegagalan tidak hilang dari evaluasi.

## Protokol yang bisa dijalankan moderator

**Pemisahan studi.** Papan [tiga konsep](../../design/studi-pilot/README.md) menggunakan A/B/C untuk arah visual. Protokol di bawah membandingkan hanya dua versi yang dapat dipakai, Acuan dan Simulasi (turunan awal Panel Malam). Ini belum menguji kinerja Financial Intelligence atau Meong Signature. Uji pemahaman visual ketiga konsep secara terpisah dan acak urutannya. Jangan menghitung waktu simpan dari layar statis. Jangan paparkan angka yang sama sebelum uji lima detik.

1. Minta persetujuan. Jangan gunakan rekening nyata, data identitas atau nama orang. Siapkan sesi baru untuk setiap peserta. Versi Acuan adalah prototipe proyek pada rute `/pribadi/beranda?today=2026-11-25`, versi Simulasi adalah [simulasi pengeluaran](simulasi/index.html). Tombol Lihat acuan menampilkan gambar statis untuk review visual saja. Jalankan Acuan dan Simulasi terpisah untuk mengukur tugas.
2. Pertahankan perangkat, tema, besar teks, dan koneksi yang sama. Tunggu judul “Aman dipakai sampai 30 Nov”. Jika ketukan pertama hilang, catat sebagai kegagalan. Pisahkan percobaan ulang. Mulai dengan versi sesuai tabel. Ukur pemahaman hanya pada versi pertama agar peserta tidak menghafal jawaban. Jangan biarkan pasangan saling membantu.
3. Setelah lima detik, sembunyikan layar. Tanyakan “Berapa yang bisa kamu pakai? Sampai kapan?” Jawaban acuan adalah Rp13.244.500 sampai 30 November. Setelah layar dikembalikan, tanyakan cara menemukan selisih Rp26.000 dari saldo operasional. Di Simulasi tanyakan arti cincin. Jawabannya enam hari termasuk hari ini.
4. Gunakan tugas kopi untuk jalur cepat di ruang Pribadi, lalu tugas belanja dapur untuk perpindahan ke Bersama. Minta peserta memprediksi siapa yang dapat melihat catatan sebelum menyimpan. Lakukan pertanyaan lanjutan setelah waktu diukur. Lihat kembali ruang asal. Reset seluruh sesi saat berpindah peserta. Jangan merekam nominal riil, percakapan pribadi, atau isi catatan.
5. Pada tiap baris isikan hasil pemahaman pertama (benar atau salah), lalu detik dan ketukan per versi untuk masing-masing tugas. Tandai gagal bila tidak selesai. Catat penempatan salah ruang dan kendala keyboard. Uji judul pemasaran sesudah tugas supaya tidak membocorkan jawaban. Ganti urutan judul di tiap sesi.

| Peserta | Urutan           | Angka dan periode | Kopi Acuan | Kopi Simulasi | Belanja Acuan | Belanja Simulasi | Salah ruang / kendala |
| ------- | ---------------- | ----------------- | ---------- | ------------- | ------------- | ---------------- | --------------------- |
| U01     | Acuan → Simulasi |                   |            |               |               |                  |                       |
| U02     | Simulasi → Acuan |                   |            |               |               |                  |                       |
| U03     | Acuan → Simulasi |                   |            |               |               |                  |                       |
| U04     | Simulasi → Acuan |                   |            |               |               |                  |                       |
| U05     | Acuan → Simulasi |                   |            |               |               |                  |                       |
| U06     | Simulasi → Acuan |                   |            |               |               |                  |                       |
| U07     | Acuan → Simulasi |                   |            |               |               |                  |                       |
| U08     | Simulasi → Acuan |                   |            |               |               |                  |                       |
| U09     | Acuan → Simulasi |                   |            |               |               |                  |                       |
| U10     | Simulasi → Acuan |                   |            |               |               |                  |                       |

**Keputusan setelah sesi.** Usulan perlu dipahami minimal 4 dari 5 peserta yang melihat Simulasi dahulu. Laporkan hasil Acuan secara terpisah. Tinjau semua transaksi salah ruang sebelum melanjutkan. Bandingkan durasi dan ketukan tiap tugas per versi, dengan pembilang dan penyebut. Jumlah ini belum cukup untuk menyimpulkan keunggulan statistik atau kemauan pasar membayar.

## Urutan tugas untuk tim

| Prioritas                         | Pemilik                      | Pekerjaan dan bukti selesai                                                                                                                                                                                                                                                                                                                                                                                                                  |
| --------------------------------- | ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sebelum uji terukur               | Frontend + QA                | Selidiki ketukan pertama yang hilang. Pada Chromium 390 × 844, zona America/Los_Angeles, waktu 2026-10-30T17:30Z dan rute /pribadi/beranda tanpa parameter, ketuk Catat segera. Pada 3 dari 6 sesi kolom tanggal tidak muncul dalam lima detik. Sebagai kontrol tunggu “Aman dipakai sampai 31 Okt” (6 dari 6 berhasil). Usul syarat selesai 20 dari 20 ketukan pertama membuka tepat satu dialog dengan tanggal 31 Okt tanpa ketukan kedua. |
| Sebelum perubahan desain digabung | QA + UI/UX                   | Pisahkan cek fokus, animasi, dan audit axe. Uji keyboard perangkat fisik pada panel yang lebih tinggi, pembesaran 200%, data kosong, Aman dipakai negatif, nama panjang, dan akses ke seluruh fitur Catat. Verifikasi ukuran JavaScript rute dingin ≤162 kB gzip untuk aplikasi.                                                                                                                                                             |
| Sebelum pilot dengan akun nyata   | Backend + database + privasi | Tinjau migrasi 0003, 0004, 0006, 0007 dan tes 01_pendaftaran.sql. Sepakati model rumah tangga dan penutupan akun, lalu lampirkan bukti pengujian izin dan pemulihan. Jangan sekadar menaikkan batas profil.                                                                                                                                                                                                                                  |
| Sebelum janji komersial           | Pemilik + marketing          | Selesaikan dokumen legal, validasi biaya dan mekanisme bantuan. Tunda promosi WhatsApp berbasis OpenWA sampai jalur resmi dan persyaratan penyedia diperiksa.                                                                                                                                                                                                                                                                                |

**Batas prototipe.** Simulasi menyimulasikan sebagian pengeluaran dari dompet operasional di memori. Berkas ini tidak mengakses database, tidak menjalankan pembayaran, dan tidak memvalidasi privasi lintas akun. Pertahankan perhitungan uang di SQL, jalur Catat lanjutan dan izin ruang pada implementasi produksi.

## Sebelum data nyata atau pembayaran

1. Periksa [audit komersial](../kesiapan-komersial.md) sebelum pilot. LICENSE sudah ada. Halaman (legal)/privasi dan syarat masih berisi ISI PEMILIK. Lengkapi identitas, kontak, waktu respons, harga, pengembalian dana dan ketentuan layanan bersama penasihat hukum. legal.test.tsx saat ini mengharapkan placeholder. Buat tugas terpisah agar pemeriksaan rilis menolak placeholder.
2. Cocokkan teks persetujuan dengan migrasi 0155_hapus_akun.sql. Uji masa tenggang 30 hari, pembatalan, anonimisasi, data Bersama yang dipertahankan, pengecualian pemilik dan retensi cadangan. Jangan menjanjikan penghapusan instan.
3. Wajib ada bukti untuk isolasi data, rekonsiliasi saldo, proses undangan, pemulihan cadangan, petugas dukungan, respons insiden dan penghentian pilot. Tunda jika ada kebocoran, selisih saldo, atau pemulihan belum terbukti. Pisahkan lingkungan demo dan produksi.
4. Sebelum berbayar, uji pembayaran, pembatalan, penanganan gagal bayar dan pengembalian dana. Validasi kewajiban hukum setempat. Jangan mengirim informasi transaksi, tangkapan layar nyata atau kredensial ke alat AI dan analitik.

## Pesan dan pengukuran

- Pesan 1 — “Berapa yang aman dipakai sampai gajian?”
- Pesan 2 — “Atur uang berdua, tetap punya ruang pribadi.”

Ajakan “Coba dengan data demo”. Gunakan contoh berurutan dari cek saldo aman ke catat lalu lihat hasil bersama. Ukur peserta yang menyelesaikan demo dan meminta undangan per judul, bukan hanya klik.

Setelah persyaratan dipenuhi, ukur aktivasi per pasangan (keduanya bergabung dan mencatat transaksi bersama pertama dalam 48 jam), penggunaan kembali pada minggu kedua dan keempat, serta komitmen membayar harga yang ditawarkan. Catat pembilang dan penyebut. Gunakan pencatatan manual dengan persetujuan selama pilot tanpa nominal, isi transaksi atau nama akun.

## Pembagian alat

ChatGPT untuk keputusan produk, prioritas dan sintesis. Gemini di Antigravity untuk eksplorasi visual dan pengujian alur. Claude untuk tinjauan independen atas spesifikasi dan perubahan kode. Codex dapat menjalankan implementasi dan pengujian jika tersedia. Pertukaran melalui ringkasan yang sudah dibersihkan. Tiap serah terima memuat tujuan, batasan, versi kode, bukti, keraguan dan keputusan yang dibutuhkan. Jangan izinkan dua alat menyunting berkas yang sama bersamaan. Akses lintas akun tidak diasumsikan.

## Menjalankan ulang uji simulasi

Buka [simulasi](simulasi/index.html) dari checkout lengkap. Gunakan peramban dengan JavaScript aktif. CSS dan ilustrasi merujuk ke aset lokal repo. Gambar pembanding di `simulasi/acuan/` berasal dari Playwright pada demo proyek `adc169c`, ruangan Pribadi dan Bersama, tema gelap dan terang, lebar 390 dan 1280 piksel. Perhitungan sederhana di simulasi hanya untuk contoh terpisah ini. Jangan menyalinnya ke aplikasi.

Setelah instalasi, jalankan `node docs/product/pilot/cek-simulasi.mjs` dari akar repo dengan Chromium Playwright atau variabel `PW_CHROMIUM_PATH`. Uji ini membaca dokumen lokal memakai Playwright tanpa server. Cakupannya adalah 24 kombinasi layar, ruang, tema dan lebar, gambar acuan, penyimpanan, pergantian ruang, pengurungan dan reset. Jalankan terpisah dari suite aplikasi.

Hasil lokal pada cabang `claude/p0-catat-studi-desain`. Alur pengeluaran, pergantian ruang, urungkan dan reset lulus di Chromium pada lebar 320, 390 dan 1280 piksel. Seluruh 24 pemeriksaan axe pada simulasi selesai tanpa temuan. Hasil ini belum mencakup pembaca layar atau pengujian peserta.
