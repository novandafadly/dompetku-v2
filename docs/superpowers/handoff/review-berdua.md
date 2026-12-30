# Serah-terima: Review berdua (migrasi `0170`, branch `claude/review-berdua`)

Rancangan: artifact "Review berdua" (disetujui pemilik 2026-12-30). Keputusan agen: `docs/m0a-keputusan.md`.

## Isi

- DB `0170_review_berdua.sql` (hanya menambah): `app.space_agreements`, `app.space_agreement_parts` (RLS FORCE), `api.review_money`, `api.shared_money_change`, `api.review_category_changes`, `api.space_agreement`, `api.review_prompt`, `api.propose_agreement`, `api.approve_agreement`, DQ25. Tes pgTAP `70_review_berdua.sql`.
- Web: `/bersama/rencana/review` menjadi Review berdua bila berdua; ajakan di Beranda Bersama (kartu) dan Pribadi (satu baris); kartu Kontribusi `Rp X dari Rp Y`; Laporan Bersama "Uang bersama naik/turun"; halaman Privasi.

## Sebelum merge

1. **WAJIB:** `private.purge_space_rows` di `0170` disusun dari versi `0168`. PR #156 (`0169`) juga mengganti fungsi itu. Sesudah #156 masuk `main`, gabungkan `main` ke branch ini lalu susun ulang fungsi itu (dan blok `down`) dari versi `0169`. Tanpa itu tabel impor CSV tidak ikut dibersihkan saat akun dihapus.
2. Buka PR draf sesudah langkah 1; jalankan ulang pgTAP (`67_hapus_akun_tuntas`).

## Sesudah merge

Merge = migrasi `0170` di produksi (expand-only, tanpa langkah VM). Sehari sesudahnya `dompetku-dq` DQ25 = 0.
