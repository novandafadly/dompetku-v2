# Serah-terima: Profil (nama panggilan)

Branch `claude/profil-nama-panggilan`, PR draf. **Agen tidak me-merge; pemilik yang merge.** Merge = deploy image web + migrasi `0165` di produksi (maju-saja; tidak ada langkah VM, env, atau secret baru).

## Isi

- Migrasi `0165_profil_nama.sql`: `api.update_profile_name(p_display_name)`. Satu fungsi, expand-only: image web lama tetap jalan terhadap skema ini. Data keuangan tidak diubah.
- `/[ruang]/profil` (Menu > Profil): nama panggilan, email baca-saja, warna Meong (dipindah dari Pengaturan).
- Nama pengundang di email undangan kini nama panggilan profil.
- Beranda laptop: jarak di bawah angka besar (ekor "p").
- Kebijakan Privasi menyebut nama panggilan bisa diganti di Menu > Profil dan terlihat pasangan.

## Tes

pgTAP `62_profil_nama` (25 asersi: kontrak, DK401, rapikan spasi, batas 40, karakter kontrol, non-ASCII/emoji, profil pasangan dan `payday_day` tidak tersentuh, roster Bersama, DK404) + `00_katalog`; `test:int` `profil-nama.int`; unit `features/profil/aturan`, `_real/profil`, menu, actions; e2e bersama `zz-profil` (dua akun: sapaan, layar pasangan, email baca-saja, Profil dari Menu, Warna di Profil bukan Pengaturan).

## Cek sesudah merge (opsional)

Ganti nama sendiri di Menu > Profil, buka Beranda (sapaan berubah), minta Farida membuka Bersama (nama baru).

## Belum diuji / diketahui

- Email undangan dengan nama baru hanya diperiksa lewat bacaan kode (`inviterName` di `server/auth/actions.ts`), tanpa tes otomatis.
- Nama dengan urutan karakter gabungan (mis. huruf + tanda diakritik terpisah) memakai karakter pertama saja sebagai huruf awal, sama dengan perilaku provisi; tidak ada normalisasi Unicode.
- Avatar aktivitas prototipe (`ActivityRow`) masih mewarnai huruf `F` (data demo). Jalur nyata memakai peran, bukan huruf.
- Foto portofolio (`docs/screenshots/portfolio`) tidak diambil ulang; jarak hero laptop berubah 6 px.
- Keluar dari Bersama, ganti email, dan ganti nama aplikasi bukan bagian PR ini.
