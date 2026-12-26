# Critique visual: Tujuan Bersama dengan porsi (PR 2, 2026-12-26)

Cakupan: kartu di Rencana > Tujuan (N dan F) dan lembar Atur porsi, 320/390/1280, gelap/terang. Sumber: `tests/e2e-bersama/screens-tujuan-porsi.spec.ts`. PNG tidak disimpan di repo (dibuat ulang dengan `SCREENS=1 SHOTS_DIR=<dir>`). Audit otomatis: 0 gulir mendatar, 0 kata terlarang, 0 angka berwarna status.

| ID   | Tingkat | Temuan                                                                                                        | Status    |
| ---- | ------- | ------------------------------------------------------------------------------------------------------------- | --------- |
| TP-1 | Info    | "Rp 0 dari Rp X" tampil bila belum ada setoran; sengaja, memakai angka SQL. Salinan tanpa kata "belum setor". | Dibiarkan |
| TP-2 | Rendah  | Lembar 320 px: pratinjau lebih tinggi dari layar; digulir di dalam lembar, tombol Simpan tetap terlihat.      | Dibiarkan |
| TP-3 | Rendah  | Blok per orang cukup padat di 320 px bila nama dan nominal panjang; nominal membungkus (tanpa potong).        | Dibiarkan |
| TP-4 | Info    | Detail dompet memakai kartu yang sama; belum ada tangkapan layar terpisah.                                    | Ditunda   |

## Putaran kedua (setelah perbaikan #114)

Tangkapan layar diulang (kartu N/F, lembar baru/ubah/sendiri/hentikan, Detail dompet) dengan keadaan tambahan: asal uang bersama, setoran bersih minus, porsi 0% dengan setoran, tanggal target. Di 320 px kartu bertambah tinggi tetapi tidak meluber (audit 0 px) dan nominal Rp 24.691.357.800 membungkus. Segmen "Sejak tujuan dibuat, 26 Des 2026" membungkus dua baris di lembar lebar (dibiarkan).
