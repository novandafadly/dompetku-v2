# Keputusan produk dan batas rilis

Dasar tinjauan `7485d1e`. Gunakan dokumen ini untuk menafsirkan [audit Desember](../kesiapan-komersial.md). Waktu pilot dan kriteria tambahan bersifat usulan. Catat perubahan arah di sini bersama pemberi persetujuan, bukti dan dampaknya.

## Keputusan yang sudah ada

| Sumber                                       | Keputusan                                                                                                                  | Dampak                                                                                                                                  |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Pemilik, 12 Desember 2026 di audit komersial | Personal dan pasangan/keluarga. Lisensi proprietari. OpenWA tetap untuk penggunaan saat ini, tinjau lagi sebelum penagihan | Uji awal dengan pasangan mencakup satu segmen saja. Jangan mengumumkan paket berbayar atau dukungan resmi WhatsApp                      |
| Pemilik, sesi kerja P0 dan desain            | Stabilkan Catat dan eksplorasi desain secara paralel. Seluruh pekerjaan perlu bisa dilanjutkan dari repo                   | Pertahankan tampilan aplikasi saat ini. Dokumentasikan alternatif, hasil pengujian dan hal yang menunggu keputusan secara terpisah      |
| PRD §7 dan ADR 0002                          | Median pencatatan ≤8 detik, ≥70% catatan dalam ≤3 ketukan, JS rute dingin ≤162 kB gzip                                     | Target 15 detik dari usulan awal gugur. Gunakan definisi pengukuran di PRD. Jangan menyamakan hasil otomatis dengan pengalaman pengguna |

## Apa yang sudah berubah sejak audit lama

- [Migrasi 0003](../../../packages/db/migrations/0003_auth_pendaftaran.sql) dan [0006](../../../packages/db/migrations/0006_provisioning_audit_job.sql) membatasi **dua profil secara global**. Indeks `households_singleton` di [0004](../../../packages/db/migrations/0004_ruang_undangan.sql) membatasi **satu rumah tangga**. [0007](../../../packages/db/migrations/0007_api_undangan.sql) juga memeriksa jumlah anggota. [Tes pendaftaran](../../../packages/db/tests/01_pendaftaran.sql) mengharapkan penolakan profil ketiga dan rumah tangga kedua. Satu pengguna autentikasi yang belum selesai mendaftar bukan profil tambahan.
- [LICENSE](../../../LICENSE), [privasi](../../../apps/web/src/app/%28legal%29/privasi/page.tsx) dan [syarat](../../../apps/web/src/app/%28legal%29/syarat/page.tsx) tersedia. Ada penanda `ISI PEMILIK` di halaman legal. [Tes draf](../../../apps/web/src/app/%28legal%29/legal.test.tsx) saat ini justru mengharapkan penanda tersebut. Ganti kriteria penerimaan bersama finalisasi teks dan tinjauan hukum.
- [0154](../../../packages/db/migrations/0154_pengaturan.sql) menambah pengaturan. [0155](../../../packages/db/migrations/0155_hapus_akun.sql) mengatur penutupan, masa tenggang 30 hari, anonimisasi dan pengecualian akun pemilik. Entri bersama dipertahankan. Uji juga pekerja terjadwal dan kedaluwarsa cadangan.
- Periksa kondisi infrastruktur, hasil CI, biaya AI, sumber harga saham dan aturan penyedia pada waktu rilis. Catatan audit lama tidak membuktikan kondisi produksi saat ini.

## Keputusan yang belum diambil

| ID     | Pilihan                                                        | Bukti untuk pemilik                                                                                                     | Rekomendasi sementara                                                               |
| ------ | -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| UX-01  | [A, B, C](../../design/studi-pilot/README.md) atau revisi      | Uji pemahaman angka, periode, tujuan simpan dan keterbacaan. Catat kasus gagal per konsep. Nilai ruang Bersama terpisah | Gunakan A sebagai titik pembanding. Belum ada pemenang                              |
| DB-01  | Instalasi terpisah per rumah tangga atau layanan bersama       | Bandingkan biaya per rumah tangga, waktu penyediaan, pemulihan per keluarga, perpindahan anggota dan kepemilikan data   | Tetap gunakan demo fiktif. Hindari migrasi sebelum ada keputusan                    |
| GTM-01 | Personal atau pasangan sebagai segmen pertama. Paket dan harga | Bukti masalah nyata, permintaan undangan, penggunaan ulang dan komitmen bayar per segmen                                | Uji dua pesan di [rencana pilot](rencana.md). Jangan menghubungi peserta tanpa izin |

### Alternatif DB-01

1. **Instalasi terpisah** mempertahankan batas aplikasi. Estimasikan biaya app, database, worker, email, penyimpanan, pembaruan dan pemulihan untuk 1, 10 dan 100 rumah tangga. Uji pengaturan pemilik dan pemutusan layanan satu instalasi tanpa mengganggu instalasi lain.
2. **Layanan bersama** memerlukan desain identitas, peran pemilik, aturan keanggotaan dan pemisahan antar-rumah tangga untuk data, struk, pekerjaan terjadwal, ekspor dan notifikasi. Siapkan ADR serta pengujian dengan dua pasangan independen, perubahan anggota dan penutupan akun. Evaluasi migrasi dan pemulihan beserta batas operasionalnya. Menghapus batas profil saja tidak memenuhi persyaratan.

## Kapan boleh maju

- **Studi visual** dengan data fiktif bisa dilakukan secara individual. Pastikan peserta memahami bahwa simulasi hanya menyimpan sesi lokal. Jangan mengundang sepuluh orang ke database pribadi.
- **Pilot dengan akun nyata** menunggu keputusan DB-01, bukti isolasi peran dan ruang, pengujian 2FA dan pemulihan akun, rekonsiliasi nol selisih, latihan pemulihan cadangan, alur penutupan, kontak bantuan dan tinjauan privasi. Hentikan jika ada paparan lintas ruang, selisih saldo atau pemulihan gagal.
- **Penjualan** menunggu bukti minat, biaya per pelanggan, pilihan paket, pajak, dukungan, ketentuan sumber harga saham dan kanal pesan. Uji pembayaran gagal, pembatalan dan refund. Selaraskan klaim pemasaran dengan kemampuan yang terverifikasi.
