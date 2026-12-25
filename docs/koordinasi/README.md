# Mulai di sini untuk semua agen

Gunakan alur yang sama dari Codex, Claude, Gemini atau Antigravity. Percakapan dan memori akun lain tidak otomatis terbawa. **Sumber status adalah [papan kerja](status.md), satu-satunya untuk semua agen. Orkestratornya Claude di channel `dompetku-v2`; ambil ID dari papan, jangan membuat daftar tugas lain.** Papan di `main` adalah acuan; PR memperbarui barisnya sendiri. Sebelum suatu PR digabung, bagikan nama cabang dan SHA yang sudah didorong. Perubahan lokal belum tersedia bagi agen di mesin lain.

## Mulai atau lanjutkan sesi

1. Baca [aturan proyek](../../CLAUDE.md), [petunjuk repo](../../AGENTS.md) dan [status](status.md) satu kali. Ikuti instruksi yang berlaku dari pemilik. Periksa rujukan tugas sebelum mengedit. Laporan milestone dan audit lama adalah bukti untuk revisi yang disebutkan, bukan daftar pekerjaan terkini.
2. Pastikan checkout dan cabang benar. Dari akar repo jalankan perintah di bawah. Jika tersedia, perbarui referensi dengan `git fetch origin`. Periksa `git log --oneline HEAD..origin/main`. Jangan menimpa perubahan yang belum dicommit, mengubah cabang agen lain atau mengandalkan HEAD yang belum dibagikan. Gunakan checkout yang ada di Cloud.
3. Lanjutkan satu ID dari papan, atau tambahkan baris untuk permintaan baru. Tentukan penanggung jawab, peninjau, cakupan berkas dan kriteria penerimaan. Satu penulis per berkas pada satu waktu. Untuk kerja paralel, tetapkan area yang tidak tumpang tindih. Koordinator menyatukan hasil dan memperbarui papan. Gunakan penugasan PR/issue bila bekerja dari mesin berbeda. Papan di cabang terpisah tidak mengunci berkas.
4. Tinjau perubahan lama dan uji reproduksi sebelum mengubah kode. Buat cabang fitur dari main terbaru untuk pekerjaan baru, lanjutkan cabang lama untuk tugas yang sudah berjalan. Gunakan PR dan CI. Merge ke main memicu rilis dan migrasi. Persetujuan studi visual tidak menyetujui implementasi atau rilis.

```sh
git status --short --branch
git log -1 --oneline
node --version
pnpm --version
node docs/koordinasi/cek.mjs
```

Pemeriksaan yang sama dijalankan oleh job CI `check`. Bila rute berubah, perbarui tabel peta layar. Bila tautan putus, perbaiki penunjuk atau pulihkan dokumen yang dimaksud. Pemeriksaan ini mencocokkan berkas dan jalur, bukan kebenaran isi atau kesediaan agen lain membaca dokumen.

### Konteks menurut peran

| Tanggung jawab           | Baca                                                                                                                                                       | Hasil yang diserahkan                                                                      |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| PM dan Scrum Master      | [PRD §7](../product/PRD.md), [pilot](../product/pilot/rencana.md), [papan](status.md)                                                                      | Prioritas, keputusan, penanggung jawab, kriteria selesai dan hambatan                      |
| UI/UX dan frontend       | [DESIGN](../../DESIGN.md), [Meong](../design/meong-tema-kucing.md), [peta layar](../product/pilot/peta-layar.md), [studi](../design/studi-pilot/README.md) | Rute, keadaan, bukti sebelum dan sesudah, pengaruh pada aksesibilitas dan ukuran JS        |
| Backend dan database     | [BSD](../product/BSD.md), [migrasi](../../packages/db/migrations), [registry](../../packages/db/tests/REGISTRY.md)                                         | Kontrak, izin ruang, invarians saldo, hasil tes integrasi pada DB uji                      |
| QA, keamanan dan privasi | [TRD](../product/TRD.md), [operasional](../ops), [kesiapan](../product/kesiapan-komersial.md)                                                              | Bukti kontrol, hasil verifikasi dan risiko sisa. Gunakan data fiktif                       |
| Marketing dan pemilik    | [pilot](../product/pilot/rencana.md), [keputusan](../product/pilot/keputusan.md)                                                                           | Pesan yang diuji, respons dan keputusan harga. Draf belum berarti izin menghubungi peserta |

Peran bisa berpindah alat. Tidak ada akun atau langganan tertentu yang wajib. Satu orang atau agen melaksanakan, peninjau lain memeriksa. Jika peninjau belum tersedia, tandai **menunggu tinjauan**. Jangan membuat atribusi, hasil pengujian atau persetujuan fiktif.

## Menjalankan proyek

Node 24 sesuai `.nvmrc` dan pnpm 10.28.0 sesuai `package.json`. Pada mesin baru jalankan dua baris pertama. Untuk demo tanpa DB jalankan baris ketiga di terminal tersendiri. Di Cloud gunakan instruksi startup lingkungan bila tersedia. Gunakan data contoh pada `/pribadi/beranda?today=2026-11-25` dan periksa penanda Data demo sebelum mencatat. Hentikan server dev milik sendiri sebelum build jika direktori hasil dipakai bersama.

```sh
pnpm install --frozen-lockfile
pnpm --filter @dompetku/web exec next typegen
NEXT_PUBLIC_PROTOTYPE=1 pnpm --filter @dompetku/web dev
```

| Perubahan                               | Cara memeriksa                                                                                                                                                                                                                                 |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dokumentasi dan rute                    | `node docs/koordinasi/cek.mjs`, `git diff --check`, Prettier pada berkas yang berubah. Buka artefak dan periksa isinya                                                                                                                         |
| Sebelum push                            | `pnpm check`, `pnpm build`, `pnpm e2e`. Urutan dan lingkungan CI ada di [ci.yml](../../.github/workflows/ci.yml). Untuk Chromium sistem gunakan `PW_CHROMIUM_PATH=/usr/bin/chromium pnpm e2e` bila tersedia. Satu proses Playwright per server |
| Mode nyata, auth, worker, ledger dan DB | Tambahkan `test:int`, Playwright mode terkait dan pgTAP sesuai perubahan dan CI. Hanya pada DB uji terisolasi. Lulus demo tidak menggantikan pengujian ini                                                                                     |
| UI                                      | Tinjau di 320/390/1280, kedua tema, keyboard dan gerak terbatas, status kosong/memuat/gagal, tanpa data asli. Catat yang belum diuji                                                                                                           |

## Serah terima

Perbarui [status](status.md) bersama pekerjaan. Setiap tugas bergerak dari **siap** ke **dikerjakan**, **menunggu tinjauan**, lalu **selesai** setelah kriteria terpenuhi. Pakai **terhalang** bila perlu keputusan atau prasyarat. Tulis siapa yang dapat membukanya. Jangan merangkum kegagalan yang baru lulus setelah diulang sebagai lulus tanpa catatan. Hindari menyalin keseluruhan log dan data pengguna. Pastikan cuplikan aman, lalu periksa diff dan status akhir. Tambah tautan keputusan bila kontrak atau arah produk berubah.

Salin bagian berikut ke catatan tugas atau deskripsi PR. Setelah commit, gunakan SHA aktual dari Git saat mengirim serah terima. Jangan mencoba mencantumkan hash suatu commit di dalam commit itu sendiri.

```md
### ID — tujuan

- Cabang, basis dan PR
- Pelaksana, peninjau dan berkas yang diubah
- Kriteria penerimaan dan keputusan pemilik
- Bukti sebelum dan sesudah (perintah, mode, jumlah lulus/gagal/dilewati)
- Risiko, tes yang belum dijalankan dan hambatan
- Langkah berikutnya dan pemiliknya
```

### Pesan pembuka yang bisa dipakai di alat mana pun

> Baca docs/koordinasi/README.md dan docs/koordinasi/status.md di cabang dan SHA yang saya berikan. Cocokkan dengan git status. Lanjutkan ID yang ditugaskan sesuai cakupannya. Periksa bukti di repo, jangan mengandalkan ingatan sesi sebelumnya. Laporkan perbedaan, jalankan pemeriksaan yang relevan dan perbarui serah terima di cabang tugas. Jangan menerbitkan atau mengubah produksi.
