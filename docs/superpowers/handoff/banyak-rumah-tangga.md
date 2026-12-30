# Banyak rumah tangga (migrasi `0172`, PR 3 dari rancangan #131)

Database boleh menampung lebih dari satu rumah tangga, tetapi **pendaftaran tetap tutup**: bagi dua pengguna sekarang tidak ada yang berubah.
**Merge = deploy + migrasi `0172` di produksi** (expand-only, maju-saja, tanpa langkah VM, tanpa env baru). Jangan rollback image web ke versi sebelum PR ini sesudah ada rumah tangga kedua.

## Yang berubah di DB

| Hal | Sebelum | Sesudah (`0172`) |
| --- | --- | --- |
| Rumah tangga | indeks unik `households_singleton` (satu per instalasi) | indeks dibuang; kolom `wa_enabled`, `price_feed_enabled`, `founding` |
| Pendaftaran | undangan terbuka atau `owner_email` | `app.settings.signup_mode`: `tutup` (bawaan) menolak semua; `undangan` menerima email dengan undangan pasangan terbuka atau izin rumah tangga baru. Pengecualian: database tanpa rumah tangga menerima `owner_email` di mode apa pun |
| Batas akun | `count(app.profiles) >= 2` | `app.settings.max_accounts` (bawaan 2) atas profil yang **belum dianonimkan** (`account_closures.anonymized_at`), di bawah kunci advisory `dompetku.user_cap` yang sama |
| Dua orang per Bersama | tersirat batas dua akun | dihitung per rumah tangga di `provision_user` dan `api.create_invitation` (bawah kunci yang sama) |
| Pengelola layanan | `private.is_owner_account` (email = `owner_email`) | tabel `app.service_admins` (email, RLS FORCE, tanpa akses web) diisi dari `owner_email`; `is_owner_account` jadi pembungkus `is_service_admin` (lima pemanggil di 0155/0163/0168 tidak disalin ulang). Pengelola tetap tidak bisa menghapus akunnya sendiri dan **tidak** mendapat hak baca baru |
| Rumah tangga baru | mustahil | `api.create_signup_grant(email, hari)` (hanya pengelola): izin sekali pakai; `bootstrap_owner` dengan izin membuat rumah tangga baru (WhatsApp dan harga otomatis mati, bukan founding) |
| WhatsApp | selalu menyala bila env server ada | per rumah tangga: kode tautan ditolak `wa_disabled`, antrean pengingat dilewati (trigger), `api.wa_resolve_sender` mengembalikan null, halaman `off` |
| Harga otomatis | semua ruang | per rumah tangga: `jobs.price_targets` hanya rumah tangga menyala, harga `provider` ditolak trigger untuk yang mati, `api.request_price_refresh` = `disabled`, tombol disembunyikan; harga manual tetap |
| Tanggal gajian | `households.payday_rule` | `app.spaces.payday_rule` (disalin; kolom lama dibiarkan agar web lama jalan); `app.space_payday_changes` menyimpan tanggal berlaku; `app.payday_rule_for`; `pay_period`/`period_of_label` membaca dari ruang; `api.set_payday_rule` (bebas selama ruang belum punya anggaran/tagihan, sesudahnya berlaku mulai label periode berikutnya). **Tanpa layar** (PR 4) |
| Kategori bawaan Bersama | "Kontribusi Farida" | rumah tangga non-founding: "Kontribusi pasangan"; yang ada tidak disentuh |
| `private.purge_space_rows` | versi 0170 | versi 0170 + `delete from app.space_payday_changes` |

Label periode yang sudah ada tidak bergeser: awal label L memakai aturan label L-1, akhir label L memakai aturan label L; untuk aturan konstan hasilnya identik dengan 0116. Alasan tabel perubahan dan bukan "aturan pada tanggal X": anggaran dan tagihan menyimpan label bulan, jadi perubahan harus berlaku per label.

## Bukti

- **Ekuivalensi data contoh** (fixture golden S9 = dua pengguna, Pribadi + Bersama, anggaran, tagihan, payday 25; `docs/superpowers/handoff/banyak-rumah-tangga-snapshot.sql`): snapshot yang sama dijalankan di 0171 (golden versi `main`) dan di 0172 (golden versi branch), dinormalkan dari uuid, **identik byte demi byte** (md5 sama, 112 baris): saldo semua dompet, tabel anggaran dan kemunculan tagihan (label), `pay_period` untuk setiap hari 2026-01-01..2027-06-30 pada tiga ruang, `period_of_label` 18 label x 3 ruang, `safe_to_spend` (4 tanggal x 3 ruang), `spend_pace`, `bill_list`, `bills_due`, `budget_overview` Okt/Nov/Des, `month_summary`, `period_summary`, `category_summary`, `period_trend` (gajian dan kalender). Bukan data produksi.
- `down` lalu `up`: skema (`pg_dump -s`) identik; skema sesudah `down` identik dengan skema 0171 (selisih hanya token `\restrict`).
- pgTAP 5521 asersi lulus (74 berkas, termasuk `99_konkurensi`: dua pendaftaran paralel dengan satu slot tersisa = satu berhasil, satu `user_limit`).
- Tes isolasi #152 (`64`, `66`, `67`) berjalan **tanpa** membuang indeks atau mengganti fungsi: fixture hanya memakai pengaturan resmi (`signup_mode`, `max_accounts`) dan izin pengelola; sapuan relasi menangkap tabel baru (`signup_grants`, `space_payday_changes`) dan tabel 0169/0170/0171 sudah tercakup. `65_batas_dua_orang` ditulis ulang (tidak dilonggarkan): mode tutup menolak, mode undangan menerima, batas akun total, batas dua orang per rumah tangga, slot akun teranonimkan, WhatsApp/harga mati untuk rumah tangga baru dan menyala untuk yang pertama, dua rumah tangga beda tanggal gajian, izin hanya pengelola.
- `test:int` 618 lulus, worker int 17 lulus (DB bersih), unit web 4475 lulus.

## Keputusan agen

- Izin rumah tangga baru (`signup_grants`) dan `api.create_signup_grant` ikut PR ini sebagai landasan minimum: tanpa itu tes tidak bisa membuat rumah tangga kedua tanpa melonggarkan kode. Layar pengelola/pendaftaran = PR berikutnya.
- Rumah tangga yang sudah ada dan rumah tangga pertama instalasi kosong: WhatsApp dan harga otomatis menyala, `founding` benar (kategori "Kontribusi Farida" tetap).
- Pengelola layanan = email di `app.service_admins`, bukan lagi `owner_email` secara langsung; `owner_email` tetap dipakai untuk akun pertama di database kosong.
- `app.spaces.payday_rule` boleh diubah hanya lewat `api.set_payday_rule` (anggota ruang mana pun, termasuk pasangan). **Pertanyaan terbuka:** apakah hanya pemilik rumah tangga yang boleh mengubah tanggal gajian Bersama?

## Tidak terbukti / catatan

- Migrasi tidak dijalankan di produksi atau di salinan data produksi; hanya data contoh di atas.
- Tanggal gajian baru (`set_payday_rule`) tanpa layar: hanya diuji lewat SQL.
- Web lama + skema baru: dibuktikan lewat tes (fungsi dan tanda tangan `api.*` yang dipakai web lama tidak berubah; kolom `households.payday_rule` masih ada) tetapi tidak dijalankan sebagai image lama terhadap DB baru.
