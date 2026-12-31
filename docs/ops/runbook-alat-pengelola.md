# Alat pengelola: pulihkan satu rumah tangga, perintah dukungan, pilih pendaftar

PR 6 dari #131. Tiga alat untuk pengelola layanan. Tidak ada yang dipicu aplikasi; dua pertama dijalankan manusia di VM DB.

## 1. Pilih pendaftar (aplikasi, `/pengelola/pendaftar`)

Hanya akun di `app.service_admins`; akun lain melihat 404 yang sama dengan halaman yang tidak ada (halaman, aksi, dan fungsi DB `api.admin_waitlist` / `api.create_waitlist_invite`).

- Daftar: alamat yang sudah mengonfirmasi email di daftar tunggu, paling lama dulu, dengan pilihan Sendiri/Berdua.
- Alamat yang sudah punya akun atau undangan terbuka tidak bisa dipilih (alasan tampil).
- Layar menghitung tempat yang dipakai pilihan (Berdua = 2) dibanding tempat tersisa, lalu satu langkah periksa sebelum email terkirim.
- Jumlah tempat tidak datang dari form: DB membacanya dari daftar tunggu (migrasi `0176`). Pengiriman memakai kunci `dompetku.user_cap` yang sama dengan pendaftaran dan undangan lain, jadi dua pengiriman bersamaan tidak melewati batas dan tidak membuat dua undangan terbuka untuk satu alamat.
- Tiap orang berdiri sendiri: gagal satu (tempat habis, email gagal, batas kirim) tidak membatalkan yang lain; hasilnya tampil per orang. Email gagal = undangan sudah ada dan tempatnya terpesan, tombol "Kirim ulang" memakai jalur resend yang ada.
- Batas kirim: jalur daftar tunggu pengelola 30 per jam per pengirim (hitungan sendiri; gelombang 1 butuh 15 undangan) dan paling banyak 20 orang sekali kirim (layar memberi tahu sebelum periksa); undangan pasangan/beta lain tetap 10 per jam; 3 per 24 jam per penerima untuk semuanya. Baris daftar tunggu tetap ada sampai orangnya punya akun. Audit `beta_invite_created` (`via = waitlist`) tanpa alamat email.

## 2. Pulihkan satu rumah tangga (`infra/db-vm/bin/pulihkan-ruang.sh`)

Untuk satu rumah tangga yang datanya rusak sementara rumah tangga lain sehat. Bukan tombol di aplikasi.

Langkah (sesi VM, sebagai root; jangan jalankan sebelum ada izin pemilik untuk latihan di server):

1. Pulihkan cadangan terbaru ke container sementara dengan pola `restore-test.sh` (`docker run ... --entrypoint dompetku-restore`, tanpa `RP` = sampai WAL terakhir), beri nama `dompetku-pulih`. Container tidak punya jaringan ke produksi dan archive-nya mati.
2. Dry-run (bawaan, tidak menulis apa pun):
   `sudo infra/db-vm/bin/pulihkan-ruang.sh --rumah <uuid rumah tangga>`
   Keluaran: per tabel jumlah baris cadangan vs produksi dan `sama`/`BEDA` (sidik jari isi).
3. Menulis hanya dengan tiga hal sekaligus: `--terapkan`, `--ketik <uuid yang sama diketik ulang>`, `--simpan <direktori>`.
   Salinan baris produksi yang akan diganti disimpan di `<direktori>/<uuid>-<waktu>/` lebih dulu.
4. Hapus container `dompetku-pulih`. Jalankan `dompetku-dq` dan catat di log operasi.

Aturan (apa pun yang meragukan = berhenti sebelum menulis, kode keluar 3):

- Tabel berkolom `space_id`/`user_id`/`household_id` yang belum diputuskan di `pulihkan-ruang.tabel` = berhenti. Tabel baru wajib diputuskan (dipulihkan atau dilewati dengan alasan); tes `pulihkan-ruang.int.test.ts` gagal bila ada yang terlewat.
- Skema cadangan dan produksi harus sama persis (kolom tiap tabel).
- Ditolak: ruang arsip (Bersama yang sudah ditutup), ada foto struk (di cadangan atau produksi), anggota cadangan tidak sama dengan produksi, anggota yang akunnya sudah dihapus dari produksi atau sedang meminta hapus (akun terhapus tidak boleh hidup lagi).
- Skema `auth` tidak dipulihkan. Tautan WhatsApp tidak dipulihkan (pengguna menautkan ulang). `audit.events` tidak pernah ditimpa.
- Penulisan satu transaksi: `session_replication_role = replica` hanya di transaksi itu, kunci tabel dengan `lock_timeout` 10 detik, hapus lalu salin dari cadangan, sidik jari isi tiap tabel harus sama dengan cadangan, `private.dq_run()` tidak boleh punya pelanggaran `error`. Ada yang gagal = ROLLBACK semuanya (kode keluar 4, produksi tidak berubah).
- Sesudah semua kunci terambil, isi produksi dibaca ulang dan harus sama dengan yang dibaca sebelum salinan disimpan; tulisan yang masuk di sela itu = ROLLBACK ("produksi berubah sejak dibaca"), ulangi dari dry-run.
- Tidak dipulihkan, produksi menang: undangan (`app.invitations`; yang dicabut/dipakai tidak boleh hidup lagi), `households.partner_seat_reserved`, antrean pengingat (`app.reminder_deliveries`), antrean harga (`app.price_refresh_requests`), preferensi dan persetujuan pengingat (`app.reminder_prefs`, `app.reminder_channel_prefs`).
- Tidak ada penulisan ke rumah tangga lain; tes membuktikan sidik jari rumah tangga lain sama sebelum dan sesudah.
- Yang tidak diuji tes: container pemulihan sungguhan (tes memakai salinan `pg_dump` sebagai cadangan terpulih) dan jaringan antar container. Latihan di server terpisah dan dengan izin Novanda.

## 3. Perintah dukungan baca-saja (`infra/db-vm/bin/dompetku-bantuan`)

Pasang seperti `dompetku-psql` (`sudo install -m 755 -o root -g root dompetku-bantuan /opt/dompetku/bin/dompetku-bantuan`). Semua perintah lewat `dompetku-psql --as owner` (tercatat di `audit.events`, memicu Healthchecks); tidak ada yang memakai superuser.

```
sudo dompetku-bantuan akun <email>   # terkonfirmasi, tanggal dibuat, rumah tangga, ruang dan peran, permintaan hapus, WhatsApp tertaut
sudo dompetku-bantuan rumah <uuid>   # bendera, ruang, anggota, jumlah baris per jenis, foto struk
sudo dompetku-bantuan dq             # pelanggaran pemeriksaan data
sudo dompetku-bantuan job            # pekerjaan terakhir dan yang gagal 7 hari
sudo dompetku-bantuan ukuran         # ukuran database dan foto struk per rumah tangga
```

Tidak pernah tampil: nominal, saldo, catatan, nama dompet, nama kategori buatan sendiri, isi foto, nama orang, nomor telepon. Tes `bantuan.int.test.ts` menanam nilai pengenal di semua kolom itu dan memastikan keluaran semua perintah tidak memuatnya.
