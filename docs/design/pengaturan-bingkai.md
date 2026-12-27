# Desain: halaman Pengaturan (`/[ruang]/pengaturan`)

Status: usulan. Belum ada migrasi dan belum ada perubahan perilaku. Menggantikan butir "Pengaturan: Segera" di menu.

## Isi halaman

1. **Mode ruang (Sendiri / Berdua).** Pengaturan per pengguna `space_mode`. Sendiri menyembunyikan ruang Bersama dari navigasi sampai pengguna mengundang pasangan; Berdua menampilkannya. DB sudah mendukung Bersama solo (S7), jadi ini hanya preferensi tampilan.
2. **Kas Terpisah (hidup/mati).** Pengaturan per pengguna `kas_terpisah_aktif`. Akun yang sudah punya dompet kas otomatis aktif lewat migrasi. Saat mati: pilihan pocket kas, baris kas di Laporan/Beranda, dan `@nama kas` di WhatsApp disembunyikan atau ditolak. Data tidak dihapus. Mematikan ditolak selama ada kas bersaldo atau berentri hidup.
3. **Ganti kata sandi.** Pengguna yang sedang masuk memasukkan kata sandi lama dan baru (min. 12 karakter, sama dengan pendaftaran). Sesi lain dicabut. Memakai Better Auth `changePassword`; tidak butuh migrasi.
4. **Ekspor data.** Tautan ke Laporan (CSV dan PDF yang sudah ada).
5. **Hapus akun (UU PDP).** Lihat di bawah; ini yang butuh keputusan pemilik.

## Migrasi usulan (`0154_pengaturan.sql`)

- Tabel `app.user_settings (user_id pk -> auth.user, space_mode, kas_terpisah_aktif, updated_at)`, RLS ENABLE + FORCE, baca/tulis hanya milik sendiri.
- `api.get_user_settings()` (INVOKER) dan `api.update_user_settings(...)` (DEFINER, idempoten). `update_user_settings` menolak mematikan kas bila ada kas bersaldo atau berentri hidup (`kas_in_use`).
- Backfill: `kas_terpisah_aktif = true` bagi pengguna yang punya dompet pocket `kantor`; selain itu false. `space_mode` bawaan selalu `berdua` (perilaku lama tetap; `sendiri` hanya bila dipilih).
- Maju-saja, seperti migrasi lain. Image web lama tidak membaca tabel ini, jadi tetap kompatibel.

## Warna profil (bulu kucing, migrasi `0156`)

Kolom `app.user_settings.fur` (`jahe`/`abu`/`krem`/`cokelat`, bawaan `jahe`) dan argumen ketiga `p_fur` pada `api.update_user_settings`; nilai asing = `DK400 invalid_argument`. Pemilih berlabel "Warna Meong" kini ada di halaman Profil (Menu > Profil, `docs/design/profil-bingkai.md`); sebelumnya "Warna profil" di kartu "Cara kamu memakai DompetKu" Pengaturan. Detail visual: `docs/design/meong-tema-kucing.md`.

## Hapus akun: perilaku (disetujui pemilik 2026-12-12, migrasi `0155`)

Semua FK ke `auth."user"` memakai `on delete restrict` dan ledger bersifat append-only dengan audit, jadi penghapusan keras (hard delete) tidak mungkin dan tidak aman bagi pasangan yang berbagi ruang Bersama.

Usulan: **anonimisasi + penutupan akun**, bukan hard delete.

- Pengguna mengetik kata sandi dan frasa konfirmasi. Akun ditandai `deleted_at`; semua sesi dan passkey dicabut; tautan WhatsApp diputus; email dan nama diganti nilai anonim; tidak bisa masuk lagi.
- Ruang Pribadi pengguna: seluruh isi dihapus lewat purge terjadwal sesudah masa tenggang 30 hari (bisa dibatalkan dengan masuk lagi dalam masa itu). Backup mengikuti rotasi normal.
- Ruang Bersama: data bersama tetap milik pasangan. Entri pengguna di Bersama tetap ada dengan nama tampilan "Pengguna terhapus" supaya saldo dan riwayat pasangan tidak rusak.
- Pemilik (`owner_email`) tidak bisa menghapus akun dari UI.

Jawaban pemilik: (a) tenggang 30 hari: ya; (b) entri Bersama dipertahankan dengan nama "Pengguna terhapus": ya; (c) cukup anonimisasi, cadangan tidak dibersihkan (kedaluwarsa sesuai retensi, dinyatakan di kebijakan privasi).

Catatan implementasi: email dan nama baru dianonimkan di akhir tenggang (bukan saat permintaan), karena akun harus tetap bisa masuk untuk membatalkan. Selama tenggang, sesi dan WhatsApp sudah dicabut dan layout menampilkan banner dengan tautan batal. Slot batas pengguna (`user_limit`) tidak dibebaskan oleh akun anonim.

## Urutan kerja

1. PR ini (tanpa migrasi): halaman Pengaturan, ganti kata sandi, tautan ekspor, tes, menu aktif.
2. PR berikut: migrasi `0154` + mode ruang + toggle Kas Terpisah (menunggu desain ini disetujui sebelum menyentuh DB produksi).
3. PR berikut: hapus akun, sesudah jawaban (a)-(c).
