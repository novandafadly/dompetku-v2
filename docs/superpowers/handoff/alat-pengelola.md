# Serah-terima: alat pengelola (PR 6 dari #131)

Cabang `claude/alat-pengelola` (dibuat dari #164 `claude/keluar-bersama` + #163 `claude/sakuvo-daftar-minat`; **PR draf, jangan merge sebelum keduanya**). Migrasi `0176`.

## Isi

1. **Pilih pendaftar** (`/pengelola/pendaftar`, migrasi `0176_pilih_pendaftar.sql`): `api.admin_waitlist()`, `api.create_waitlist_invite(email, token_hash)` (tempat dari daftar tunggu, kunci `dompetku.user_cap`, `source = 'waitlist'`, 7 hari, audit tanpa email), `private.waitlist_for_admin/waitlist_seats` (satu-satunya pembaca `beta.waitlist`, DEFINER milik owner). Web: `adminWaitlist`/`adminInviteWaitlist` di `server/auth/service.ts`, aksi `adminInviteWaitlistAction`, layar `pendaftar-real.tsx` (pilih, tempat dipakai vs tersisa, satu langkah periksa, hasil per orang, kirim ulang).
2. **Pulihkan satu rumah tangga** (`infra/db-vm/bin/pulihkan-ruang.sh` + `pulihkan-ruang.tabel`).
3. **Perintah dukungan baca-saja** (`infra/db-vm/bin/dompetku-bantuan`).
4. **CI `auth-ledger` dibagi tiga mesin** (`auth-ledger-grup (kosong|data-a|data-b)` + gerbang `auth-ledger`, pagar `apps/web/scripts/ledger-groups-check.mjs`, grup di `apps/web/playwright.ledger.groups.ts`).

Runbook: `docs/ops/runbook-alat-pengelola.md`.

## Bukti

- pgTAP `76_pilih_pendaftar.sql` (33): bukan pengelola ditolak di fungsi DB (DK404) dan pembaca private (42501), urutan dan status, tempat dari daftar tunggu, kapasitas, `invite_open`, `not_on_waitlist`, `email_registered`, token buruk, normalisasi email, undangan kedaluwarsa tidak menghalangi, kirim ulang menjaga `source`, audit tanpa email, baris daftar tunggu tetap. `00_katalog`/`64_isolasi_rumah_tangga` diperbarui.
- `pendaftar.int.test.ts`: bukan pengelola `null` tanpa email terkirim; urutan dan status; kegagalan satu orang tidak membatalkan yang lain; email gagal = undangan ada, kirim ulang menjaga source; satu undangan terbuka per alamat; batas 10/jam; tiga pengiriman bersamaan tidak melewati tempat dan tidak menggandakan undangan; menunggu kunci tempat yang sama dengan jalur lain; audit tanpa email. Uji negatif: tanpa kunci advisory tes bersamaan gagal (4 undangan untuk 3 tempat).
- `pendaftar-real.test.tsx`: tidak bisa memilih yang punya akun/undangan, hitung tempat (Berdua = 2), melebihi sisa mematikan tombol, form hanya membawa alamat, hasil per orang. e2e `tests/e2e-auth/beta.spec.ts` (alur dan 404 untuk akun biasa).
- `pulihkan-ruang.int.test.ts` (8): daftar tabel lengkap terhadap katalog, berhenti bila ada tabel belum diputuskan, dry-run tidak menulis, `--terapkan` butuh ketik ulang dan direktori simpan, rumah tangga rusak pulih persis dengan rumah tangga lain tidak berubah, dry-run sesudahnya "0 tabel berbeda", gagal di tengah (dq_run) = rollback, ditolak: akun terhapus, arsip, foto struk.
- `bantuan.int.test.ts` (3): nilai kenari di nama dompet, kategori, catatan, nominal, saldo awal, nama orang, nomor WhatsApp, foto struk tidak muncul di keluaran semua perintah (uji negatif: menambah kolom nama dompet ke keluaran membuat tes gagal).
- Pagar CI: `node apps/web/scripts/ledger-groups-check.mjs` (345 tes sebelum dan sesudah; spec di dua grup, salah ketik nama, atau berkas tak terdaftar = gagal).

## Belum terbukti

- Pemulihan dengan container cadangan sungguhan di VM (tes memakai salinan `pg_dump` sebagai "cadangan terpulih"); latihan di server butuh izin Novanda.
- Skrip `pulihkan-ruang.sh` mengganti baris dengan `lock table ... share row exclusive` di produksi hidup; belum diukur lamanya pada data besar.
- Pasang `dompetku-bantuan` ke `/opt/dompetku/bin` (langkah VM) belum dilakukan.
- Durasi CI sesudah pembagian: lihat bagian hasil di deskripsi PR.

## Perbaikan sesudah review

- Pulihkan: undangan, tempat pasangan terpesan, antrean pengingat/harga, preferensi dan persetujuan pengingat tidak dipulihkan (produksi menang); isi produksi diperiksa ulang sesudah kunci tabel, tulisan di sela salinan dan kunci menggagalkan pemulihan (rollback). Tiga tes baru di `pulihkan-ruang.int.test.ts`, masing-masing gagal tanpa perbaikan.
- Pilih pendaftar: jalur daftar tunggu 30 undangan per jam (hitungan sendiri), layar menolak lebih dari 20 orang sekali kirim dengan penjelasan.
