# Serah-terima: Review berdua (migrasi `0170`, branch `claude/review-berdua`)

Rancangan: artifact "Review berdua" (disetujui pemilik 2026-12-30). Keputusan agen: `docs/m0a-keputusan.md`.

## Isi

- DB `0170_review_berdua.sql` (hanya menambah): `app.space_agreements`, `app.space_agreement_parts` (RLS FORCE), `api.review_money`, `api.shared_money_change`, `api.review_category_changes`, `api.space_agreement`, `api.review_prompt`, `api.propose_agreement`, `api.approve_agreement`, DQ25. Tes pgTAP `70_review_berdua.sql`.
- Web: `/bersama/rencana/review` menjadi Review berdua bila berdua; ajakan di Beranda Bersama (kartu) dan Pribadi (satu baris); kartu Kontribusi `Rp X dari Rp Y`; Laporan Bersama "Uang bersama naik/turun"; halaman Privasi.

## Sebelum merge

`main` (termasuk `0169` dan `0171`) sudah digabung; `private.purge_space_rows` di `0170` = versi `0169` + dua tabel kesepakatan.

## Sesudah merge

Merge = migrasi `0170` di produksi (expand-only, tanpa langkah VM). Sehari sesudahnya `dompetku-dq` DQ25 = 0.
