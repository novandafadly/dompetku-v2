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

## Perbaikan hasil review (2026-12-31)

- **Balapan penulisan lawan keluar:** `tg_space_archived_guard` membaca `closed_at` dengan `FOR KEY SHARE`; `separate_shared` memegang `FOR UPDATE` pada baris ruang yang sama, jadi penulisan pasangan yang berjalan bersamaan menunggu lalu ditolak (`space_archived`) atau lebih dulu commit dan ikut isi arsip yang konsisten. Penulisan mengambil kunci ruang sebelum kunci baris lain (trigger BEFORE), jadi tidak ada urutan kunci terbalik. Tes: `keluar.int.test.ts` "anggaran disimpan bersamaan dengan keluar" (gagal tanpa perbaikan).
- **Hapus akun lalu bergabung:** `private.is_closing`; permintaan hapus akun mencabut undangan pasangan yang terbuka (juga saat sendirian) dan melepas tempat (`private.revoke_closing_invites`); `api.create_invitation` ditolak (`account_closing`) bagi akun dalam masa hapus; `private.join_partner` menolak bila pengundang atau penerima dalam masa hapus dengan galat yang sama dengan undangan tidak ada. `accept_invitation` membuat akun baru, jadi cukup tertutup oleh pencabutan undangan. Tes: pgTAP `75_keluar_bersama_perbaikan.sql`.
- **Peringatan palsu:** `private.dq_run` melewati ruang arsip di DQ10 (entri batal tidak dipurge di arsip) dan DQ07 (saldo arsip tidak bisa diperbaiki). DQ lain tetap memeriksa arsip. Tes: pgTAP 75.
- **Layar arsip:** kalimat alasan mengikuti siapa yang menutup (`closed_by_me`), halaman arsip menampilkan sisa patungan dan pelunasan yang belum diterima, ringkasan sebelum konfirmasi punya tautan unduh CSV Bersama periode ini. Tes unit: `arsip/copy.test.ts`, `arsip/[id]/page.test.tsx`, `pengaturan-ruang.test.tsx`.

## Perbaikan sesudah review ulang (kunci hapus akun)

`api.request_account_deletion` kini mengambil kunci `dompetku.user_cap` sejak awal (juga untuk akun yang masih sendirian), jadi permintaan hapus akun dan `join_partner` tidak bisa saling melewati. Tiga urutan bersamaan diuji paralel di `keluar.int.test.ts` (bergabung belum commit lalu pengundang minta hapus; lalu penerima minta hapus; hapus belum commit lalu bergabung ditolak `invitation_not_found`). Tanpa kunci, ketiganya gagal (diuji).
