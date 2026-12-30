# Daftar dan undangan (migrasi `0173`, PR 4 dari rancangan #131)

Orang yang diundang bisa membuat akun dan rumah tangganya sendiri, lalu mengundang satu pasangan. **Bawaan setelah merge tetap `signup_mode = 'tutup'` dan `max_accounts = 2`: tidak ada yang bisa mendaftar sampai pemilik membuka pendaftaran dari layar `/pengelola`.** Bagi dua pengguna sekarang tidak ada yang berubah.
**Merge = deploy + migrasi `0173` di produksi** (maju-saja, tanpa langkah VM, tanpa env baru). Jangan rollback image web ke versi sebelum PR ini sesudah ada undangan beta.

## Alur

1. Pengelola (email di `app.service_admins`) membuka `/pengelola`, mengisi email dan pilihan Sendiri/Berdua, mengirim. Berdua memesan 2 tempat, Sendiri 1. Daftar undangan memperlihatkan status (Menunggu, Dipakai, Dicabut, Kedaluwarsa), kirim ulang, cabut; ringkasan tempat (terpakai, dipesan, tersisa), tombol buka/tutup pendaftaran, batas total akun.
2. Tamu membuka `/gabung?t=...` (hanya mengintip, tanpa mengubah data) → `Buat akun` (email dari undangan, tidak diketik) → `/amankan` (faktor + kode pemulihan) → langkah terakhir di layar yang sama: tanggal gajian (boleh kosong) dan Sendiri/Berdua (terisi dari undangan) → `Selesai` membuat rumah tangga.
3. Berdua: satu tempat sudah dipesan untuk pasangan; tamu mengundang pasangan lewat `/undang` seperti biasa dan tempat itu tidak dihitung dua kali. Bila memilih Berdua saat tempat habis, layar menjelaskan dan menawarkan Sendiri tanpa gagal di tengah.
4. Tanggal gajian per ruang: Pengaturan → Tanggal gajian (periode berjalan, kapan perubahan berlaku).

## Yang berubah di DB (`0173`)

| Hal | Isi |
| --- | --- |
| `app.signup_grants` | + `token_hash` (unik, 32 byte), `seats` (1/2), `source` (`admin`/`waitlist`); kebijakan baca/pakai hanya lewat GUC `app.grant_token_hash` |
| `app.households` | + `partner_seat_reserved` |
| Pemesanan tempat | `private.reserved_seats()`; pendaftaran, undangan beta, dan undangan pasangan dihitung di bawah kunci advisory `dompetku.user_cap` yang sama dengan batas akun |
| API pengelola | `create_beta_invite`, `revoke_beta_invite`, `resend_beta_invite`, `admin_signup_overview`, `admin_list_signup_invites`, `admin_set_signup_mode`, `admin_set_max_accounts`; bukan pengelola = `DK404 not_found` |
| API tamu | `beta_invite_peek` (anon; semua keadaan buruk = `DK404 invitation_not_found`), `redeem_beta_invite` (atomik; `signup_closed`, `invitation_email_mismatch`, `seats_unavailable`, `user_limit`) |
| `api.create_signup_grant` | dihapus (diganti `create_beta_invite`) |
| Tanggal gajian | `app.label_start`/`period_of_label`/`pay_period` diperbaiki; `api.set_payday_rule` mengembalikan `first_payday`; `api.payday_rule_info(space)`; aturan siapa yang boleh mengubah di satu tempat: `private.may_set_payday` |
| Hapus akun | `jobs.purge_closed_accounts` (definisi 0168 + satu pernyataan) mengganti email di `app.signup_grants` (dipakai, dicabut karena kirim ulang, atau terbuka; yang terbuka dicabut dulu) sebelum email di `auth.user` dianonimkan |
| Retensi | `jobs.purge_beta_invites` (worker `purge_beta_invites`, 01:26 WIB): undangan beta yang tidak dipakai dianonimkan 30 hari sesudah kedaluwarsa atau dicabut (yang lebih awal); baris izin lama 0172 tanpa token tidak disentuh; penanda `hapus-<id>@dompetku.invalid` |
| Audit | + `beta_invite_created`, `beta_invite_revoked`, `signup_mode_changed`, `signup_cap_changed` |

Perbaikan periode: di 0172, 31→1 dan 31→2 menghasilkan label terbalik. Kini awal label L = max(awal mentah, awal label L-1 + 1 hari) bila aturan berubah di L-1. Untuk aturan konstan hasilnya identik dengan 0116.

## Bukti

- **Ekuivalensi data contoh:** DB di 0172 dengan fixture golden S9 dan `banyak-rumah-tangga-snapshot.sql` (112 baris), snapshot A; `dbmate up` 0173; snapshot B di sesi baru. Normalisasi UUID: md5 identik (`0ed24fcbac413267636990fa4aaf475b`), diff kosong.
- **Periode:** 0 pelanggaran (kosong/terbalik/celah/tumpang) untuk semua 32×32 pasangan aturan (kosong dan 1..31) × 6 label perubahan; aturan konstan sama dengan rumus 0172 selama 36 bulan untuk aturan kosong dan 1..31.
- **`down` lalu `up`:** berjalan; 00_katalog dan 65 lulus sesudahnya.
- **pgTAP:** `70_undangan_beta` 81 asersi (hanya pengelola, tempat, respons seragam, cabut/kirim ulang, redeem, mode tutup tidak menghabiskan token, `seats_unavailable`, audit, sapuan periode). `64`, `65`, `99_konkurensi` (token dipakai dua kali bersamaan, dua pendaftaran bersamaan di satu tempat terakhir) diperluas; `66`/`67` dan `00_katalog` mencakup tabel, kolom, dan fungsi baru.
- **pgTAP `71_hapus_akun_undangan` (18 asersi):** sesudah hapus akun tidak ada email Ani di kolom teks/jsonb mana pun pada `app` dan `auth` (sapuan atas katalog), tempat dipesan tidak berubah, undangan rumah tangga lain utuh; retensi tepat di batas 30 hari, idempoten, hanya worker. Kontrol negatif: tanpa pembersihan baru, asersi 4, 5, dan 10 gagal.
- **Integrasi (`beta.int.test.ts`, 11 tes):** pengelola saja; ringkasan tempat; token salah/kedaluwarsa/dicabut/terpakai satu hasil; email terdaftar vs tidak; alur penuh tamu → rumah tangga → pasangan; mode tutup; kirim ulang; batas kirim 3/24 jam per penerima dan 10/jam per pengirim (beta, pasangan, kirim ulang). `isolasi-rumah-tangga.int.test.ts` kini membuat rumah tangga lewat undangan beta.
- **e2e (`beta.spec.ts`, viewport 390 px):** pengelola mendaftar dan mengirim undangan, tautan buruk satu tampilan, mode tutup tidak menghabiskan tautan, tamu membuat akun + tanggal gajian + Berdua, tautan sekali pakai habis, akun biasa melihat 404 di `/pengelola`, tamu mengundang pasangan dan pasangan bergabung, tanggal gajian di Pengaturan.
- Dua tes yang kurang: `isValidCalendarDate` (31 Feb ditolak; `&&`→`||` kini gagal) di `parser.test.ts`, dan hanya kategori pengeluaran yang dikirim ke AI struk di `parse-receipt.test.ts`.

## Tidak terbukti / catatan

- Pengiriman email nyata (Resend) tidak diuji; e2e dan int memakai `LogMailer`/berkas.
- Kebijakan Privasi diperbarui satu butir (undangan); isian `ISI PEMILIK` tetap menunggu pemilik.
- Satu tempat Berdua yang tidak pernah dipakai pasangan tidak punya jalur lepas (selain sunting database); keluar dari Bersama = PR 5.
- Di luar lingkup: keluar dari Bersama, daftar tunggu, domain, cabut HP hilang (CY-01), batas percobaan masuk (CY-04/05), pasangan yang sudah punya akun (PR 5).

## Pertanyaan terbuka untuk pemilik

1. Siapa yang boleh mengubah tanggal gajian ruang Bersama: anggota mana pun (bawaan sekarang) atau hanya pemilik rumah tangga? Mengubah = satu fungsi (`private.may_set_payday`).
2. Perlu jalur melepas tempat pasangan yang tidak terpakai (mis. pengelola mengubah rumah tangga Berdua menjadi Sendiri)?
3. Mau membuka pendaftaran sekarang (`signup_mode = undangan`) atau tunggu PR berikutnya?
