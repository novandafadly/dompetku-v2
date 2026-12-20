# Papan kerja DompetKu

**Satu-satunya papan kerja untuk semua agen kode (Claude, Codex, Gemini).** Orkestratornya adalah Claude di channel `dompetku-v2` (ditetapkan pemilik, 2026-12-20). Orkestrator membaca dan memperbarui papan ini, membagi pekerjaan, dan melapor ke pemilik. Agen lain mengambil satu ID, bekerja di branch sendiri dari `main` terbaru, lalu memperbarui barisnya di PR yang sama. Jangan membuat papan, daftar tugas, atau catatan status kedua di tempat lain. [Panduan sesi](README.md) berlaku untuk seluruh alat.

Aturan tetap: PR kecil per ID, merge hanya bila CI hijau di head PR dan review (task, plus keamanan untuk uang/auth/DB) bersih. **Lapor dulu ke pemilik, jangan kerjakan sendiri,** untuk apa pun yang butuh migrasi produksi, perubahan VM, atau keputusan produk (kolom Jenis = `Lapor`). Jangan mengubah branch yang sedang dipakai sesi lain.

Status: `Siap`, `Dikerjakan`, `Menunggu tinjauan`, `Terhalang`, `Selesai`. Prioritas: P1 (perbaiki dulu: salah data, tak bisa dipakai, keamanan), P2 (UI atau perilaku salah tapi ada jalan lain), P3 (rapikan). Data diperbarui terakhir 2026-12-20 dari `main` `7485d1e`.

## Alur pilot dan studi

| ID     | Status                      | Hasil dan tindakan berikut                                                                                                                                       |
| ------ | --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P0-01  | Menunggu tinjauan           | PR #64: [perbaikan ketukan Catat](catat.md). Verifikasi juga keyboard ponsel fisik dan alur autentikasi di lingkungan uji                                        |
| UX-01  | Menunggu keputusan pemilik  | [Beranda dan Catat, A/B/C](../design/studi-pilot/README.md). Pilih arah atau catat revisi sesudah review visual                                                  |
| UX-02  | Siap setelah UX-01          | [Peta 33 rute](../product/pilot/peta-layar.md). Rancang ruang Bersama, interaksi dan kondisi tepi. Jangan mengganti UI produksi sebelum disetujui                |
| DB-01  | Menunggu keputusan pemilik  | [Dua alternatif](../product/pilot/keputusan.md): satu instalasi per rumah tangga, atau satu layanan banyak rumah tangga. DB dibatasi 2 profil dan 1 rumah tangga |
| GTM-01 | Siap untuk latihan internal | [Rencana 10 hari dan lembar uji](../product/pilot/rencana.md). Tunggu izin pemilik untuk rekrutmen                                                               |
| OPS-01 | Terhalang untuk data nyata  | [Kriteria sebelum pilot](../product/pilot/keputusan.md): butuh DB-01, bukti uji pemulihan, dokumen legal final dan prosedur bantuan                              |

## Bug dan temuan terbuka

Sumber: daftar "Ditunda" di [CLAUDE.md](../../CLAUDE.md), handoff [S6](../superpowers/handoff/s6.md) sampai [S20](../superpowers/handoff/s20.md), critique desain [S12/S13](../design/s12-s13-critique.md), [S14](../design/s14-critique.md), [S15](../design/s15-critique.md), [S20](../design/s20-critique.md), [sesi kucing](../design/meong-delivery-gate.md), dan hasil CI `main`. Satu baris per temuan; rincian di dokumen sumber.

### Bug dan perilaku salah

| ID     | Prio | Jenis | Status  | Temuan                                                                                                                                                                               | Sumber                                  |
| ------ | ---- | ----- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------- |
| BUG-01 | P1   | Lapor | Siap    | CI mingguan "Pindai image OpenWA" merah sejak 2026-11-30: 126 CVE HIGH (Chromium) di image `0.29.1`. Perbaikan = naik versi image di `compose.yml` dan terapkan di VM                | workflow `openwa-image.yml`             |
| BUG-02 | P1   | Lapor | Siap    | `infra/db-vm/postgres/Dockerfile` basis 17.11 vs paket pgdg 17.12: build ulang image VM akan gagal (`plpgsql.so`). Jangan bangun ulang sebelum basis dinaikkan                       | [S11](../superpowers/handoff/s11.md)    |
| BUG-03 | P1   | Kode  | Selesai | Sudah diperbaiki di S12 (`502597c`, `allowNegative` batal cicilan + dialog `Tetap batalkan`); butir S11 usang                                                                        | S11, CLAUDE.md butir 12                 |
| BUG-04 | P2   | Lapor | Siap    | `private.lock_debt` tidak memeriksa baris masih ada sesudah `FOR UPDATE`; purge di sela waktu memberi galat tak dikenal, bukan `not_found`. Perlu migrasi baru                       | S11 (keamanan I1)                       |
| BUG-05 | P2   | Kode  | Siap    | Salin anggaran persen negatif bisa menaikkan induk kecil (Rp500 -10% jadi Rp1.000); rincian < Rp1.000 dilewati                                                                       | [S10](../superpowers/handoff/s10.md)    |
| BUG-06 | P2   | Kode  | Siap    | Kuota ekspor 10/jam/user di memori satu proses (reset saat restart) dan terpakai juga oleh permintaan gagal; sama untuk limiter struk                                                | S10, PR #62                             |
| BUG-07 | P2   | Kode  | Siap    | Kontrol Talangan di sheet Ubah belum ada: `Tidak diganti` tidak bisa dibalik dari UI                                                                                                 | [S7](../superpowers/handoff/s7.md), S10 |
| BUG-08 | P2   | Kode  | Siap    | Chip saran Catat bergeser +24 px saat dipilih                                                                                                                                        | S7, S10                                 |
| BUG-09 | P2   | Kode  | Siap    | Tab `aria-current` di `/pribadi/kontak` salah (Beranda menyala; pemindah ruang jatuh ke Beranda ruang lain). Label `Memuat kontak...` tampil sebentar di Bersama sebelum 404         | S11                                     |
| BUG-10 | P2   | Kode  | Siap    | Ubah utang + kontak baru = dua langkah tidak atomik (aman diulang berkat clientId)                                                                                                   | S11                                     |
| BUG-11 | P2   | Kode  | Siap    | Daftar Transaksi menulis `Rp 0` di kepala hari yang hanya berisi transfer/trade/valuasi (S14-C4, Penting). Perlu cabang di mode nyata tanpa mengubah prototipe                       | S14-C4                                  |
| BUG-12 | P2   | Kode  | Siap    | Baris valuasi dan untung jual di Transaksi tanpa tanda +/-; ikon valuasi generik (S14-C5). Label entri pembuka saham tanpa kode (S14-C6)                                             | S14-C5, C6                              |
| BUG-13 | P2   | Kode  | Siap    | Batas 100 baris Sampah menyaring kaki valuasi jual sesudah batas; `price_refresh` parsial dianggap selesai; saldo historis aset bisa sesaat negatif; `adjustment` aset belum di DQ19 | [S14](../superpowers/handoff/s14.md)    |
| BUG-14 | P2   | Lapor | Siap    | `Kurang` total modal trading bisa tertutupi saham berjalan atau dompet non-trading; opsi (a) butuh migrasi (K7)                                                                      | S14                                     |
| BUG-15 | P2   | Kode  | Siap    | Tanggal jatuh tempo tagihan mingguan tidak menghormati hari libur; `api.month_summary.transfer` menghitung `x_patungan`; `debt_totals` satu `active_count`                           | S20, CLAUDE.md butir 12                 |
| BUG-16 | P2   | Kode  | Siap    | Tidak ada Urungkan batal pelunasan patungan; belum ada fitur keluar dari Bersama                                                                                                     | CLAUDE.md butir 12                      |
| BUG-17 | P3   | Kode  | Siap    | Loader `not_found` mid-request, `partnerName` bawaan, label Catatan/Keterangan, biaya kaki keluar Bersama tidak ditampilkan, kategori `Kontribusi Farida`                            | [S8](../superpowers/handoff/s8.md)      |
| BUG-18 | P3   | Kode  | Siap    | Kode mati `SafeToSpendCard`; kueri "exists tagihan aktif" dua kali di `server/ledger/beranda.ts`; `purls` Trivy dan batas `p_through` `materialize_bills`                            | [S9](../superpowers/handoff/s9.md)      |
| BUG-19 | P3   | Kode  | Siap    | Worker: `unhandledRejection` hanya log; urutan cek `create_reimbursement`; DQ07 tanpa alert (R20); password `worker.env` salah baru ketahuan sesudah web terpasang                   | S7, S10                                 |
| BUG-20 | P3   | Kode  | Siap    | Tes `99_konkurensi` bisa meninggalkan `app.settings env='test'` bila gagal; flake batas tengah malam WIB di `99_konkurensi.sql:469`; dbmate tanpa `--strict`                         | CLAUDE.md butir 7, PR #56               |

### Tes tidak stabil (flaky)

| ID     | Prio | Status | Temuan                                                                                           | Sumber   |
| ------ | ---- | ------ | ------------------------------------------------------------------------------------------------ | -------- |
| FLK-01 | P2   | Siap   | `e2e:ledger` `tagihan > Urungkan bayar` timeout di sandbox lokal (CI hijau). Akar belum terbukti | S10, S13 |
| FLK-02 | P3   | Siap   | `beranda-s6 S6-B1 dark 390` flaky di sandbox; `dompet-aset.test.tsx` flaky pada run dingin       | S13, S14 |
| FLK-03 | P3   | Siap   | `99_konkurensi.sql:469` gagal di dekat tengah malam WIB (lulus saat diulang)                     | PR #56   |

### Polesan UI (critique ditunda)

| ID    | Prio | Status    | Temuan                                                                                                                                                                                                                                           | Sumber                   |
| ----- | ---- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------ |
| UI-01 | P2   | Siap      | Meta sheet Catat terpotong di 320 px (dompet `BCA...`, tanggal `Hari ...`; chip dompet tujuan tanpa elipsis). Juga sheet Setor/Tarik modal, Isi/Cairkan aset (C7)                                                                                | S12S13-C7, S14-C8, S6-C2 |
| UI-02 | P2   | Keputusan | Sakelar `Dibayar dari dompet pribadi` hanya ikon, tanpa teks tampak (C1, Penting). Usulan: label pendek `Pribadi`/`Patungan`                                                                                                                     | S12S13-C1                |
| UI-03 | P2   | Siap      | Nama dompet panjang: empat baris di 320 px (daftar Dompet, Detail dompet, Detail saham), terpotong di sheet reimburse; kotak `masih berisi saldo` mengulang nama                                                                                 | S6, S12S13-C15, S14-C14  |
| UI-04 | P2   | Siap      | Riwayat dompet/Transaksi/Aktivitas di 320 px: judul terpotong sebelum jumlah (`Setor modal...`, `Beli GOTO 1.0...`), baris Aktivitas empat baris, keterangan riwayat terpotong                                                                   | S12S13-C16, S14-C10, S6  |
| UI-05 | P2   | Siap      | Catat Bersama tanpa dompet Pribadi: baris `Dibagi rata` tetap tampil dan tanpa tautan ke Dompet Pribadi (C14)                                                                                                                                    | S12S13-C14               |
| UI-06 | P3   | Siap      | Judul sheet Pembagian terpotong di 320 (C17); sheet Ubah tujuan: isian tanggal format locale tertutup footer (C13); Tujuan di 320 turun beberapa baris (C10)                                                                                     | S12S13-C13, C17, C10     |
| UI-07 | P3   | Siap      | Duplikasi tampil: `Terima` dua kali di Patungan (C6); kartu tujuan mengulang nama dan saldo (C11); `Beli saham` dua kali di dompet saham kosong (S14-C12)                                                                                        | S12S13-C6, C11, S14-C12  |
| UI-08 | P3   | Siap      | Salinan: judul kartu `Utang yang harus dibayar` menaungi Piutang (C8); contoh nama aset sebelum jenis dipilih (S14-C13); dialog Hapus/Batalkan cicilan kaku (S11-C6, C11)                                                                        | S12S13-C8, S14-C13, S11  |
| UI-09 | P3   | Siap      | Detail aset: meta riwayat mengulang nama halaman, kepala hari tanpa tanda (S14-C11); hanya satu penanda harga tampil (C7); urutan Total keluar di sheet Beli/Jual (C9); grid Dompet 1280 (C15)                                                   | S14                      |
| UI-10 | P3   | Siap      | Detail trip: judul pendek tiga baris di 320 (S15-C2); sheet tagihan: kolom Ulangi di bawah lipatan, petunjuk tiap N bulan (S20-C2, C3)                                                                                                           | S15, S20                 |
| UI-11 | P3   | Siap      | Critique S11-C8: caret hilang pada nama panjang, aksi detail melebar di laptop, preload sheet, komentar salah tempel; `restoreFocus` belum dites e2e; kontrol tanggal tagihan; item Laporan di sidebar laptop; screenshot Kontribusi dua anggota | S11, S10, S8             |
| UI-12 | P3   | Siap      | Kontras bilah progres tujuan tanpa screenshot formal; prop `walletSub` menambah byte kecil di Dompet prototipe; tanpa feed/kartu Beranda untuk tujuan dan kekayaan bersih                                                                        | S13, S14                 |

### Keputusan pemilik (bukan bug)

| ID     | Status   | Keputusan                                                                                                                                                         | Sumber                                           |
| ------ | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| KEP-01 | Menunggu | DB-01 dan UX-01 di atas; mode pendaftaran dan `user_limit` untuk beta                                                                                             | [keputusan pilot](../product/pilot/keputusan.md) |
| KEP-02 | Menunggu | Sumber harga saham (K1) dan Task 8 adapter Yahoo; K13 definisi bagian aset T11 (T11 dan S5 tetap `belum`); K7 `Kurang` total opsi (a)/(b)                         | S14                                              |
| KEP-03 | Menunggu | K2/K4/K9/K12 S15 (trip); K1-K8 S16; K4 S17; K1-K2 S18; K9 definisi bagian T11 S13                                                                                 | S13, S15 sampai S18                              |
| KEP-04 | Menunggu | Pemisah CSV Excel id-ID; masa pakai 7 hari gerbang M2; metrik WA; log `no_timestamp`; hasil Trivy OpenWA dan bump versi                                           | S10, [WA](../superpowers/handoff/wa.md)          |
| KEP-05 | Menunggu | Kebijakan Privasi dan Syarat: isi `[ISI PEMILIK: ...]` dan tinjauan konsultan; nama produk dan domain komersial; kuota Gemini per pengguna (jangan ditambah dulu) | PR #56, sesi 2026-12-16                          |
| KEP-06 | Menunggu | Bahasa trailer commit (Opus 5.5 vs Sonnet 5.5) di [CLAUDE.md](../../CLAUDE.md); apakah papan ini menggantikan butir "Status" panjang di CLAUDE.md                 | PR ini                                           |

### Operasional (langkah pemilik, terhalang akses VM)

| ID     | Status   | Langkah                                                                                                                                                         |
| ------ | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| OPS-02 | Menunggu | Pastikan deploy terakhir sehat di VM: migrasi `0153`-`0156` terpasang, `/api/health` 200 (kini mengecek DB), `dompetku-dq` = 0, deployer `deployed`             |
| OPS-03 | Menunggu | Cek `dompetku-dq` DQ08/DQ18/DQ19/DQ20, `job_runs` (`net_worth_snapshot`, `purge_closed_accounts`), uji pulih mingguan `BR5`, UptimeRobot memantau `/api/health` |
| OPS-04 | Menunggu | Hapus branch `claude/openwa-trivy-exception` di GitHub (agen tidak bisa menghapusnya)                                                                           |

## Cara meninjau sekarang

1. Baca [audit awal berupa PDF](../product/pilot/audit-awal.pdf) untuk kondisi sebelum P0. Lihat koreksi di [catatan keputusan](../product/pilot/keputusan.md). Jangan mengambil daftar persyaratan rilis dari PDF historis saja.
2. Bandingkan [Beranda](../design/studi-pilot/beranda.png) dan [Catat](../design/studi-pilot/catat.png). Ketiganya memakai angka fiktif yang sama. Belum ada konsep yang disetujui.
3. Untuk latihan isi formulir, jalankan [simulasi pengeluaran](../product/pilot/simulasi/index.html) dari checkout lengkap. Simulasi terpisah dari aplikasi dan dari papan A/B/C. Menu **Lihat acuan** membuka gambar awal. Nominal simulasi tidak merepresentasikan transaksi nyata.
4. Jika berpindah alat, sertakan ID, cabang dan SHA terakhir. Baca hasil tes dan hal yang belum diperiksa di [catatan P0](catat.md). Perbarui baris terkait, simpan bukti dan catat keputusan di repo sebelum serah terima.

## Batas peran dan data

- Codex, Claude dan Gemini adalah alat yang bisa dipakai oleh pelaksana atau peninjau. Tidak ada koneksi otomatis ke akun lain; koordinasi lewat papan ini dan orkestrator.
- Gunakan data demo dan lingkungan uji terisolasi. Jangan menaruh rahasia, isi chat pelanggan atau bukti dengan data finansial nyata di sini. Belum ada komunikasi keluar, rekrutmen atau pengujian peserta dalam studi ini.
