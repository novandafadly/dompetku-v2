# Desain singkat: Kas Terpisah (pengganti "kas kantor")

**Status:** usulan 2026-12-12, belum ada perubahan perilaku. Menunggu persetujuan pemilik.

## Tujuan

Dompet untuk uang yang dipegang pengguna tetapi bukan miliknya: kas kantor/petty cash, arisan/RT/komunitas, titipan. Nama bebas. Saldonya tidak masuk kekayaan bersih, "aman dipakai", maupun anggaran pribadi.

## Temuan: sebagian besar sudah ada

Pocket `kantor` (enum `app.pocket`, `0100`) sudah berperilaku seperti Kas Terpisah:

- Hanya di ruang Pribadi (CHECK `space_kind = 'personal'`).
- Di luar kekayaan bersih (`0144`: `ma.pocket <> 'kantor'`; `net_worth` melaporkan `kantor_excluded` terpisah), kelas laporan `x_kantor` terpisah dari pemasukan/pengeluaran (`0102`), tidak bisa pindah ruang (`cross_space_kantor`, `0111`), tidak bisa jadi dompet utang (`debt_account_kantor`, `0131`).
- Nama dompet sudah bebas dan unik per ruang (`0109`); WhatsApp mencocokkan `@nama` dari nama dompet atau awalan nama (`wallet.ts`), jadi `@<nama kas>` sudah jalan. Bawaan WA tidak pernah memilih dompet ber-pocket `kantor`.
- Talangan: pengeluaran Pribadi bisa ditandai talangan; `api.create_reimbursement` mencatat penggantian sebagian/penuh, `api.open_reimbursables` memberi sisa (`0110`).

## Usulan

1. **Tanpa mengganti nilai enum.** `kantor` tetap nilai DB (mengganti nilai enum berisiko); semua teks UI diganti ke "Kas Terpisah". Kelas laporan `x_kantor` tetap, label tampilan berubah (`features/laporan/present.ts`).
2. **Migrasi data: tidak ada baris yang dipindah.** Dompet `kantor` yang ada otomatis menjadi Kas Terpisah dengan nama aslinya. Bila pemilik ingin tepat satu bernama "Kantor", cukup ganti nama dompetnya lewat UI yang ada; tidak ada penggabungan agar saldo dan riwayat tidak berubah.
3. **Boleh banyak Kas Terpisah** (satu dompet per kas), tiap kas mandiri.
4. **Talangan terikat ke kas (satu-satunya perubahan skema):** kolom nullable `app.entries.kas_account_id` (expand-only, FK ke dompet ber-pocket `kantor`, diisi hanya pada entri talangan). Piutang per kas = Σ sisa talangan dengan `kas_account_id` itu (SQL, bukan hitungan klien). Tanpa kolom ini talangan tidak tahu kas mana yang berutang.
5. **Pelunasan dari kas:** `create_reimbursement` menerima `p_from_kas_account_id` opsional. Bila diisi, penggantian dicatat sebagai pasangan atomik: kas berkurang, dompet pribadi bertambah (kas tidak boleh negatif kecuali `allowNegative`). Bila kosong, perilaku sekarang (uang masuk dari luar) tetap. "Ditandai lunas" = sisa 0; tidak ada status terpisah yang bisa menyimpang.
6. **Dampak laporan:** Laporan dan anggaran tidak berubah (kas tetap `x_kantor`). Penggantian dari kas tidak boleh terhitung pemasukan pribadi: harus kelas penggantian yang sudah ada, diuji agar total pemasukan/pengeluaran identik dengan sekarang.
7. **Dampak WhatsApp:** hanya salinan (daftar dompet, pesan galat): `@kantor` menjadi `@<nama kas>`; aturan "bawaan tidak pernah kas terpisah" dan "eksplisit hanya di Pribadi" tetap. Tanpa perubahan parser.
8. **Aman dipakai/kekayaan bersih:** tidak berubah; kas tetap di luar. Piutang talangan yang terbuka tetap mengikuti aturan piutang S11/S14 yang berlaku (perlu dicek eksplisit agar tidak terhitung dua kali dengan kartu utang).

## Risiko dan pengujian

- Migrasi `015x` expand-only, DB maju-saja; image web lama mengabaikan kolom baru.
- pgTAP: kas bukan pocket `kantor` ditolak; talangan beda ruang ditolak; Σ sisa per kas; penggantian dari kas atomik dan idempoten; total Laporan/kekayaan bersih tidak berubah sebelum vs sesudah migrasi.
- Teks "Kantor" di UI/e2e/registry perlu disisir (`list-card`, Dompet, Transaksi, Laporan, copy WA).

## Keputusan yang dibutuhkan

1. Setuju tidak mengganti enum dan tidak menggabungkan dompet lama?
2. Setuju penggantian dari kas = transfer atomik opsional (butir 5)?
3. Izinkan banyak Kas Terpisah (butir 3)?
