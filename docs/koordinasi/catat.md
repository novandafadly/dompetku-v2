# P0-01 · Ketukan pertama Catat

**Cakupan.** Tombol utama Catat di tab HP dan sidebar desktop pada shell ruang. Tombol kontekstual, misalnya pada daftar kosong, tidak berubah. Tidak ada migrasi atau perubahan perhitungan uang. Catatan ini melengkapi [audit awal](../product/pilot/audit-awal.pdf).

## Bukti dan perubahan

- Pada `adc169c`, 250 dari 253 tes terpilih lulus. Tes tanggal tidak menemukan dialog. Saat pengetesan dengan jam klien tetap 30 Okt 2026 pukul 17.30 UTC, 3 dari 6 ketukan segera membuka dialog. Setelah judul menampilkan periode sesuai jam klien, 6 dari 6 berhasil. Setiap dialog yang terbuka menampilkan 31 Okt WIB.
- Reproduksi terkontrol menahan JavaScript saat HTML tombol sudah terlihat. Sebelum perbaikan, dua kasus [catat-awal.spec.ts](../../apps/web/tests/e2e/catat-awal.spec.ts) gagal karena jumlah dialog nol, baik pada Pribadi 390 px maupun Bersama 1280 px. Ini menunjukkan ketukan sebelum hidrasi dapat hilang. Penyebab semua variasi kegagalan di perangkat lain belum diketahui.
- [Skrip awal](../../apps/web/src/features/shell/catat-boot.ts) dipasang lewat [layout](../../apps/web/src/app/layout.tsx) dengan nonce yang sama. Ia hanya menangkap klik pemicu utama pada rute ruang, menyimpan satu penanda di memori, lalu [CatatProvider](../../apps/web/src/features/shell/catat.tsx) mengambilnya sekali dan melepas pendengar. Perubahan jalur membatalkan permintaan lama. Angka tidak dikumpulkan. Permintaan awal hanya membuka dialog dan tidak menyimpan transaksi.
- Dalam dua tes aksesibilitas desktop, menunggu animasi formulir sementara dapat berakhir dengan AbortError saat formulir lengkap menggantikannya. [Pengujian axe](../../apps/web/tests/e2e/a11y.spec.ts) sekarang menunggu grup Kategori tampil sebelum memeriksa akhir animasi dan menjalankan audit yang sama.
- Tinjauan kode terpisah menyoroti klik setelah Escape. Tes regresi memeriksa ruang, hari, fokus Nominal, Escape, pengembalian fokus dan pembukaan kedua lewat klik normal. Uji waktu WIB tetap memeriksa ketukan segera.

- Pada percobaan WIB, jejak Chromium juga merekam React #418 di antara awal dan akhir klik. HTML server menampilkan bulan berbeda dari jam demo. Di [NavProvider](../../apps/web/src/features/shell/nav-provider.tsx), snapshot hidrasi kini mengikuti tanggal server sebelum memakai tanggal awal WIB klien. [DemoProvider](../../apps/web/src/features/shell/demo-provider.tsx) menyesuaikan data contoh sekali tanpa mengganti shell. Tanggal eksplisit tetap berlaku di demo. Mode nyata tetap memakai tanggal server. [Tes WIB](../../apps/web/tests/e2e/catat.spec.ts) ikut memastikan tidak ada galat halaman.
- Pengukuran JS kadang mengambil sampel saat jaringan sudah tenang sebelum kode demo diminta. [Tes ukuran](../../apps/web/tests/e2e/budget.spec.ts) kini menunggu respons kode demo. Syarat tepat satu chunk demo, ukuran setiap skrip positif dan batas 162 kB tetap berlaku.

## Reproduksi dari akar repo

Sesudah instalasi, gunakan Chromium Playwright atau tetapkan `PW_CHROMIUM_PATH` ke Chromium lokal. Jalankan satu per satu. Gunakan database terisolasi bila melanjutkan ke mode nyata. Jangan menjalankan skrip reset terhadap data pengguna.

```sh
pnpm build
pnpm --filter @dompetku/web exec playwright test catat-awal.spec.ts --repeat-each=10 --workers=2
pnpm --filter @dompetku/web exec playwright test -g 'default date is today WIB' --repeat-each=20 --workers=1
pnpm --filter @dompetku/web exec playwright test -g 'default date is today WIB|JS muat dingin|Catat sebelum hidrasi|sheet Catat terbuka' --workers=2
pnpm check
pnpm e2e --workers=2 --retries=1 --timeout=90000
```

Pisahkan kedua hitungan. Tes dengan kode ditahan menggunakan tanggal eksplisit 17 Okt di dua ukuran. Tes WIB membuka rute tanpa parameter tanggal dan membekukan jam klien pada batas hari. Setiap percobaan harus lulus tanpa mengulang klik.

## Hasil cabang

- Kedua kasus awal lulus setelah perubahan pertama. Pada putaran terfokus satu tes anggaran JS Rencana tidak mendeteksi chunk demo, sehingga ukurannya belum dapat dinilai dari putaran itu.
- Sebelum perbaikan tanggal dan pengukuran JS, `pnpm check` lulus (termasuk 3.687 tes web). Rangkaian 310 tes Playwright mencatat 308 langsung lulus dan dua lulus pada percobaan ulang, yaitu anggaran Beranda dan tanggal WIB. Hasil tersebut menjadi dasar perbaikan berikutnya.
- Pada `9e0eeed`, build web dan worker lulus. Pemeriksaan lint dan format berkas terkait lulus. Seluruh 47 tes unit shell dan 16 tes Playwright terfokus lulus langsung (9 ukuran JS, 4 dialog dan axe, 2 ketukan sebelum hidrasi, 1 tanggal WIB). Seluruh 310 tes belum diulang lokal pada revisi ini.
- Pada revisi kode yang sama, pengulangan tanpa percobaan ulang lulus 20/20 untuk tanggal WIB dan 20/20 untuk ketukan sebelum JavaScript siap (10 di Pribadi 390 px dan 10 di Bersama 1280 px).
- Belum ada uji ponsel fisik, sesi produksi atau validasi database nyata. Uji lanjutan perlu mencakup ketukan saat shell dimuat dengan jaringan lambat, keyboard angka dan pembaca layar.
