# Profil: nama panggilan, email, warna Meong (bingkai)

Halaman `/[ruang]/profil`, dibuka dari Menu > Profil (mode nyata; prototipe 404 dan butir Menu tidak tampil). Satu halaman untuk hal yang melekat ke orangnya, bukan ke ruang: Pengaturan tetap untuk cara pakai (mode ruang, Kas Terpisah), kata sandi, data, dan hapus akun.

## Isi

1. **Nama**: kolom "Nama panggilan" (1 sampai 40 karakter) + avatar huruf awal yang ikut berubah saat mengetik. Tombol "Simpan nama" nonaktif sampai nama berubah. Salah ketik (kosong, > 40, baris baru) ditolak di klien dengan pesan jelas; SQL menjaga ulang. Sesudah simpan, halaman disegarkan: sapaan Beranda berubah; pasangan melihat nama baru di Bersama begitu memuat ulang.
2. **Email**: teks baca-saja (bukan kolom isian), dari sesi pemanggil; tidak bisa diubah di sini. Tidak pernah dirender untuk orang lain.
3. **Warna Meong**: empat pilihan bulu, dipindah dari Pengaturan (tidak boleh ada di dua tempat). Tersimpan begitu dipilih (`updateSettingsAction`, tidak berubah).

## Keputusan

- Halaman terpisah, bukan kartu di Pengaturan: Pengaturan sudah memuat ruang, kata sandi, data, hapus akun; profil dicari orang dari Menu dengan kata "Profil".
- Tombol kembali "Menu" memakai komponen bersama dengan Pengaturan (`menu-back.tsx`).
- JS: seluruh form dimuat malas lewat pulau (`profil-islands.tsx`), jadi tidak masuk JS muat awal rute lain; Menu hanya bertambah satu entri.
- Nama pengundang email undangan = nama panggilan profil.
- Tanpa event audit: ubah nama bukan peristiwa keamanan; tidak menyentuh uang atau akses.

## Titipan redesign

Beranda laptop: ekor huruf "p" pada angka besar menyentuh baris "per hari" di bawahnya. Baris itu diberi `laptop:pt-2` (hanya `AmanCardView`, mode nyata; kartu prototipe tidak disentuh karena budget JS prototipe nol headroom).
