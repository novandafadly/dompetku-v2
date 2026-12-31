# Sakuvo • Strategi komersialisasi

**Arahan pemilik** — Nama produk publik **Sakuvo**, domain tujuan **sakuvo.id**, pasar Indonesia untuk individu dan pasangan, dengan keluarga sebagai peluang lanjutan. Kode tetap proprietari. Kas kantor tetap opsional. Lihat [keputusan pada audit awal](kesiapan-komersial.md).

**Disetujui untuk beta** — Harga, kuota, dan pembagian fitur paket disetujui pemilik pada 29 Desember 2026 untuk masa beta, lalu dikunci sesudah ada data beta. **Usulan untuk diuji** — Target dan urutan pengembangan di bawah masih bisa berubah. Nama internal DompetKu v2 tetap berlaku di kode. Kepemilikan domain dan ketersediaan merek perlu diperiksa sebelum peluncuran. Perbarui dokumen ini saat ada keputusan baru, sertakan alasan dan tautan ke hasil eksperimen atau PR.

## Janji produk

> Uangmu, uang kita, semua terencana.

Untuk pekerja bergaji rutin, jawab “Berapa yang bisa kupakai sampai gajian?” lewat Aman Dipakai, periode gajian kustom, tagihan, dan anggaran. Untuk pasangan dengan rekening terpisah, jawab “Berapa bagianku bulan ini?” lewat tujuan bersama tanpa membuka transaksi pribadi pasangan. Gunakan manfaat pertama untuk menarik pengguna dan manfaat kedua untuk menjual Duo.

**Contoh demo Duo** — Dua orang menargetkan Rp10 juta dengan porsi 60:40. Belum ada uang bersama. Setelah orang pertama menyetor Rp2 juta dan orang kedua Rp1 juta, sisa porsi masing-masing Rp4 juta dan Rp3 juta. Tampilkan progres Rp3 juta dari Rp10 juta. Pasangan hanya melihat aktivitas bersama. Ini contoh sisa porsi total, bukan tagihan bulanan.

## Paket yang diuji

Freemium tanpa iklan. Harga per langganan dalam rupiah. Satu pembayar Duo membiayai dua akun terpisah. Anggota undangan tidak perlu membayar lagi.

| Fitur                                                            | Free                           | Plus                         | Duo                  |
| ---------------------------------------------------------------- | ------------------------------ | ---------------------------- | -------------------- |
| Bulanan                                                          | Rp0                            | Rp19.900                     | Rp34.900             |
| Tahunan                                                          | Rp0                            | Rp199.000                    | Rp349.000            |
| Akun                                                             | 1                              | 1                            | 2                    |
| Catat manual, riwayat, ekspor CSV                                | Tanpa batas                    | Tanpa batas                  | Tanpa batas          |
| Aman Dipakai, Bisa Beli, periode gajian                          | Ya                             | Ya                           | Ya                   |
| Dompet / kategori kustom                                         | 3 / 5                          | Tanpa batas                  | Tanpa batas          |
| Tagihan rutin                                                    | Tanpa batas                    | Tanpa batas                  | Tanpa batas          |
| Anggaran Wajib                                                   | Tanpa batas                    | Tanpa batas                  | Tanpa batas          |
| Anggaran biasa                                                   | 5                              | Tanpa batas                  | Tanpa batas          |
| Utang dan piutang aktif                                          | 3                              | Tanpa batas                  | Tanpa batas          |
| Smart Budget Insight                                             | Peringatan                     | Peringatan dan saran         | Peringatan dan saran |
| Laporan                                                          | Periode ini dan 3 periode lalu | Semua periode, lanjutan, PDF | Sama dengan Plus     |
| Tujuan tabungan / trip aktif                                     | 1 / 1                          | Tanpa batas                  | Tanpa batas          |
| Kalender arus kas                                                | 30 hari                        | 90 hari                      | 90 hari              |
| Deteksi langganan                                                | —                              | Ya                           | Ya                   |
| Aset, kekayaan bersih, saham manual                              | —                              | Ya                           | Ya                   |
| Catat AI / analisis AI per bulan                                 | 10 / 1                         | 150 / 10                     | 300 / 20 bersama     |
| Baca struk per bulan (perkiraan, biaya per struk belum dihitung) | 5                              | 60                           | 120 bersama          |
| Penyimpanan struk                                                | 25 MB                          | 1 GB                         | 2 GB bersama         |
| Ruang, anggaran, tujuan, kontribusi dan patungan bersama         | Uji Duo                        | Uji Duo                      | Ya                   |
| Keamanan akun, akses dan penghapusan data                        | Ya                             | Ya                           | Ya                   |

- Aman Dipakai dihitung dari tagihan dan anggaran Wajib, jadi membatasinya membuat angkanya salah. Riwayat transaksi dan ekspor CSV tetap tanpa batas di semua paket.
- Coba Plus 14 hari, dimulai saat pertama kali menekan fitur Plus, bukan saat daftar. Coba Duo 30 hari sejak pasangan menerima undangan. Tanpa kartu dan tanpa penagihan otomatis setelah uji coba. Ingatkan sebelum berakhir. Pulihkan hak paket asal yang masih berlaku. Tawaran upgrade muncul sekali di momennya dan tidak diulang.
- Tawarkan upgrade saat orang mencoba menambah dompet keempat, anggaran biasa keenam, tujuan kedua, melihat 90 hari, atau mengundang pasangan. Jelaskan batas sebelum mereka mengisi formulir panjang.
- Saat turun paket, data lama yang masih berhak diakses tetap dapat dibaca dan diekspor. Batasi penambahan objek di atas kuota. Pencatatan manual tetap tersedia. Keluar dari pasangan, turun paket, dan menghapus akun adalah tiga tindakan berbeda.
- **Keputusan pemilik, 29 Desember 2026:**
  - Plus masuk Duo: nilai sisa masa Plus dipotong dari harga Duo.
  - Pasangan keluar dari Duo: keduanya bisa membaca dan mengekspor riwayat bersama sampai tanggal keluar. Aktivitas sesudahnya tidak terlihat.
  - Beta: semua fitur gratis, belum ada pembayaran. Gelombang 1 berisi 20 orang (5 pasangan dan 10 pengguna solo). Gelombang 2 menambah 30 orang sesudah masalah gelombang 1 beres.
  - Diskon penguji: 50% untuk 12 bulan pertama paket tahunan (Plus Rp99.500, Duo Rp174.500), paling banyak 50 orang yang mencatat minimal 14 hari dan mengisi satu survei. Klaim dalam 30 hari sejak paket berbayar dibuka. Perpanjangan memakai harga normal dengan pengingat 30 hari sebelumnya.
- **Belum diputuskan:** aturan mengundang ulang dan pembaruan kuota. Uji biaya AI dan penyimpanan, termasuk biaya per struk, sebelum menjanjikan angka di situs.
- Tunda penjualan akses seumur hidup karena biaya berulang. Uji kredit AI tambahan Rp9.900 dan tambahan 2 GB Rp9.900/bulan hanya bila pemakaian mendukung.

## Kesiapan produk

Kondisi kode pada `1e3ff9e` melengkapi [audit awal](kesiapan-komersial.md). Implementasi di repositori belum membuktikan kesiapan produksi.

| Tahap                          | Pekerjaan dan bukti selesai                                                                                                                                                                                                                                                                                                                           |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Validasi sekarang              | Gunakan demo fiktif. Uji nama dan pesan, cek merek dan domain. Untuk daftar minat, jelaskan tujuan penggunaan email dan cara berhenti. Jangan minta data keuangan nyata.                                                                                                                                                                              |
| Sebelum beta dengan data nyata | Registrasi masih dibatasi dua akun global di migrasi 0003, 0006, 0007. Rancang banyak rumah tangga, verifikasi email, pembatasan penyalahgunaan, dan migrasi pengguna lama. Uji dua pasangan berbeda serta pengguna solo. Pastikan ruang pribadi, ekspor, lampiran, notifikasi dan hasil AI hanya sampai ke pemilik hak akses.                        |
| Privasi dan operasi            | Halaman privasi, syarat, pengaturan, lisensi dan proses hapus akun sudah ada. Lengkapi identitas usaha, tinjau UU PDP dan kewajiban PSE, persetujuan AI, retensi data bersama, pemulihan cadangan dan penanganan insiden. Migrasi 0155 memberi tenggang 30 hari lalu menganonimkan anggota pada entri bersama. Jelaskan akibatnya sebelum konfirmasi. |
| Sebelum menerima pembayaran    | Terapkan hak paket dan kuota di server. Bandingkan Midtrans dan Xendit untuk QRIS, transfer dan metode berulang. Uji pembayaran sukses, ganda, tertunda, gagal, pembatalan, refund dan akhir masa aktif. Siapkan bukti pembayaran, pajak, bantuan, pemantauan biaya dan peringatan layanan.                                                           |
| Sebelum menawarkan integrasi   | OpenWA tetap untuk penggunaan internal sesuai keputusan sebelumnya. Evaluasi WhatsApp Business Platform resmi, persetujuan penerima dan biaya sebelum menjualnya. Gunakan harga saham manual sampai hak komersial data dipastikan.                                                                                                                    |

## Bagi pendapatan ([#139](https://github.com/novandafadly/dompetku-v2/issues/139))

Buka **Rencana → Anggaran → Bagi pendapatan**. Masukkan pendapatan bersih untuk periode gajian yang tampil, meskipun belum mencatat pemasukan. Pilih 50/30/20 atau Kustom, lalu tekan **Lihat pembagian**. Gunakan **Lewati** bila ingin langsung mengatur anggaran per kategori.

Contoh pendapatan Rp10 juta dengan data uji

| Pos       | [50/30/20 di Pribadi](../design/sakuvo/template-anggaran.png) | [Kustom di Bersama](../design/sakuvo/kustom.png) |
| --------- | ------------------------------------------------------------: | -----------------------------------------------: |
| Kebutuhan |                                                   Rp5.000.000 |                                Rp6.000.000 (60%) |
| Keinginan |                                                   Rp3.000.000 |                                Rp2.500.000 (25%) |
| Tabungan  |                                                   Rp2.000.000 |                                Rp1.500.000 (15%) |

Kedua pilihan tersedia di kedua ruang. Persentase harus bulat dengan total 100%. SQL membulatkan tiap pos ke bawah dalam rupiah dan memasukkan sisanya ke pos dengan persentase terbesar. Jika seri, urutannya kebutuhan, keinginan, lalu tabungan.

**Selesai** menutup pratinjau tanpa menyimpan. Pengguna juga bisa lanjut ke [Petakan kategori](../design/sakuvo/pemetaan.png), lalu [Periksa anggaran](../design/sakuvo/periksa-anggaran.png). Setiap perubahan tetap bisa dibatalkan sampai pengguna memilih **Terapkan anggaran**.

### Cara menentukan pos

| Kategori yang sudah ada                                                | Saran awal                         |
| ---------------------------------------------------------------------- | ---------------------------------- |
| Belanja Dapur, Kesehatan, Transportasi, Sewa Rumah                     | Kebutuhan                          |
| Makan di Luar, Hiburan, Kopi & Camilan                                 | Keinginan                          |
| Belanja, Langganan, Perjalanan Dinas dan nama lain yang belum dikenali | Pilih sendiri                      |
| Sayur & Buah                                                           | Ikut Belanja Dapur sebagai rincian |

Sakuvo memakai pos tersimpan di ruang dan periode aktif terlebih dahulu. Bila belum ada, Sakuvo menyarankan pilihan periode sebelumnya, lalu mencocokkan nama kategori dengan daftar bawaan. Pengguna bisa mengganti saran. Misalnya, langganan internet untuk kerja bisa masuk Kebutuhan dan langganan film bisa masuk Keinginan. Buat dua kategori induk jika perlu anggaran terpisah.

- Saran nominal hanya muncul bila ada pengeluaran di ketiga periode gajian penuh terakhir dan tidak ada jadwal tagihan di kategori tersebut pada periode aktif. **Pakai rata-rata** mengisi nominal yang masih bisa disunting. Sakuvo menampilkan rentang tanggal sumber. Sewa sekali bayar tidak diukur dengan laju harian.
- Kosongkan pos atau nominal untuk mempertahankan data lama. Anggaran lama yang sudah punya pos tetap masuk hitungan pos tersebut. Yang belum punya pos masuk **Di luar pembagian**, termasuk anggaran arsip. Anggaran induk harus mencakup seluruh rinciannya.
- Untuk pendapatan Rp10 juta dan target tabungan Rp2 juta, tersedia Rp8 juta untuk belanja. Bila pengguna mengalokasikan Rp6 juta dan masih ada Rp2,3 juta di luar pembagian, Sakuvo meminta koreksi sebesar Rp300 ribu meski kedua pos belanja masih sesuai batas.
- **Tagihan periode ini** ikut mengurangi **Belum dialokasikan**. Yang dihitung: tagihan aktif yang jatuh tempo di periode gajian berjalan. Tagihan yang sudah dibayar tetap dihitung karena uangnya bagian dari pendapatan periode ini. Yang dilewati atau diarsipkan tidak dihitung. Bila kategori induknya punya anggaran biasa, anggaran itu (nominal baru di pilihan, kalau tidak anggaran lama) menutup tagihan sebesar nominalnya dan hanya selisih yang kurang yang dihitung, jadi tidak ada yang dihitung dua kali dan tidak ada yang hilang. Misalnya tagihan Rp4 juta dengan anggaran Rp100 ribu menambah Rp3,9 juta, sedangkan anggaran Rp4 juta atau lebih tidak menambah apa pun. Periksa anggaran menampilkan baris **Tagihan periode ini** per kategori. Bila sisa jadi minus, Sakuvo meminta koreksi. Perubahan tagihan sejak pratinjau membuat versi berubah dan konfirmasi ditolak sampai pengguna memeriksa ulang.
- Saat mengetik di **Petakan kategori**, bilah di atas daftar menunjukkan perkiraan sisa Kebutuhan dan Keinginan. Bilah tetap terlihat saat daftar digulir, memakai kata **Lebih** dengan nominalnya bila melewati target, dan dibacakan pembaca layar dengan jeda sekitar satu detik. Angka pasti tetap dari server saat **Periksa anggaran**.
- **Wajib** tetap terpisah dari Kebutuhan. Jika anggaran wajib Kesehatan berubah dari Rp500 ribu menjadi Rp600 ribu dan sudah terpakai Rp100 ribu, cadangan di **Aman Dipakai** menjadi Rp500 ribu. Pengeluaran tetap Rp100 ribu. Tabungan hanya target pembagian. Saldo tujuan dan transaksi tetap sama.

**Terapkan anggaran** menyimpan nominal dan pos untuk kategori induk yang ditinjau dalam satu transaksi. Bila anggota lain sudah mengubah anggaran atau periode berganti, buka ulang Rencana untuk memeriksa data terbaru. Pendapatan dan persentase yang dimasukkan hanya dipakai selama simulasi.

Untuk uji pengguna, minta mereka mengubah satu saran pos, membatalkan percobaan pertama dan menjelaskan efek konfirmasi pada tabungan serta Aman Dipakai.

### Perkiraan anggaran sampai gajian

Di [Beranda](../design/sakuvo/insight-beranda.png) dan [Rencana](../design/sakuvo/insight-rencana.png), toples yang sudah terpakai 80% dan masih bersisa dapat menampilkan **Perkiraan lewat batas**. Angkanya menunjukkan berapa rupiah pengeluaran bisa melebihi anggaran pada akhir periode jika kebiasaan belanja berlanjut. Misalnya, jika anggaran tersisa Rp75.000 dan perkiraan belanja mulai besok Rp100.000, toples menampilkan Rp25.000. Jika sisa cukup atau datanya belum memadai, tidak ada keterangan tambahan. Toples yang sudah habis atau lewat tetap menunjukkan keadaan aktual.

- Perkiraan paling awal muncul pada hari kedelapan periode gajian. Sakuvo mencari belanja di sedikitnya tiga tanggal berbeda dalam kategori yang sama. Satu hari terbesar dikeluarkan dari perhitungan laju. Setelah itu, harus masih ada belanja dalam tujuh hari penuh terakhir. Jika satu hari mendominasi lebih dari separuh nilai belanja, pola itu dilewati.
- Satu pengeluaran terisolasi mengurangi sisa tanpa membentuk laju harian. Jika pembelian sekali bayar bercampur dengan belanja rutin di kategori yang sama tanpa penanda, perkiraan masih bisa meleset. Kategori biaya tetap seperti sewa, langganan, iuran, dan internet serta induk dengan jadwal tagihan aktif periode ini dilewati. Belanja yang terikat trip tidak membentuk laju harian, jadi liburan yang sudah selesai tidak diramal berlanjut. Untuk kategori campuran, Sakuvo memeriksa setiap rincian sendiri dan hanya menampilkan hasil di induknya.
- Server menghitung dengan rupiah bulat. Pengeluaran hari ini sudah masuk realisasi. Perkiraan hanya mencakup besok sampai akhir periode. Anggaran, transaksi dan **Aman dipakai** tidak berubah.
- Saat perkiraan lewat batas muncul, toples di Beranda dan Rencana juga menampilkan **Batas belanja per hari** (`floor(sisa positif / sisa hari)`, di mana sisa hari mencakup hari ini hingga akhir periode WIB) serta akses **Lihat simulasi** yang membuka panel bersama:
  - **Dibanding periode lalu** membandingkan pengeluaran aktual pada `N` hari penuh pertama (`min(hari penuh sampai kemarin, panjang periode lalu)`) untuk ID kategori induk dan ruang yang sama, termasuk rincian tanpa menggandakan dan tanpa transaksi batal. Pengeluaran hari ini tidak masuk pembanding hari penuh. Kategori baru atau ruang yang belum mencakup awal periode lalu menampilkan **Belum ada data pembanding**.
  - **Simulasi anggaran** mencoba nominal total baru untuk kategori induk tanpa menyimpan perubahan apa pun, mengikuti batas minimum alokasi rincian, memakai proyeksi belanja yang sama terhadap batas baru (walau persen simulasi turun di bawah 80%), memisahkan status habis atau sudah lewat dari perkiraan, dan **hanya anggaran Wajib yang memengaruhi Aman Dipakai** (cadangan minimal nol; anggaran biasa tetap tidak mengubah Aman Dipakai). Jika anggaran, pengeluaran, atau periode berubah sebelum simulasi dijalankan, panel memuat data terbaru dan meminta pengguna meninjau ulang. Selama beta seluruh tahap ini gratis tanpa penguncian paket.

**Analisis AI** berjalan saat diminta untuk merangkum angka ruang aktif dan hingga enam kategori pengeluaran teratas, lalu memberi saran untuk periode yang dipilih. Perkiraan di toples dan simulasi anggaran berjalan otomatis dari pola belanja dan sisa tiap anggaran dengan rumus tetap di SQL, tanpa mengirim data ke penyedia AI atau memakai kuota analisis.

## Eksperimen 90 hari

Urutan ini mengikuti kesiapan produk. Jika isolasi pelanggan belum lulus, lanjutkan riset dengan data demo. Untuk tahap pertama, ikuti [panduan daftar tunggu beta](../ops/sakuvo-beta.md). Hitung alamat unik terkonfirmasi yang masih aktif per sumber. Pendaftar tetap perlu diundang secara terpisah untuk mencoba aplikasi.

1. **Hari 1–15** — Uji dua halaman di sakuvo.id dan /berdua. Bandingkan pesan “Aman sampai gajian” dan “Gaji berbeda, tujuan tetap sama” dengan ajakan masuk daftar minat. Sasaran 100 pendaftar. Tanyakan cara terakhir mereka membagi tagihan dan menabung, lalu perlihatkan harga dan ukur pilihan paket.
2. **Hari 16–45** — Siapkan fondasi layanan dan beta tertutup. Rekrut gelombang 1 sebanyak 20 orang (5 pasangan dan 10 pengguna solo), lalu tambah 30 orang sesudah masalah gelombang 1 beres. Catat berapa orang membuat transaksi pertama, mengundang pasangan, menerima undangan, dan menyetor ke tujuan bersama. Hindari nominal dan isi catatan dalam analitik.
3. **Hari 46–60** — Tawarkan pembayaran nyata setelah pengujian. Bandingkan minat awal dengan pembelian. Wawancarai yang membatalkan. Uji apakah alasan berlangganan adalah kolaborasi, bantuan mencatat atau laporan.
4. **Hari 61–90** — Uji kalkulator patungan proporsional dan aman belanja, konten video singkat, rujukan teman dan kemitraan pranikah. Tautkan hasil kalkulator ke rencana di aplikasi atas pilihan pengguna. Sasaran 1.000 pengguna aktif utama dan 30–50 pembayar.

**Metrik uji** — Target 70% pendaftar menyelesaikan pengenalan, 60% mencatat dalam 24 jam, dan 35% serta 20% kembali pada hari ke-7 dan ke-30. Ukur konversi Duo dari uji coba yang telah selesai (target 20%). Pantau pembatalan bulanan di bawah 5% dan margin kotor minimal 75%. Laporkan per kelompok tanggal daftar dan kanal akuisisi. Tandai kelompok yang masa pengamatannya belum lengkap.

**Simulasi pendapatan** — Hitung satu akun utama per langganan, keluarkan anggota undangan dari penyebut konversi. Dari 10.000 akun utama aktif, 300 Plus dan 200 Duo menghasilkan 300 × Rp19.900 + 200 × Rp34.900 = **Rp12.950.000 per bulan** pada tarif bulanan. Dengan komposisi 60% Plus dan 40% Duo, sasaran Rp10 juta membutuhkan sekitar 387 langganan. Untuk laporan aktual, bagi harga tahunan dengan 12, perhitungkan pembatalan dan pisahkan biaya pembayaran, AI, penyimpanan, infrastruktur dan dukungan. Angka simulasi belum menunjukkan laba.

## Uji desain sebelum mengubah antarmuka

[Lihat contoh interaktif, hasil pemeriksaan, dan rujukan desain](../design/sakuvo/README.md).

Pertahankan [Panel Malam dan Meong](../../DESIGN.md). Satu kucing di Pribadi dan dua di Bersama bisa menjadi ciri khas kampanye Duo. Nama ruang, status dan nominal tetap terbaca tanpa mengandalkan warna atau ilustrasi. Uji tiga hal dengan data fiktif.

| Pertanyaan                                                 | Varian yang dibandingkan dengan tampilan saat ini                                                                                                                                                                                                 | Cara menilai                                                                                                                                                  |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Berapa yang aman dipakai dan sampai kapan?                 | Pada [beranda akun baru](../design/profil-screens/beranda-dark-390.png), ringkas rincian saat saldo dan nominal aman sama tanpa potongan. Pertahankan cara membuka perhitungan. Jika ada tagihan atau anggaran wajib, tampilkan potongan penting. | Tunjukkan layar selama lima detik. Minta peserta menyebut jumlah, batas tanggal dan ruang aktif. Ulangi dengan saldo berbeda dari nominal aman.               |
| Apa langkah selanjutnya?                                   | Bila tagihan dan anggaran masih kosong, tawarkan satu tindakan sesuai progres, misalnya menambahkan tagihan pertama agar perhitungan lebih lengkap. Setelah ada data, dahulukan kewajiban terdekat.                                               | Amati apakah peserta bisa memulai tanpa petunjuk, lalu ukur waktu dan salah ketuk sampai transaksi pertama tersimpan.                                         |
| Berapa yang sudah kami kumpulkan dan berapa sisa bagianku? | Di [Bersama](../screenshots/portfolio/08-bersama-beranda-390-dark.png), uji ringkasan satu tujuan setelah angka aman. Tampilkan progres bersama dan sisa kontribusi pengguna yang sedang masuk.                                                   | Minta kedua anggota menjawab terpisah dan menjelaskan data apa yang dapat dilihat pasangan. Pastikan mereka tidak mengira seluruh saldo pribadi ikut terbuka. |

Uji pada ponsel kelas menengah, tema terang dan gelap. Bandingkan waktu membuka Catat hingga siap diketik dan waktu dari Simpan hingga konfirmasi pada jaringan seluler. Catat juga kegagalan simpan. Batas JavaScript 162 kB per rute di [ADR 0002](../adr/0002-js-budget.md) menjaga ukuran unduhan. Kecepatan yang dirasakan perlu diukur di perangkat nyata.

## Bisa Beli? ([#137](https://github.com/novandafadly/dompetku-v2/issues/137))

Di Beranda, buka **Aman dipakai → Bisa Beli?**, isi harga barang, lalu pilih **Simulasikan**. Gunakan untuk belanja tambahan di luar tagihan dan anggaran wajib yang sudah disisihkan. Jika barang sudah termasuk cadangan, memasukkan harganya lagi akan menghitungnya dua kali. Baris pertama hasil menjawab langsung **Bisa** atau **Belum bisa** (belum bisa bila dana tidak cukup), lalu rinciannya. Peringatan dana pas habis, tunggakan, dan laju belanja tetap tampil di bawahnya.

**Contoh demo** dengan sisa 10 hari sampai akhir periode gajian

| Komponen               |       Nilai |
| ---------------------- | ----------: |
| Saldo operasional      | Rp4.500.000 |
| Tagihan                | Rp1.200.000 |
| Sisa anggaran wajib    |   Rp800.000 |
| Aman sebelum pembelian | Rp2.500.000 |
| Harga barang           | Rp1.500.000 |
| Aman setelah pembelian | Rp1.000.000 |
| Sisa per hari          |   Rp100.000 |

Hasil berlaku untuk ruang aktif dan periode yang dihitung server saat pengguna menekan tombol. Jika dana kurang, tampilkan kekurangannya. Jika dana tepat habis, beri peringatan. Periksa juga tagihan tertunggak. Simulasi tidak mencatat transaksi, mengubah anggaran, atau memindahkan dana tujuan. Menutup panel atau berpindah ruang menghapus simulasi.

Versi pertama tersedia di ruang yang memiliki dompet operasional aktif. Belum ada pembatasan paket. Saat uji pengguna, minta mereka menjelaskan sisa per hari dan apakah pembelian sudah tercatat.

## Urutan eksperimen fitur

- Jika pengguna berhenti mencatat, uji impor mutasi CSV lebih dahulu, lalu PDF dan OCR struk dengan pemeriksaan duplikat serta konfirmasi. Foto struk terenkripsi sudah ada. Jangan meminta kredensial bank.
- Jika pasangan aktif tetapi tidak kembali, uji evaluasi bulanan bersama, ringkasan kemajuan dan kesepakatan periode selanjutnya. Coba hadiah Duo setahun Rp349.000 melalui mitra pernikahan.
- Evaluasi pemahaman hasil Bisa Beli? terlebih dahulu. Jika dibutuhkan, uji penjelasan AI secara terpisah. Nominal tetap dihitung di SQL sesuai izin ruang.
- Setelah retensi terbukti, pertimbangkan dana darurat, THR, KPR, rencana pernikahan, Family hingga lima anggota dan program kesejahteraan finansial karyawan. Uji kelayakan dan privasi setiap segmen secara terpisah.

## Pembagian pekerjaan paralel yang disarankan

- **Claude Code** menangani fondasi SaaS, skema, migrasi, identitas, hak paket dan pembayaran. Mulai dari [isolasi rumah tangga #131](https://github.com/novandafadly/dompetku-v2/issues/131) dan dampak bagi akun lama.
- **Codex** mengerjakan Bisa Beli? di Beranda (#137) menggunakan fungsi SQL dan sesi yang sudah ada. Berikutnya, koordinasikan #139 dan halaman publik di [daftar kerja #130](https://github.com/novandafadly/dompetku-v2/issues/130).
- Catat pemilik tugas, dependensi dan kriteria lulus di issue atau PR. Gunakan cabang terpisah. Saat harga atau kuota berubah, perbarui matriks ini dan uji konsistensi halaman harga, server serta pesan batas paket.

### Skenario penerimaan pertama

1. Dua pasangan dan satu pengguna solo dapat mendaftar. Masing-masing hanya melihat ruang yang diizinkan. Pembayar Duo tidak dapat membaca transaksi pribadi pasangannya.
2. Undangan yang belum diterima tidak memulai masa coba. Penerimaan ulang undangan yang sama tidak membuat masa coba atau tagihan kedua.
3. Saat Free mencapai tiga dompet, penambahan dompet keempat menawarkan Plus. Pengguna masih dapat mencatat di dompet lama dan mengekspor CSV.
4. Saat Duo berakhir, kedua pengguna tetap memiliki akun pribadi. Keduanya masih bisa membaca dan mengekspor riwayat bersama sampai tanggal keluar atau berakhirnya Duo. Aktivitas sesudahnya tidak terlihat.
5. Dua pemberitahuan pembayaran identik hanya mengaktifkan satu periode langganan. Pembayaran tertunda tidak memberi akses berbayar sebelum dikonfirmasi.
