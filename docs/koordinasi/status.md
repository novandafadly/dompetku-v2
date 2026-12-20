# Papan kerja DompetKu

**Cabang pengerjaan** `claude/p0-catat-studi-desain` dari `origin/main` pada `7485d1e`. Cocokkan versi aktual lewat `git log -1 --oneline` dan PR. Setelah merge gunakan main terbaru sebagai basis tugas baru. [Panduan sesi](README.md) berlaku untuk seluruh alat.

**Navigasi riwayat.** Perubahan Catat ada pada `37f57c4`, pengukuran JS di `0d238a9` dan sinkronisasi tanggal demo pada `9e0eeed`. Papan tiga konsep ada pada `60a5031`. Jika PR di-squash, gunakan tautan berkas di bawah untuk membaca kondisi terbaru.

**Ruang lingkup saat ini.** P0 Catat, studi tiga konsep dan persiapan pilot. Aplikasi tetap memakai desain yang ada. Belum ada keputusan mengganti UI seluruh aplikasi, membangun model banyak rumah tangga atau meluncurkan produk.

| ID     | Status                      | Pelaksana → peninjau           | Hasil dan tindakan berikut                                                                                                                                                   |
| ------ | --------------------------- | ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P0-01  | Menunggu tinjauan           | Frontend → QA                  | [Perbaikan ketukan Catat](catat.md). Verifikasi juga keyboard ponsel fisik dan alur autentikasi di lingkungan uji                                                            |
| UX-01  | Menunggu keputusan          | UI/UX → PM dan pemilik         | [Beranda dan Catat, A/B/C](../design/studi-pilot/README.md). Pilih arah atau catat revisi sesudah review visual                                                              |
| UX-02  | Siap                        | UI/UX dan QA → PM              | [Peta 33 rute](../product/pilot/peta-layar.md). Setelah UX-01, lanjutkan rancangan ruang Bersama, interaksi dan kondisi tepi. Jangan mengganti UI produksi sebelum disetujui |
| DB-01  | Menunggu keputusan          | Backend dan database → pemilik | [Dua alternatif](../product/pilot/keputusan.md). Siapkan estimasi biaya dan ADR setelah model bisnis dipilih. Belum ada migrasi                                              |
| GTM-01 | Siap untuk latihan internal | Marketing dan PM → pemilik     | [Rencana 10 hari dan lembar uji](../product/pilot/rencana.md). Siapkan materi dari contoh fiktif, tunggu izin pemilik untuk rekrutmen                                        |
| OPS-01 | Terhalang untuk data nyata  | Operasional, privasi → pemilik | [Kriteria sebelum pilot](../product/pilot/keputusan.md). Butuh keputusan DB-01, bukti uji pemulihan, dokumen legal final dan prosedur bantuan                                |

## Cara meninjau sekarang

1. Baca [audit awal berupa PDF](../product/pilot/audit-awal.pdf) untuk kondisi sebelum P0. Lihat koreksi di [catatan keputusan](../product/pilot/keputusan.md). Jangan mengambil daftar persyaratan rilis dari PDF historis saja.
2. Bandingkan [Beranda](../design/studi-pilot/beranda.png) dan [Catat](../design/studi-pilot/catat.png). Ketiganya memakai angka fiktif yang sama. Belum ada konsep yang disetujui.
3. Untuk latihan isi formulir, jalankan [simulasi pengeluaran](../product/pilot/simulasi/index.html) dari checkout lengkap. Simulasi terpisah dari aplikasi dan dari papan A/B/C. Menu **Lihat acuan** membuka gambar awal. Nominal simulasi tidak merepresentasikan transaksi nyata.
4. Jika berpindah alat, sertakan ID, cabang dan SHA terakhir. Baca hasil tes dan hal yang belum diperiksa di [catatan P0](catat.md). Perbarui baris terkait, simpan bukti dan catat keputusan di repo sebelum serah terima.

## Batas peran dan data

- Codex, Claude dan Gemini adalah alat yang bisa dipakai oleh pelaksana atau peninjau. Peran pada tabel adalah usulan pembagian kerja. Tidak ada koneksi otomatis ke akun lain.
- Gunakan data demo dan lingkungan uji terisolasi. Jangan menaruh rahasia, isi chat pelanggan atau bukti dengan data finansial nyata di sini. Belum ada komunikasi keluar, rekrutmen atau pengujian peserta dalam studi ini.
