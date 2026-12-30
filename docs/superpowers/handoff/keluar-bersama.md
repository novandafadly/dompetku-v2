# Serah-terima: keluar dari Bersama (PR 5 dari #131)

Branch `claude/keluar-bersama` (dari `claude/daftar-undangan`, PR #162: merge #162 lebih dulu, atau PR ini ikut membawa migrasi 0173). Migrasi `0175_keluar_bersama.sql` (ekspansi + fungsi baru; maju-saja di produksi, tanpa langkah VM). Merge = migrasi di produksi.

## Perilaku
- Anggota mana pun menekan **Keluar dari Bersama** di Pengaturan (tanpa persetujuan pasangan); pemilik ruang bisa **Keluarkan pasangan**. Layar menampilkan akibat dulu: saldo dompet Bersama, patungan belum lunas, pelunasan belum diterima. Patungan belum lunas tidak menghalangi.
- Satu transaksi (`private.separate_shared`, kunci `user_cap`): ruang lama ditutup (`closed_at`) jadi arsip baca saja untuk berdua; yang pergi ke rumah tangga baru; masing-masing mendapat Bersama baru kosong (kategori bawaan); porsi Tujuan Bersama berakhir `space_closed`; undangan pasangan terbuka dicabut; tempat yang dipesan dilepas; antrean pengingat, permintaan harga, tanda hari kotor ruang itu dibuang. Dua orang menekan bersamaan = tepat satu arsip (yang kedua `already`).
- Penolak tulis: `private.tg_space_archived_guard` di semua tabel `space_id` (kecuali `dompetku.purge = on`), `tg_space_close_guard` di `app.spaces`. Tes katalog dan `73_keluar_bersama.sql` gagal bila tabel baru tanpa trigger.
- Pasangan: email (latar, gagal kirim tidak membatalkan) dan kartu Beranda (siapa + tanggal; tutup tanpa JS klien).
- Arsip: `/[ruang]/arsip`, `/[ruang]/arsip/[id]` (saldo, transaksi terakhir), `.../ekspor` (CSV, batas 10/jam bersama ekspor Laporan). Pengaturan menautkannya.
- Hapus akun saat berdua membekukan Bersama pada hari permintaan; arsip tetap arsip bila dibatalkan; isi arsip dihapus sesudah keduanya anonim.
- Akun yang sudah ada bergabung lewat tautan undangan (`api.join_partner`): Pribadi utuh, Bersama lama jadi arsip bila berisi, dibuang bila kosong; masih berpasangan = `already_paired` (pengundang tidak tahu apa pun).
- Pekerjaan terjadwal (tagihan, snapshot kekayaan, harga, pengingat, purge) melewati arsip; `/pengelola` menampilkan "Email sudah dihapus" untuk undangan beta yang dianonimkan.

## Bukti
pgTAP `73_keluar_bersama.sql`, `74_keluar_bersama_akun.sql` (kontrol negatif: mematikan trigger `accounts` membuat 6 asersi gagal), katalog, `test:int` `keluar.int.test.ts` (balapan keluar-vs-keluar dan keluar-vs-catat), e2e `zzzzzz-keluar.spec.ts` (390 px; harus berjalan TERAKHIR di suite bersama karena memisahkan pasangan uji).

## Belum terbukti / terbuka
- Gabung dengan akun yang sudah ada diuji di pgTAP, tidak di e2e (butuh akun kedua yang sudah aman).
- Balapan hapus-akun-vs-keluar dan keluar-vs-undangan-diterima hanya lewat kunci `user_cap` yang sama (tanpa tes paralel).
- Salinan hidup (WhatsApp) memakai `resolveSpace` yang kini menyaring ruang tertutup; belum diuji dengan pesan sungguhan.
- Pemilik: apakah arsip yang dibekukan karena permintaan hapus akun tetap arsip bila dibatalkan (bawaan: ya).
