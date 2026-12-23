# Runbook harga saham otomatis (adapter Yahoo)

Status: kode ada di repo (`yahooSource` di `apps/worker/src/price-source.ts`), **belum menyala**. Tanpa `PRICE_PROVIDER` di `worker.env`, job `price_refresh` dilewati dan harga tetap manual (jalur utama, K1). Mengisi variabel di VM adalah langkah pemilik (atau sesi server), bukan agen repo.

## Apa yang dilakukan adapter

- Sumber: endpoint chart Yahoo Finance tidak resmi (`https://query1.finance.yahoo.com/v8/finance/chart/BBCA.JK?range=5d&interval=1d`), tanpa kunci. Best-effort: Yahoo bisa mengubah bentuk, membatasi laju, atau memblokir tanpa pemberitahuan. Harga manual tetap berfungsi bila ini gagal.
- Satu GET per kode, paling banyak 5 sekaligus; 100 kode per kelompok, jadi kasus terburuk 100 × 10 s / 5 = 200 s, di bawah `expireInSeconds` 600 pg-boss.
- Hanya **harga penutupan** tanggal WIB hari itu. Jadwal tidak berubah: Senin-Jumat 16:30, ulangan 19:30 (hanya bila 16:30 belum menulis harga), dilewati hari libur bursa (`app.holidays`) dan sebelum 16:15.
- Kode tidak dikenal (404), tanpa candle hari itu, atau close kosong = kode tidak dikembalikan. Run dengan sebagian kode tanpa jawaban gagal dengan `provider_partial` dan harga yang sudah masuk tetap (lihat bagian "Alert `price_refresh` kode `provider_partial`" di `runbook-s7-worker.md`).
- Galat penyedia hanya berupa kode singkat (`provider_http_4xx` termasuk 429, `provider_http_5xx`, `provider_timeout`, `provider_network`, `provider_shape`, `provider_too_large`). Tanpa URL atau isi respons di log, `job_runs`, dan ping.
- Lonjakan > 35% terhadap harga ok terakhir ditahan (`held`) oleh SQL, sama seperti harga manual.

## Menyalakan (langkah VM, pemilik)

1. Pastikan deploy S14 sudah terpasang: egress worker (`runbook-s7-worker.md` "Pasang S14"), `dompetku-dq` DQ08/DQ18/DQ19 = 0.
2. Uji dari VM sebelum menyalakan (satu kode, tanpa menulis apa pun): dari kontainer worker atau host dengan jalur egress yang sama, `curl -s 'https://query1.finance.yahoo.com/v8/finance/chart/BBCA.JK?range=5d&interval=1d' -A 'Mozilla/5.0' | head -c 300` harus mengembalikan JSON dengan `"chart":{"result":[`. Bila 403/429 atau HTML, jangan menyalakan.
3. Tambah `PRICE_PROVIDER=yahoo` di `/opt/dompetku/env/worker.env` (diisi langsung di VM, tidak lewat chat), restart worker.
4. Pantau satu hari bursa: `select job, started_at, status, rows, error from jobs.job_runs where job = 'price_refresh' order by started_at desc limit 5;` harus `ok` dengan `rows` > 0 pada 16:30. Cek satu harga di Detail dompet saham (sumber bukan manual).

## Mematikan

Kosongkan `PRICE_PROVIDER` di `worker.env` dan restart worker. Harga yang sudah masuk tetap; harga manual tidak pernah ditimpa job (tanggal yang sama).

## Bila Yahoo memblokir atau berubah

Gejala: `price_refresh` `failed` dengan `provider_http_4xx`/`provider_shape` berhari-hari, ping `/fail` ke check `dompetku-jobs` (maksimal dua kali per hari kerja). Tindakan: matikan seperti di atas, isi harga manual, buka PR perbaikan adapter. Tidak ada dampak pada ledger, laporan, atau anggaran (harga saham hanya memengaruhi nilai pasar dan kekayaan bersih).

## Belum ada (butuh migrasi, menunggu persetujuan pemilik)

Pembaruan sepanjang hari (09:30, 14:00), label "harga per jam", dan tombol "Perbarui harga": tabel harga hanya menyimpan satu nilai per tanggal tanpa penanda harga berjalan, jadi menyimpan harga berjalan sebagai penutupan menyesatkan. Rincian di `docs/superpowers/handoff/s14.md` bagian "Task 8".
