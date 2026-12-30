# Sakuvo Berdua

[Versi ponsel](berdua-mobile.png) · [Versi desktop](berdua-desktop.png) · [Janji produk](../../product/sakuvo.md)

“Gaji berbeda, tujuan tetap sama.” Halaman publik `/berdua` menjawab dua pertanyaan yang bisa muncul sebelum pasangan memakai Sakuvo. Berapa sisa bagianku untuk mencapai tujuan kami? Apa saja yang bisa dilihat pasangan?

## Contoh yang bisa dicoba

Tekan **Coba bagi porsi**. Target liburan ke Bali Rp10 juta, dengan setoran kamu Rp2 juta dan pasangan Rp1 juta. Progres bersama tetap Rp3 juta (30%) untuk semua pilihan.

| Porsi kamu dan pasangan | Sisa kamu | Sisa pasangan |
| ----------------------- | --------: | ------------: |
| 50:50                   |  Rp3 juta |      Rp4 juta |
| 60:40 (awal)            |  Rp4 juta |      Rp3 juta |
| 70:30                   |  Rp5 juta |      Rp2 juta |

Angka menunjukkan sisa porsi untuk mencapai target. Setoran untuk periode berikutnya disepakati terpisah di **Review berdua**. Saat uji dengan pasangan, minta mereka menjelaskan mengapa progres tetap 30% setelah porsi berubah dan transaksi mana yang bisa dilihat pasangannya.

## Batas dan pengujian

- Simulasi memakai tiga contoh fiktif tetap, tanpa memasukkan gaji, meminta data akun, menyimpan pilihan atau memindahkan uang. Perhitungan keuangan di aplikasi tetap di SQL.
- Halaman memakai ilustrasi SVG dan aset Meong lokal. Porsi bisa dipilih dengan tombol arah. Simulasi dan tanya jawab tetap berfungsi ketika JavaScript dimatikan.
- Akses akun masih terbatas dan semua fitur gratis selama beta. Tautan Masuk, Kebijakan privasi, dan Syarat penggunaan menuju rute aplikasi yang sudah ada. Belum ada formulir daftar minat.
- Rute ini berdiri sendiri dan alamat kanonisnya `https://sakuvo.id/berdua`. Sebelum peluncuran, verifikasi domain, tautan akun, dan kelengkapan identitas serta kontak pada dokumen legal.
- Jalankan `pnpm build`, lalu dari `apps/web` jalankan `pnpm e2e berdua.spec.ts budget.spec.ts` untuk memeriksa aksesibilitas, pilihan porsi dan batas JavaScript.
