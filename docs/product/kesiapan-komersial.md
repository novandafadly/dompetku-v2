# Kesiapan komersial DompetKu v2 (audit awal)

**Tanggal:** 2026-12-12. **Status:** usulan, menunggu keputusan pemilik. Bukan nasihat hukum; butir hukum perlu ditinjau konsultan.

Dasar: DompetKu v2 dibangun untuk dua orang (Novanda dan Farida), repo private, undangan-saja. Memakainya sebagai produk komersial adalah perubahan model, bukan sekadar deploy.

## Temuan (diverifikasi di kode `main` 91165be)

| #   | Temuan                                                                                                         | Dampak komersial                                                                                                                 |
| --- | -------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Pendaftaran hanya lewat undangan dan `owner_email` (`0003_auth_pendaftaran.sql`)                               | Pengguna umum tidak bisa daftar. Perlu alur daftar terbuka + verifikasi email + anti-abuse                                       |
| 2   | Tidak ada halaman Kebijakan Privasi atau Syarat Layanan di `apps/web/src/app`                                  | Wajib sebelum menerima pengguna asing (UU PDP No. 27/2022)                                                                       |
| 3   | Tidak ada fitur hapus akun / hapus semua data (hanya ekspor CSV/PDF)                                           | Hak subjek data (akses, hapus) belum terpenuhi                                                                                   |
| 4   | Tidak ada `LICENSE`; `package.json` `private: true`                                                            | Status hak cipta/lisensi belum ditetapkan; keputusan pemilik                                                                     |
| 5   | Catat WhatsApp memakai OpenWA (otomasi WhatsApp tidak resmi)                                                   | Risiko nomor diblokir dan pelanggaran ketentuan WhatsApp bila dijual. Ganti ke WhatsApp Business Cloud API untuk produk berbayar |
| 6   | Harga saham: jalur utama manual; adapter Yahoo (Task 8) belum ada dan Yahoo tidak punya API publik resmi       | Jangan dipakai komersial; butuh penyedia berlisensi                                                                              |
| 7   | Satu VM OCI (web + worker + Postgres), backup sendiri                                                          | Tidak ada HA/SLA; cukup untuk beta tertutup, bukan untuk pelanggan berbayar                                                      |
| 8   | Tidak ada penagihan (paket, uji coba, gateway pembayaran), tidak ada batas pemakaian per paket selain kuota AI | Perlu model harga + Midtrans/Xendit atau Stripe                                                                                  |
| 9   | Kunci AI (Gemini/Claude) dan agregat dikirim ke penyedia luar                                                  | Perlu pengungkapan di kebijakan privasi, opt-in, dan batas biaya per pengguna                                                    |
| 10  | CI `main` merah pada scan mingguan: `osv` (dev deps) dan `trivy` (image OpenWA, CVE Chromium)                  | `osv` diperbaiki di PR ini; `trivy` butuh bump OpenWA di VM (langkah pemilik)                                                    |

## Yang sudah kuat (modal komersial)

RLS FORCE + pgTAP 3000+ asersi, audit log, ledger append-only, enkripsi foto struk AES-256-GCM, rate limit, CSP bernonce, rantai pasok (cosign, Trivy, osv), budget JS 162 kB, e2e luas.

## Usulan tahap

1. **Beta tertutup (tanpa ubah model):** kirim undangan ke 10-30 orang, `owner_email` tetap. Syarat: halaman privasi + syarat (draf, ditinjau hukum), tombol hapus akun, pemantauan biaya AI.
2. **Daftar terbuka:** alur daftar mandiri, batas laju per IP/email, verifikasi email wajib, CAPTCHA, ruang per pengguna tanpa asumsi pasangan.
3. **Monetisasi:** paket (gratis/Pro), gateway pembayaran, pajak/PPN, faktur, pembatalan.
4. **Skala:** pisah DB terkelola (backup PITR), 2 instance web, pemantauan/alert, runbook insiden.
5. **WhatsApp resmi** atau lepas fitur WA dari paket komersial.

## Keputusan yang dibutuhkan dari pemilik

1. Pasar: personal Indonesia, atau pasangan/keluarga? Harga target?
2. Lisensi: proprietary (hak cipta penuh) atau sumber terbuka sebagian?
3. WhatsApp: pakai Cloud API resmi (berbayar per pesan) atau keluar dari paket komersial?
4. Penyedia harga saham berlisensi atau tetap manual?
5. Badan usaha dan pemroses data (untuk privasi/pajak).
