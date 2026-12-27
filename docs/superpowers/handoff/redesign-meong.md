# Serah-terima: redesign Beranda, Anggaran, Tagihan (Meong)

Satu PR draf, hanya web: tanpa migrasi, tanpa env baru, tanpa langkah VM. Merge = deploy image web biasa. Pemilik yang merge. Keputusan dan ruling: `docs/m0a-keputusan.md` ("Redesign Beranda, Anggaran, Tagihan").

## Isi

- **Fondasi:** `waktuBootScript` (`html[data-waktu]` dari jam HP), `styles/meong.css` (palet `light-dark()`, token teks langit), komponen `components/meong/{cat,scene,toples,jejak,sapa}.tsx`.
- **Beranda:** kartu "Aman dipakai" = adegan (satu jendela = satu hari periode, pose tidur/bangun/kaget), sapaan "Pagi, Nama" (`getDisplayName`).
- **Anggaran:** toples ikan teri (`BudgetJarView`), rincian tetap sebagai daftar di bawah rak.
- **Tagihan:** jalur tagihan dengan jejak kaki dan saldo jadi (`features/rencana/jalur.ts`, `_real/jalur.tsx`); `/rencana/kalender` dialihkan.

## Langkah pemilik

Tidak ada. Sesudah deploy, lihat Beranda di HP pada pagi/siang/sore/malam (langit mengikuti jam HP) dan buka Rencana > Tagihan.

## Belum diuji

- Perangkat nyata (hanya Chromium headless dengan jam dipalsukan dan zona Asia/Makassar).
- Tema "system" saat OS berpindah gelap/terang tanpa muat ulang (palet `light-dark()` mengikuti `color-scheme`; diuji lewat atribut tema).
- Pembaca layar sungguhan untuk adegan Meong (label `role="img"` tertulis, diuji unit).
