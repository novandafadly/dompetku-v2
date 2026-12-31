# Logo Sakuvo

Nama tampil aplikasi: **Sakuvo** (sebelumnya DompetKu). Logo mulai dipakai 2026-12-31 atas permintaan pemilik; logo "Cincin emas" di bawah menjadi riwayat.

## Tanda: huruf S dua bagian

`viewBox 0 0 209 229`. Bagian atas `#B6A3FF` (violet), bagian bawah `#C4EE6A` (lime). Tidak boleh memakai warna lain.

```svg
<path fill="#B6A3FF" d="M209 0A46 46 0 0 1 163 46H79A34 34 0 0 0 79 114H100L112 160H79A80 80 0 0 1 79 0Z"/>
<path fill="#C4EE6A" d="M98 69H130A80 80 0 0 1 130 229H0A46 46 0 0 1 46 183H130A34 34 0 0 0 130 115H110Z"/>
```

Aturan latar: di latar terang S selalu di dalam kotak bersudut bulat `#0F1211` (rx 22%); di latar gelap S tanpa kotak. Di aplikasi aturan ini dipasang CSS (`logo.module.css`) mengikuti `data-theme`.

## Tulisan "sakuvo"

Garis luar Plus Jakarta Sans 600 (huruf "a" satu tingkat), `viewBox 0 0 879.3 200`. Warna `#141917` di terang dan `#EDF1EE` di gelap, sama dengan token `--text`. Path ada di `apps/web/src/components/brand/paths.ts` (satu-satunya sumber).

## Ikon (viewBox 0 0 512 512, latar `#0F1211`)

| Berkas                                     | rx  | Transformasi S                           |
| ------------------------------------------ | --- | ---------------------------------------- |
| `icon.svg`, `icons/icon-192.png`, `-512`   | 113 | `translate(111.14 97.28) scale(1.3862)`  |
| `icons/icon-maskable-512.png`              | 0   | `translate(127.50 115.20) scale(1.2297)` |
| `apple-icon.png` (180, tanpa transparansi) | 0   | `translate(111.14 97.28) scale(1.3862)`  |
| `favicon.ico` (16, 32, 48)                 | 100 | `translate(78.43 61.44) scale(1.6992)`   |

Nama berkas tetap. Semuanya (termasuk `public/og-sakuvo.png`, 1200x630, latar `#0F1211`, logo mendatar di tengah) dibuat ulang dengan `PW_CHROMIUM_PATH=/opt/pw-browsers/chromium node scripts/gen-brand.mjs`. Supaya ikon lama tidak tertahan cache: cache statis service worker dinaikkan ke `dompetku-static-v3` (cache lama dihapus saat aktif) dan `manifest.ts` menambahkan `?v=sakuvo` pada URL ikon.

## Pemakaian di kode

Satu komponen bersama `components/brand/logo.tsx` (`Logo`, `LogoMark`, `LogoWordmark`); jangan menyalin SVG ke halaman. Sidebar, layar masuk, `/sakuvo`, `/berdua`, `/beta` memakainya.

## Nama teknis yang sengaja tidak berubah

Issuer autentikator dan `rpName` passkey (`server/auth/config.ts`), kunci `localStorage`, awalan draf, nama cache service worker, nama cookie sesi, skema dan role database, nama paket, id dan `start_url` manifest, alamat domain, dan bawaan `AUTH_EMAIL_FROM`. Layar masuk memberi petunjuk bahwa entri autentikator lama masih bernama "DompetKu" (`components/brand/nama-lama.ts`; tes `nama-lama.test.ts` menjaga nama lama tidak kembali ke tampilan).

---

## Riwayat: logo "Cincin emas" (2026-11-05 sampai 2026-12-31)

Dipilih pemilik dari opsi A–J yang dieksplorasi di kanvas Design (2026-11-05). Dasarnya opsi H (cincin dua busur), diturunkan ke opsi I dengan ukuran dari rasio emas φ = 1,618.

## Makna

Seluruh uang adalah satu lingkar yang dibagi jujur: busur lime = ruang Pribadi, busur violet = ruang Bersama, dengan jeda di antaranya. Itu bilah proporsi Beranda yang dilingkarkan, jadi ikon dan layar utama satu bahasa.

## Geometri (viewBox 32×32, pusat 16,16)

| Besaran                  | Nilai       | Turunan               |
| ------------------------ | ----------- | --------------------- |
| Radius luar `Ro`         | 11,5        | dipilih               |
| Radius dalam `Ri`        | 7,107       | `Ro / φ`              |
| Tebal garis `t`          | 4,393       | `Ro − Ri`             |
| Radius garis tengah `R`  | 9,304       | `(Ro + Ri) / 2`       |
| Celah bersih antar-ujung | 2,715       | `t / φ` (ujung bulat) |
| Sudut celah              | 44,9°       | `2·asin(1/φ²)`        |
| Busur lime : violet      | 167° : 103° | `φ : 1` (61,8 : 38,2) |

Celah ada di atas (tengah −90°) dan kiri-bawah (121,9°). Simbol muat di lingkaran maskable 80% (jari-jari terluar 11,5 < 12,8).

## Warna

Latar `#0F1211`, lime `#C4EE6A` (Pribadi), violet `#B6A3FF` (Bersama), sama dengan token Panel Malam.

## Sumber SVG

```svg
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
  <rect width="32" height="32" rx="7" fill="#0F1211"/>
  <path d="M19.554 7.402A9.304 9.304 0 0 1 14.476 25.178" fill="none" stroke="#C4EE6A" stroke-width="4.393" stroke-linecap="round"/>
  <path d="M8.441 21.423A9.304 9.304 0 0 1 12.446 7.402" fill="none" stroke="#B6A3FF" stroke-width="4.393" stroke-linecap="round"/>
</svg>
```

Berkas turunan: `rx="7"` dan latar transparan di sudut untuk `icon.svg`, `icon-192.png`, `icon-512.png`, `favicon.ico` (16 dan 32); latar penuh tanpa sudut untuk `icon-maskable-512.png` dan `apple-icon.png` (180, tanpa transparansi). PNG dirender dari SVG ini lewat Chromium pada ukuran aslinya.

## Opsi yang ditolak

D (Venn, terbaca sebagai diagram), G (cincin dengan satu manik, mirip indikator progres), F dan J (bentuk lain yang tidak dipilih). Catatan: spiral emas sengaja tidak dipakai (klise, menggumpal di 16 px).
