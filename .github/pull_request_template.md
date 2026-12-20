## Ringkasan

<!-- Apa yang berubah dan kenapa. -->

## Cara menguji

- [ ] `pnpm lint && pnpm typecheck && pnpm test && pnpm build`
- [ ] `pnpm e2e` (bila menyentuh UI)

## Daftar periksa

- [ ] Tidak ada secret atau data pribadi di diff
- [ ] Teks UI berbahasa Indonesia; nominal lewat `formatRupiah`
- [ ] Warna dan ukuran hanya dari token desain
- [ ] Layar baru menampilkan banner "Data demo" (M0a)

## Serah terima lintas agen

<!-- Ikuti docs/koordinasi/README.md. Tautkan baris tugas atau catatan yang relevan. -->

- ID, cakupan, pelaksana dan peninjau
- Bukti uji, termasuk hasil uji ulang dan yang belum diperiksa
- Keputusan tertunda dan penanggung jawab berikutnya
- [ ] Status konsisten dengan perubahan dan `node docs/koordinasi/cek.mjs` lulus
