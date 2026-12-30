# Daftar tunggu beta Sakuvo

Pengunjung dari halaman utama dan Berdua dapat meminta kabar beta tanpa punya akun. Pendaftaran akun tetap mengikuti aturan yang sudah ada. Formulir ini tidak memberi akses ke ruang keuangan dan tidak mengirim undangan masuk aplikasi.

## Pratinjau

[Formulir ponsel](../design/sakuvo/beta-form-mobile.png) · [Formulir desktop](../design/sakuvo/beta-form-desktop.png) · [Konfirmasi kode](../design/sakuvo/beta-kode.png) · [Ajakan di Berdua](../design/sakuvo/beta-ajakan-mobile.png)

Pratinjau diambil ulang (2026-12-30) dari gabungan #161, #162 dan PR ini; formulir menampilkan pilihan Sendiri/Berdua. Formulir `/beta` dapat diuji sendiri.

## Sebelum menerima data

1. Siapkan domain dengan HTTPS. Jika memakai VM saat ini, [nginx](../../infra/app-vm/nginx/dompetku.conf) baru mengenal host aplikasi lama. [Caddy](../../infra/db-vm/gw/Caddyfile) juga mengembalikan 421 pada host lain. Dalam perubahan infrastruktur terpisah, siapkan vhost, sertifikat dan izin host Sakuvo di kedua lapisan. Batasi host publik pada rute yang diperlukan, pertahankan pemblokiran webhook internal dan teruskan Host asli serta Origin ke aplikasi. Pastikan alamat pengendali, kontak privasi, kebijakan retensi dan syarat layanan sudah ditinjau pemilik. Lengkapi isian pemilik pada dokumen legal sebelum membuka daftar.
2. Pasang migrasi `0173` (PR #162, undangan beta) lebih dulu, lalu `0174_daftar_minat.sql`. Job worker `purge_beta_waitlist` (01:24 WIB) ikut terdaftar sendiri dari image worker baru. Dua tabel dalam skema `beta` memisahkan data pra-akun dari sesi, undangan rumah tangga, dan buku transaksi. Keduanya memakai RLS paksa. Role web hanya dapat memanggil dua fungsi dengan parameter. Tidak ada API publik untuk membaca alamat atau jumlah pendaftar.
3. Pastikan konfigurasi layanan web dan pengirim Resend yang sudah ada berfungsi. Gunakan pengirim terverifikasi. Jangan ubah origin autentikasi hanya untuk membuka daftar. Tanpa `SAKUVO_BETA_URL` pengumpulan nonaktif. Prototipe tidak dapat mengirim kode.
4. Atur `SAKUVO_BETA_URL=https://sakuvo.id` di lingkungan web saat siap. Alamat alternatif yang didukung adalah `https://www.sakuvo.id`. Gunakan satu origin tanpa garis miring di akhir. Muat ulang konfigurasi layanan. Buka `/beta`, lalu periksa pita **Ikut daftar tunggu** pada kedua halaman setelah #159 dan #161 tersedia. Pertahankan domain yang dimuat di tautan email selama beta.
5. Uji daftar, konfirmasi, dan berhenti memakai kotak masuk khusus uji milik pengelola. Jangan simpan isi formulir, alamat, isi email atau kode di log akses, analitik, maupun laporan galat. Aktifkan pembatasan laju di proxy bila tersedia.

## Alur dan batas

- Pengunjung memilih **Sendiri** atau **Berdua** (wajib, tanpa pilihan bawaan; disimpan sebagai 1 atau 2 tempat, divalidasi di rute dan di SQL) dan mencentang izin menerima kabar serta undangan. Email dinormalisasi dengan trim dan huruf kecil. Kode 20 karakter heksadesimal berlaku 30 menit. Masukkan lagi alamat yang sama saat menempel kode. Tautan di email hanya membuka formulir, sehingga pratinjau otomatis tidak mengonfirmasi apa pun.
- Resend menerima alamat dan isi email saat mengirim kode. Sebelum konfirmasi, database menyimpan HMAC alamat dan kode, tujuan, sumber, waktu dan status pemakaian. Versi persetujuan `v1` berarti “Saya setuju menerima kabar dan undangan beta Sakuvo melalui email. Saya bisa berhenti kapan saja.” Rotasi rahasia autentikasi membatalkan kode yang masih aktif.
- Satu kode per menit, maksimal tiga per alamat dan 60 secara global dalam satu jam bergeser. Kuota daftar dan berhenti terpisah. Pengiriman gagal tetap memakai kuota. Respons permintaan tidak menunjukkan status keanggotaan. Setiap proses membatasi permintaan valid hingga 60 per menit untuk tiap kombinasi langkah dan tujuan. Permintaan formulir dibatasi 2 KiB.
- Hanya konfirmasi sah yang membuat baris. Alamat yang sudah terdaftar dan mengonfirmasi lagi memakai pilihan terbaru; sumber dan waktu persetujuan pertama tidak berubah, dan waktu konfirmasi terakhir memulai ulang masa simpan 6 bulan. Semua kode untuk tujuan yang sama gugur setelah konfirmasi. Penanda hasil di browser hanya memuat jenis hasil dan kedaluwarsa setelah tiga menit.
- Atur `SAKUVO_BETA_PAUSED=1` untuk menjeda pendaftaran sambil mempertahankan konfirmasi yang sedang berjalan dan jalur berhenti. Jangan matikan konfigurasi pengirim atau URL selama orang masih perlu berhenti.
- Sertakan tautan `/beta?aksi=keluar` dalam setiap email beta berikutnya. Setelah berhenti dikonfirmasi, alamat langsung dihapus dari daftar aktif. Kode gabung lama juga gugur. Riwayat pembatasan sementara dibuang setelah satu jam, pada aktivitas berikutnya dan oleh job harian di bawah.

## Retensi

Job worker `purge_beta_waitlist` (harian 01:24 WIB, check `dompetku-jobs`) menghapus: alamat dengan konfirmasi terakhir 6 bulan lalu atau lebih; alamat yang sudah punya akun di `auth.user` (jadi sesudah akun dihapus dan emailnya dianonimkan tidak ada yang tertinggal di daftar ini); dan baris `beta.challenges` yang lebih tua dari satu jam. Pemakai yang meminta berhenti dihapus langsung lewat konfirmasi kode. Cadangan mengikuti retensi pada Kebijakan Privasi. Verifikasi sehari sesudah pasang: `select started_at, status, rows from jobs.job_runs where job = 'purge_beta_waitlist' order by started_at desc limit 3;` berstatus `ok`. Sebelum 6 bulan terlewati, tinjau apakah masih perlu menyimpan alamat yang belum diundang.

## Memilih pelamar

Halaman untuk memilih pelamar dan membuat undangan beta (tempat 1 atau 2 sesuai pilihan di daftar) belum ada di PR ini; sementara itu pengelola membaca `beta.waitlist` lewat psql sesuai `docs/ops/akses-db-manual.md`. Pemakaian ulang pilihan memerlukan migrasi 0173 (PR #162).

## Mengukur minat

Jalankan sebagai pengelola DB yang berwenang. Kueri ini hanya menampilkan hitungan aktif, tanpa membagikan alamat.

```sql
select source, count(*) as terkonfirmasi
from beta.waitlist
group by source
order by source;
```

Nilai `sakuvo` dan `berdua` mengikuti tautan yang dipilih pengunjung. Tautan langsung dan asal yang tidak dikenal masuk `langsung`. Sumber dapat diubah di URL dan tidak menunjukkan status hubungan seseorang. Bandingkan jumlah aktif dengan sasaran awal 100 pendaftar. Persentase konversi memerlukan jumlah pengunjung yang belum diukur di sini.

## Tes lokal

Gunakan database sekali pakai sesuai [panduan database](../../packages/db/README.md). Tes pgTAP `72_daftar_minat.sql` memeriksa hak akses, kedaluwarsa, batas laju dan pemakaian ulang. Tes integrasi web juga mencoba permintaan paralel. Setelah build, jalankan `pnpm e2e:auth daftar-minat.spec.ts` dari `apps/web` dengan env DB tes. Dalam mode localhost, origin harus sama dengan `BETTER_AUTH_URL` dan email hanya masuk ke berkas tes sementara. Kunci Resend harus kosong.
