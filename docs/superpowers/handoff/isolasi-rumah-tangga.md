# Uji isolasi banyak rumah tangga (PR 1 rancangan #131)

Hanya tes. Tanpa migrasi, tanpa perubahan kode aplikasi, tanpa perubahan produksi. Batas dua orang tetap ada di kode; tes melepasnya hanya di database uji.

## Berkas

| Berkas | Apa yang dibuktikan |
| --- | --- |
| `packages/db/tests/support/rumah-tangga.sql` | Fixture: pelepasan batas (indeks `households_singleton`, trigger `tg_user_admission`, fungsi `provision_user`) di dalam transaksi tes, seed data penuh per pemeran, peta id, pembuat argumen panggilan. |
| `packages/db/tests/64_isolasi_rumah_tangga.sql` | Tiga rumah tangga (N+F, P+Q, S), satu akun dalam masa tenggang hapus (W), dan sesi tanpa pengguna. Tabel/view: semua relasi `app.*` dari katalog dibaca web dan api oleh 7 aktor, 0 baris milik rumah tangga lain atau Pribadi pasangan, dengan kontrol positif data tidak kosong (kosong hanya yang tercatat bersalasan). Fungsi: semua `api.*`, panggilan sah milik sendiri lebih dulu berhasil, lalu tiap argumen id ditukar bergantian dengan id orang lain (20 pasangan penyerang-korban, termasuk Pribadi pasangan); ditolak atau kosong, tanpa penanda atau id korban di hasil, sidik jari data semua pemeran sama sebelum dan sesudah. Argumen id baru yang belum terdaftar membuat tes GAGAL. Tanpa sesi: semua fungsi ditolak atau kosong. |
| `packages/db/tests/65_batas_dua_orang.sql` | Berkas dan sesi terpisah: batas dua orang utuh lagi (indeks, definisi trigger dan fungsi, orang ketiga dan rumah tangga kedua ditolak). |
| `packages/db/tests/66_isolasi_job_rumah_tangga.sql` | Job: `wa_enqueue_reminders` dan `price_ingest` terisolasi per pengguna dan per ruang; `materialize_bills` dan `net_worth_snapshot` dibuktikan atomik dan pulih sendiri (belum terisolasi, lihat bawah). |
| `apps/web/src/server/ledger/__int__/isolasi-rumah-tangga.int.test.ts` | Lapisan server dengan tiga rumah tangga: ekspor CSV/PDF, daftar transaksi, detail, lampiran struk, aksi simpan/ubah/batal dengan id rumah tangga lain, konteks AI dengan penyedia palsu (parse dan analisis), dan lima nomor WhatsApp dari tiga rumah tangga mencatat serentak. |

## Cara menambah fungsi `api.*` baru

Tes 64 gagal bila fungsi baru punya argumen id yang belum ada di `argmap`, atau bila panggilan sah miliknya tidak bisa berhasil. Daftarkan argumen di `argmap` dan nilai khusus di `ovr` (keduanya di `support/rumah-tangga.sql`). Pengecualian hanya lewat `bukti_lain` di 64, dengan alasan dan berkas yang membuktikannya.

## Yang tidak terbukti

- Layar sungguhan di peramban dan perilaku telepon/OpenWA sungguhan; WhatsApp di sini lewat `handleInbound` dengan transport palsu.
- Rute HTTP `/api/wa/webhook`, proxy Next, dan Route Handler struk/ekspor dipanggil lewat fungsi server di bawahnya, bukan lewat HTTP.
- AI nyata: hanya penyedia palsu yang merekam permintaan.
- Job `price_request_claim`/`price_request_finish` dan `purge_*` per rumah tangga.
- Tes Node melepas batas lewat DDL non-transaksional (tidak bisa rollback); `afterAll` mengembalikan definisi asli dan memeriksa indeks, dan 65 membuktikan DB bersih.

## Temuan (tidak diperbaiki di PR ini)

- `jobs.materialize_bills` dan `jobs.net_worth_snapshot` tidak terisolasi per rumah tangga: satu galat pada satu ruang membatalkan seluruh job untuk semua rumah tangga. Sekarang itu tidak merusak data (atomik, job berikutnya pulih), tetapi satu rumah tangga bermasalah bisa menahan tagihan dan snapshot semua orang sampai diperbaiki. Perbaikan yang masuk akal: blok pengecualian per tagihan/ruang seperti `wa_enqueue_reminders`.
- Hapus akun: gagal bila orang punya saham (`stock_account_trade_only`), reimburse, atau subkategori bernama sama dengan induknya, dan memblokir akun lain yang jatuh tempo. Diperbaiki di PR 2.
