# Peta layar untuk studi desain DompetKu

Acuan kode **7485d1e**. Ada 33 pola rute dari [App Router](../../../apps/web/src/app), termasuk pengalihan awal dan galeri internal. Peta ini mencatat hasil baca kode dan rencana evaluasi. **Belum ada hasil uji pengguna untuk seluruh peta.** Tersedianya layar dalam mode demo tidak membuktikan alur dengan database bekerja.

## Cara membagi pekerjaan

- **Gelombang 0** — Stabilkan ketukan pertama Catat dan catat hasil uji pada acuan. Ukur terpisah saat pemuatan awal dan sesudah isi Beranda siap. Jangan menunda ketukan di tes pertama hanya agar lulus.
- **Gelombang 1** — Bandingkan tiga konsep pada Beranda dan Catat, lalu uji tugas harian lengkap dari dompet hingga koreksi transaksi. Minta keputusan pemilik sebelum mengganti tampilan aplikasi.
- **Gelombang 2** — Uji perjalanan pengguna baru, kepercayaan, pengaturan akun dan kerja berdua sebelum pilot dengan akun nyata. Jalankan dengan dua akun uji dan data fiktif di lingkungan terisolasi.
- **Gelombang 3** — Uji penutupan bulan, perencanaan dan perjalanan. Cocokkan nominal antara daftar, rincian, ringkasan dan ekspor.
- **Gelombang 4** — Evaluasi fitur opsional sesudah alur dasarnya stabil. Verifikasi syarat layanan eksternal sebelum memasarkannya.

Nomor gelombang mengatur urutan studi visual. Masalah izin ruang, data hilang, saldo berselisih atau dokumen legal yang belum lengkap tetap menghalangi penggunaan dengan data asli.

## Inventaris rute

`[ruang]` berarti `pribadi` atau `bersama` sesuai akses, `[id]` berarti pengenal objek. Kolom demo menunjukkan cabang `NEXT_PUBLIC_PROTOTYPE=1`. **Tiruan** menyimulasikan alur akun, **terbatas** memberi tampilan ringan, **tidak** berarti halaman memanggil `notFound()` dalam mode demo. Periksa isi utama, kondisi kosong, sedang dimuat dan gagal bila berlaku. Kolom terakhir memuat tugas uji yang diusulkan.

| Pola URL                      | Gelombang | Demo     | Tugas dan keadaan yang perlu diuji                                                                                                                      |
| ----------------------------- | --------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/`                           | 0         | Ya       | Buka tautan awal. Pastikan tujuan Beranda Pribadi mengikuti status sesi pada mode nyata.                                                                |
| `/dev/ui`                     | 0         | Ya       | Periksa galeri komponen internal. Pada build produksi tanpa mode prototipe, harapkan 404.                                                               |
| `/[ruang]/beranda`            | 1         | Ya       | Sebut nominal aman, akhir periode, penyebab peringatan dan ruang aktif. Bandingkan nilai negatif, tanpa dompet, tunggakan dan pasangan belum bergabung. |
| `/[ruang]/transaksi`          | 1         | Ya       | Bedakan daftar dan ringkasan. Cari nama panjang, ubah bulan, hapus filter tanpa hasil, muat lagi.                                                       |
| `/[ruang]/transaksi/[id]`     | 1         | Ya       | Periksa siapa yang mencatat, buka struk bila tersedia, ubah lalu kembali ke daftar terfilter. Uji konflik penyuntingan.                                 |
| `/[ruang]/dompet`             | 1         | Ya       | Buat dompet pertama. Bedakan saldo operasional, tabungan, aset, kekayaan bersih dan Kas Terpisah bila aktif.                                            |
| `/[ruang]/dompet/[id]`        | 1         | Ya       | Baca riwayat dan saldo awal. Uji dompet arsip dan navigasi kembali.                                                                                     |
| `/[ruang]/sampah`             | 1         | Ya       | Temukan catatan yang dibatalkan. Periksa pengembalian, penjelasan bila gagal dan dampak ke saldo.                                                       |
| `/[ruang]/kategori`           | 1         | Tidak    | Pilih ikon dan induk. Uji kategori kustom, nama duplikat dan arsip.                                                                                     |
| `/masuk`                      | 2         | Tiruan   | Bedakan masuk biasa, langkah faktor kedua, sesi berakhir dan pemulihan.                                                                                 |
| `/buat-akun`                  | 2         | Tiruan   | Bedakan pemilik awal dan penerima undangan. Periksa email terkunci dan undangan kedaluwarsa.                                                            |
| `/verifikasi-email`           | 2         | Tidak    | Coba konfirmasi berlaku, sudah digunakan dan kedaluwarsa. Cari langkah berikutnya.                                                                      |
| `/amankan`                    | 2         | Tiruan   | Selesaikan faktor kedua dan pahami penyimpanan kode pemulihan. Jangan sertakan kode dalam bukti.                                                        |
| `/lupa-sandi`                 | 2         | Tidak    | Minta pemulihan. Periksa kejelasan instruksi setelah permintaan.                                                                                        |
| `/lupa-sandi/atur`            | 2         | Tidak    | Atur sandi baru. Uji tautan tidak lengkap dan kembali ke masuk.                                                                                         |
| `/undang`                     | 2         | Tiruan   | Periksa status undangan, kirim ulang atau cabut dalam lingkungan uji. Coba saat kapasitas penuh.                                                        |
| `/terima-undangan`            | 2         | Tiruan   | Jelaskan data yang akan dibagi, terima atau tolak. Periksa tautan kedaluwarsa.                                                                          |
| `/[ruang]/mulai`              | 2         | Tidak    | Ikuti panduan dari dompet pertama ke pencatatan. Cocokkan label panduan dengan UI terkini.                                                              |
| `/[ruang]/pengaturan`         | 2         | Tidak    | Bedakan Sendiri dan Berdua, warna profil, Kas Terpisah, ganti sandi, ekspor, penutupan dan masa tenggang. Periksa pengecualian pemilik.                 |
| `/[ruang]/aktivitas`          | 2         | Ya       | Khusus Bersama. Periksa urutan waktu, pelaku, kontribusi dan keadaan sepi.                                                                              |
| `/[ruang]/patungan`           | 2         | Tidak    | Khusus Bersama. Kenali pihak pembayar, bagian masing-masing, arah utang dan penyelesaian.                                                               |
| `/privasi`                    | 2         | Ya       | Temukan kontak, retensi, data yang dibagikan dan akibat penutupan. Tandai setiap isian pemilik yang belum selesai.                                      |
| `/syarat`                     | 2         | Ya       | Periksa aturan undangan, batas layanan dan kebijakan biaya sebelum menyetujui.                                                                          |
| `/[ruang]/rencana`            | 3         | Terbatas | Ganti segmen `?bagian=anggaran`, `tagihan`, `tujuan` dan `utang`. Utang hanya di Pribadi. Periksa pengalihan segmen tidak valid ke Anggaran.            |
| `/[ruang]/rencana/kalender`   | 3         | Tidak    | Cocokkan tanggal dan proyeksi arus kas. Periksa akhir bulan dan hari tanpa aktivitas.                                                                   |
| `/[ruang]/rencana/review`     | 3         | Tidak    | Bandingkan aktual dengan rencana dan uji perpindahan periode.                                                                                           |
| `/[ruang]/rencana/utang/[id]` | 3         | Tidak    | Khusus Pribadi. Bedakan utang dan piutang, cicilan parsial dan status lunas.                                                                            |
| `/[ruang]/kontak`             | 3         | Tidak    | Khusus Pribadi. Temukan kontak yang tepat saat nama mirip dan cek penautan utang.                                                                       |
| `/[ruang]/laporan`            | 3         | Terbatas | Bandingkan periode, kategori dan hasil ekspor CSV/PDF. Uji periode kosong.                                                                              |
| `/[ruang]/trip`               | 3         | Tidak    | Buat perjalanan, pilih tanggal, bedakan perjalanan aktif dan selesai.                                                                                   |
| `/[ruang]/trip/[id]`          | 3         | Tidak    | Cocokkan pengeluaran dan sisa anggaran dengan transaksi perjalanan. Uji kembali ke daftar.                                                              |
| `/[ruang]/analisis`           | 4         | Tidak    | Pilih periode, pastikan pengguna memahami data yang dipakai, batas penggunaan dan opsi saat gagal.                                                      |
| `/[ruang]/whatsapp`           | 4         | Tidak    | Bedakan belum diatur, terhubung dan putus. Evaluasi teks persetujuan dengan data uji tanpa mengirim pesan nyata.                                        |

## Alur tanpa halaman sendiri

Tinjau komponen di [features](../../../apps/web/src/features) bersama cabang demo dan mode nyata di `apps/web/src/app/[ruang]/`. Jangan mengukur tugas dari gambar statis.

| Alur                 | Bukti yang harus dicari                                                                                                                                                                                                                                               |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Navigasi dan Menu    | Akses dari tab bawah dan panel samping, perpindahan ruang, fokus saat kembali, pilihan tema, penyimpanan preferensi, keluar. Uji pemuatan ulang, tombol Kembali dan perubahan lebar.                                                                                  |
| Catat                | Pemicu sentuh dan pintasan C, nominal lewat keyboard dan papan angka aplikasi, ketik cepat, jenis, kategori, dompet, tanggal WIB, ruang, keterangan, trip dan bagian patungan. Uji tanpa dompet, nominal panjang, saldo kurang, gagal simpan, coba lagi dan Urungkan. |
| Koreksi              | Buka detail, ubah, pindahkan atau batalkan. Pastikan ada konfirmasi, penanganan konflik dan pemulihan fokus. Uji talangan, penggantian biaya dan lampiran struk dengan data sintetis.                                                                                 |
| Dompet dan investasi | Cek tambah, edit, arsip, transfer antardompet, aset, rekening perdagangan dan saham. Pastikan arti saldo dan sumber harga tetap terlihat.                                                                                                                             |
| Rencana              | Tambah atau salin anggaran, atur tagihan berulang, catat pembayaran, kelola tujuan dan utang. Periksa kasus wajib, jatuh tempo lewat dan pergantian periode.                                                                                                          |
| Bantuan dan status   | Periksa notifikasi singkat, galat koneksi, layar pemuatan, sesi berakhir dan objek tidak tersedia. Pastikan langkah aman selanjutnya mudah ditemukan.                                                                                                                 |

## Tiga arah untuk tugas yang sama

Pakai data fiktif, peran, tugas, perangkat dan tanggal yang sama. Acak urutan antarpeserta. Bandingkan **A, B, C** terhadap **acuan aplikasi** dengan label terpisah. Pertahankan nama ruang, nilai uang, konfirmasi tindakan dan hak akses pada setiap versi.

| Konsep                     | Hipotesis desain                                                                                | Pertanyaan pembeda                                                                                               |
| -------------------------- | ----------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| A · Panel Malam Evolution  | Nominal dominan, rincian bertahap dan aksen terbatas memudahkan pemeriksaan singkat.            | Dalam lima detik, bisakah pengguna menyebut nominal dan periode, lalu membuka rumus sendiri?                     |
| B · Financial Intelligence | Visualisasi perbandingan dan penjelasan angka membantu pengguna menentukan tindakan berikutnya. | Bisakah pengguna membedakan sisa anggaran, uang aman dan waktu tanpa membaca grafik secara keliru?               |
| C · Meong Signature        | Ilustrasi kontekstual dan bahasa hangat membantu orientasi ruang serta pengenalan merek.        | Setelah berpindah ruang, bisakah pengguna menyebut siapa yang melihat catatan dan mengenali peringatan mendesak? |

**Pengukuran.** Ikuti [PRD §7](../PRD.md). Target median Catat ≤8 detik dari buka hingga tersimpan dan ≥70% catatan dalam ≤3 ketukan dari tombol Catat hingga Simpan. Abaikan ketikan, tombol angka dan pintasan C dalam hitungan ketukan. Pisahkan perpindahan ruang, kegagalan membuka dialog dan tugas yang gagal disimpan. Laporkan pembilang, penyebut dan jumlah salah ruang per versi. Usulan pilot menargetkan nol transaksi tersimpan di ruang keliru. Simulasikan penyimpanan hanya pada konsep yang mendukungnya. Untuk konsep statis, catat pemahaman dan niat tindakan saja.

**Kriteria teknis.** Periksa [DESIGN.md](../../../DESIGN.md) dan [Meong](../../design/meong-tema-kucing.md). Uji terang dan gelap pada 320, 390 dan 1280 px, navigasi keyboard, pembaca layar, pembesaran 200%, pengurangan gerak dan keyboard layar sentuh. Targetkan tanpa gulir horizontal halaman, kontrol sentuh ≥44 px, fokus terlihat dan nol temuan axe serius atau kritis. Untuk aplikasi, periksa batas JS rute dingin 162 kB gzip, LCP <2,5 detik, INP <200 ms dan CLS <0,1. Gunakan hasil perhitungan server pada mode nyata.

**Serah terima.** Di catatan tugas sertakan revisi, rute atau alur, peran, mode, perangkat, keadaan, aksi, hasil yang diharapkan dan aktual, bukti tersanitasi, status (lulus, gagal, terhalang, belum diuji), penanggung jawab dan langkah berikutnya. Laporkan uji ulang secara terpisah. Hanya lampirkan tampilan data fiktif.

## Pemeriksaan cakupan

Dari akar repo jalankan `node docs/koordinasi/cek.mjs` setelah menambah, memindahkan atau menghapus `page.tsx`. Pemeriksa mengabaikan grup rute dalam tanda kurung dan mendeteksi rute yang hilang, usang atau duplikat. Hasilnya tidak menilai perilaku atau izin halaman.
