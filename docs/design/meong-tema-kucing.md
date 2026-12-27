# Tema kucing "Meong": ubin ilustrasi dan ikon garis

Sumber desain: artifact Design System "DompetKu Meong" (106 ubin ilustrasi 96×96 + 82 ikon garis 24×24).

## Pemasangan

- Ubin = berkas statis `apps/web/public/meong/<kunci>.svg`, dipakai lewat `<img>` (0 byte JS; batas 162 kB, ADR 0002). Anggaran Beranda/Transaksi prototipe hanya punya sisa ±0,1 kB, jadi peta nama di kode klien nol.
- Kunci = slug nama kategori (`Makan Siang & Minum` → `makan-siang-minum`) atau jenis entri (`debt_payment` → `debt-payment`, hanya bila entri tanpa kategori dan bukan pemasukan/pengeluaran). Tipe dompet: `dompet-bank|tunai|ewallet`.
- Kategori buatan pengguna tidak punya berkas: `rewrites.fallback` di `next.config.ts` mengalihkan `/meong/:key.svg` ke `label.svg` setelah cek berkas statis. `/meong/` dikeluarkan dari matcher `proxy.ts`; cache 1 hari (nama berkas tidak berhash).
- Kolom `category.icon` tetap nama Phosphor (tanpa migrasi): `iconTileKey` memetakan nama lama ke ubin dan `Meong<Nama>` (mis. `MeongBoba`) ke berkas `boba`. Pemilih ikon (`meong-choices.ts`): 22 pilihan awal selalu tampil, 45 ikon "Pilihan" dibuka lewat tombol `Lihat semua ikon` (P2); nilai tersimpan `Meong<Nama>` (tanpa migrasi), tombol hilang bila ikon terpilih ada di daftar tambahan.
- Komponen: `category-icon.tsx` (`CategoryIcon`, `WalletTypeIcon`, `MeongTile`), `category-glyph.tsx` (`CategoryGlyph`, terpisah supaya pemetaan nama ikon tidak ikut muat awal). Ukuran ubin = ukuran pembungkus di tiap baris (40/44/48 px).

## Ikon garis (PR 2)

- Semua 71 ikon Phosphor yang dipakai app diganti ikon garis kucing (bertelinga untuk wadah, panah = ekor, lingkaran = wajah, orang = kepala kucing). API tidak berubah: `XxxIcon` dengan `size`, `weight`, `className`.
- `makeIcon(key)` (`components/ui/icon.tsx`) merender `<span class="meong-glyph">` dengan mask CSS dari `public/meong/glyph/<kunci>[-bold|-fill].svg`; warna = `currentColor`, JS hanya memuat kunci (data path Phosphor tidak lagi terbundel). `weight="bold"` = goresan 2,5; `fill` = badan terisi 22 % (tab aktif, status).
- Berkas dibuat dari generator di artifact Design System (`gen-mask.mjs`); 12 ikon yang tak terpakai lagi dihapus dan `backspace` digambar baru.
- Tes dan e2e yang mencari `svg` kini mencari `.meong-glyph`.

## Keadaan kosong, pocket, aset, ruang (P1)

- `EmptyState` memakai prop `art` (kunci ubin, 72 px) menggantikan `icon` dan `tone`. Fitur yang belum diisi memakai ubin `fitur-*`; keadaan umum memakai maskot: `meong-tidur` (kosong), `meong-semangat` (rencana), `meong-senang`, `meong-berdua` (Bersama), `meong-kaget` (hasil saring kosong dan `ErrorState`). Tes `meong.test.ts` memindai literal `art=`/`tile=` dan memastikan berkasnya ada.
- Dompet: `walletTileKey(type, pocket)` memilih `dompet-kas-terpisah` (pocket `kantor`), `dompet-tabungan|trading|patungan`, selain itu menurut tipe. Aset: `AssetKindIcon` memakai ubin `aset-<jenis>`.
- Ruang: `SpaceTag` punya prop `cat` yang menambah ubin `ruang-pribadi` (1 kucing) atau `ruang-bersama` (2 kucing) 32 px; dipasang di lima kartu hero (aman dipakai, kekayaan bersih, ringkasan, daftar dompet).

## Belum

Ubin `fitur-*` di Menu sheet (masih ikon garis).

## Warna profil: bulu kucing per orang (migrasi `0156`)

Kucing ruang Pribadi di kartu kekayaan bersih punya empat warna bulu: jahe (bawaan), abu, krem, cokelat. Di UI disebut "Warna Meong" (kolom DB tetap `fur`, tanpa migrasi untuk ganti nama). Pilihan disimpan **di akun** (`app.user_settings.fur`, bawaan `jahe`, CHECK empat nilai) dan diubah di Menu > Profil > Warna Meong (dulu di Pengaturan; pindah di PR Profil) lewat `api.update_user_settings(..., p_fur)`; `api.get_user_settings` mengembalikannya.

- Tanpa JS klien tambahan: layout server memasang penanda `<i hidden data-fur="abu" />` (tidak ada untuk jahe), CSS `:root:has([data-fur='abu']) .meong-cat-pribadi` menukar `background-image` ke `public/meong/ruang-pribadi-<warna>.svg`. Mode prototipe selalu jahe.
- Hanya kucing Pribadi yang berubah; Bersama tetap dua kucing bawaan, supaya warna tetap mewakili ruang, bukan orang.
- Migrasi maju-saja; image web lama masih kompatibel (memilih kolom bernama dan memanggil fungsi dua argumen).
