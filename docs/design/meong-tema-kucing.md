# Tema kucing "Meong": ubin ilustrasi (PR 1)

Sumber desain: artifact Design System "DompetKu Meong" (106 ubin ilustrasi 96×96, ikon garis ditunda ke PR 2).

## Pemasangan

- Ubin = berkas statis `apps/web/public/meong/<kunci>.svg`, dipakai lewat `<img>` (0 byte JS; batas 162 kB, ADR 0002). Anggaran Beranda/Transaksi prototipe hanya punya sisa ±0,1 kB, jadi peta nama di kode klien nol.
- Kunci = slug nama kategori (`Makan Siang & Minum` → `makan-siang-minum`) atau jenis entri (`debt_payment` → `debt-payment`, hanya bila entri tanpa kategori dan bukan pemasukan/pengeluaran). Tipe dompet: `dompet-bank|tunai|ewallet`.
- Kategori buatan pengguna tidak punya berkas: `rewrites.fallback` di `next.config.ts` mengalihkan `/meong/:key.svg` ke `label.svg` setelah cek berkas statis. `/meong/` dikeluarkan dari matcher `proxy.ts`; cache 1 hari (nama berkas tidak berhash).
- Kolom `category.icon` tetap nama Phosphor (tanpa migrasi): `iconTileKey` memetakan nama lama ke ubin dan `Meong<Nama>` (mis. `MeongBoba`) ke berkas `boba`. Pemilih ikon (`meong-choices.ts`) masih 22 pilihan lama, kini bergambar ubin; 45 ikon "Pilihan" menunggu P2.
- Komponen: `category-icon.tsx` (`CategoryIcon`, `WalletTypeIcon`, `MeongTile`), `category-glyph.tsx` (`CategoryGlyph`, terpisah supaya pemetaan nama ikon tidak ikut muat awal). Ukuran ubin = ukuran pembungkus di tiap baris (40/44/48 px).

## Belum (PR berikutnya)

Ikon garis `CatGlyph` untuk navigasi/aksi/status (menggantikan 71 ikon Phosphor), ubin pocket (`dompet-tabungan|trading|patungan|kas-terpisah`), ubin aset/fitur/ruang dan maskot di keadaan kosong, pemilih 45 ikon.
