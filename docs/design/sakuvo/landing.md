# Beranda publik Sakuvo

[Desktop](landing-desktop.png) · [Ponsel](landing-mobile.png) · [Janji produk](../../product/sakuvo.md)

Pertanyaan pertama pengunjung adalah “Masih aman sampai gajian?” Contoh Beranda memperlihatkan bagaimana saldo, tagihan, dan sisa anggaran wajib memengaruhi jawabannya. Pilihan belanja berikutnya mengajak pengunjung mencoba **Bisa Beli?** tanpa akun.

## Coba dari awal

1. Buka `/sakuvo`. Bagian **Bisa beli sekarang?** berisi contoh awal: saldo Rp4.500.000, tagihan Rp1.200.000, anggaran wajib Rp800.000, gajian 10 hari lagi, tiket konser Rp1.500.000. Aman dipakai Rp2.500.000; sesudah membeli Rp1.000.000; Rp100.000 per hari.
2. Isi angkamu sendiri: saldo dompet, tagihan belum dibayar, sisa anggaran wajib, hari sampai gajian, harga barang. Jaket (Rp500.000), Tiket konser, dan Ponsel (Rp3.000.000) hanya isian cepat untuk harga. Ponsel memberi "Belum bisa, kekurangan Rp500.000".
3. Buka **Tanya jawab** untuk memeriksa status beta dan batas privasi ruang. **Masuk** membuka jalur pengguna lama.

`/berdua` ("Berapa bagianku?"): target, porsi kamu dan pasangan (dua isian persen yang saling melengkapi sampai 100), sudah disetor masing-masing. 50:50, 60:40, 70:30 hanya isian cepat.

Di aplikasi, perhitungan tetap dilakukan di SQL. Warna Panel Malam dan waktu malam dibatasi pada ilustrasi dan halaman ini. Preferensi tampilan aplikasi tetap utuh.

## Simulasi isi sendiri

Rumus (`src/features/simulasi/hitung.ts`, fungsi murni, rupiah bulat) sama dengan aplikasi:

| Hasil             | Rumus                                                                                                       | Sumber di aplikasi           |
| ----------------- | ----------------------------------------------------------------------------------------------------------- | ---------------------------- |
| Aman dipakai      | saldo - tagihan - anggaran wajib (boleh negatif)                                                            | `api.safe_to_spend` (0120)   |
| Sesudah membeli   | aman - harga                                                                                                | `server/ledger/bisa-beli.ts` |
| Sisa per hari     | lantai(maks(sesudah, 0) / hari)                                                                             | idem (`per_hari`)            |
| Kurang            | maks(-sesudah, 0); "Belum bisa" bila > 0, "Bisa" bila 0 (tepat habis tetap "Bisa" dengan peringatan)        | idem                         |
| Hari              | tanggal gajian - hari ini, minimal 1: hari ini ikut, hari gajian tidak (gajian besok = 1)                   | `days_left`                  |
| Porsi             | pasangan = lantai(persen x target / 100), kamu = target - porsi pasangan (sisa pembulatan ke pemilik ruang) | `app.goal_share_calc` (0164) |
| Sisa porsi, lebih | maks(porsi - setoran, 0); maks(setoran - porsi, 0); porsi orang lain tidak berubah                          | idem                         |
| Progres           | lantai(setoran total x 100 / target), paling besar 100                                                      | tampilan tujuan              |

Yang sengaja berbeda dari aplikasi: tidak ada peringatan laju belanja 30 hari dan tagihan lewat jatuh tempo (tidak ada data); hari diisi sendiri, bukan dari aturan gajian dan hari libur; tidak ada uang bersama atau tanggal mulai di Berdua (target penuh dibagi); sisa pembulatan porsi selalu ke "kamu".

Batas isian: Rp10 triliun (batas harga di aplikasi), hari 1 sampai 366, persen bilangan bulat 0 sampai 100. Tagihan dan anggaran wajib kosong dihitung Rp0; saldo, hari, dan harga kosong menghasilkan pesan "Isi ...", bukan nol. Harga 0 dan hari 0 ditolak dengan pesan.

Privasi: dihitung di perangkat. Tidak ada permintaan ke server, penyimpanan (localStorage, cookie), analitik, atau nilai di alamat halaman; catatan ini tertulis singkat di kartu ("Dihitung di perangkatmu...") dan diuji e2e. Hasil dibacakan lewat satu wilayah `aria-live="polite"` yang baru berubah sesudah pengguna berhenti mengetik (800 ms); contoh awal dirender server, jadi tetap terbaca sebelum JS termuat. Saat kolom simulasi difokuskan di HP, tombol daftar menempel menyingkir supaya tidak menutupi isian atau papan ketik.

## Rute dan rilis

- `/sakuvo` tersedia untuk peninjauan di lingkungan aplikasi. Alamat kanonisnya `https://sakuvo.id/`.
- Di host `sakuvo.id` dan `www.sakuvo.id`, hanya `/` yang ditulis ulang ke `/sakuvo`. Di host lain, termasuk prototipe lokal, `/` tetap mengarahkan ke `/pribadi/beranda` dengan status 307.
- Sebelum mengumumkan domain, pastikan DNS dan TLS siap, proxy meneruskan nama host, dan tautan relatif `/masuk`, `/privasi`, serta `/syarat` menuju layanan yang sesuai. Periksa origin autentikasi dan dukungan passkey bersama pengelola aplikasi sebelum mengaktifkan login pada domain baru.
- Pendaftaran berjalan lewat daftar tunggu `/beta` (lihat "Ajakan ikut beta").

## Ajakan ikut beta

Semua ajakan memakai `konfigurasiBeta()` lewat `alamatBeta(sumber)` (`src/features/beta/ajakan.tsx`). Bila konfigurasi kosong, prototipe, atau dijeda (`SAKUVO_BETA_PAUSED=1`), semua ajakan hilang dan **Coba simulasi** kembali menjadi tombol utama dengan teks kecil "Tanpa daftar · Isi angkamu sendiri".

Bila terbuka, di `/` dan `/berdua`:

1. **Hero:** tombol utama **Ikut beta gratis** (`/beta?dari=sakuvo|berdua`); **Coba simulasi** (Berdua: **Coba bagi porsi**) menjadi tombol kedua bergaris. Teks kecil: "Gratis selama beta · Simulasi tanpa daftar".
2. **HP (≤ 825 px):** tombol daftar menempel di bawah layar. Murni CSS: elemen terakhir halaman dengan `position: sticky`, alas `safe-area-inset-bottom`, muncul lewat `animation-timeline: scroll()` sesudah gulir 380 px (tidak dobel dengan tombol hero) dan pergi lagi di bagian penutup yang sudah memuat tombol yang sama, jadi footer tidak tertutup. Peramban tanpa `animation-timeline` menampilkannya terus. `scroll-padding-bottom` menjaga fokus papan ketik tetap terlihat. Tidak tampil di desktop.
3. **Sesudah simulasi:** satu baris ajakan dengan tombol yang sama. **Penutup** sebelum footer: judul, "Gratis selama beta. Akses lewat undangan", tombol.
4. **`/beta` (tampilan daftar saja):** di bawah formulir, "Yang kamu dapat" (semua fitur gratis selama beta, beta berlangsung 1 bulan, Sendiri atau Berdua lewat undangan email) dan "Sesudah kamu daftar" (konfirmasi kode, tunggu undangan lewat email, buat akun). Tidak muncul di tahap kode, keluar, atau selesai.

Janji dibatasi pada yang benar: gratis selama beta, akses lewat undangan. Tanpa tanggal mulai, jumlah tempat, diskon, angka pengguna, atau testimoni. Pita `AjakanBeta` di atas halaman dibuang: ia hilang saat gulir dan menjadi dobel dengan tombol hero dan tombol menempel.

Tangkapan layar: `ajakan-sakuvo-hp-{atas,tengah,bawah}.png`, `ajakan-berdua-hp-*.png`, `ajakan-beta-hp.png`, dan `ajakan-*-desktop*.png` di folder ini.
