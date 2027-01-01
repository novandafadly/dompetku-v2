# Runbook: pindah alamat ke sakuvo.id

Alamat utama aplikasi berpindah dari `dompet.novandafadly.com` ke `https://sakuvo.id`. Alamat lama tetap hidup sebagai pengalih (302, jalur dan query tetap), jadi tautan undangan dan reset kata sandi yang sudah terkirim tetap jalan. Semua langkah di bawah dijalankan pemilik di VM; agen tidak menyentuh server atau DNS.

Yang berubah: `BETTER_AUTH_URL`, `AUTH_RP_ID`, `AUTH_EMAIL_FROM` di `web.env`, Caddyfile gw, dan nginx VM App. Yang tidak berubah dengan sengaja (`apps/web/src/components/brand/nama-lama.ts`): nama cookie sesi (`__Host-dompetku.*`), penerbit kode 6 angka (`DompetKu`), dan nama teknis passkey, supaya aplikasi autentikator yang sudah terpasang tidak rancu.

## Keadaan server saat runbook ini ditulis (1 Januari 2027)

Sebagian langkah sudah dikerjakan pemilik, jadi runbook ini mengikuti keadaan itu:

- `sakuvo.id` sudah hidup sebagai **halaman depan saja** lewat site nginx terpisah `/etc/nginx/sites-available/sakuvo` (meneruskan `/`, `/berdua`, `/beta`, `/api/health`, dan aset; jalur lain 302 ke alamat lama; `/manifest.webmanifest` dan `/sw.js` 404). Login tetap di `dompet.novandafadly.com`.
- Sertifikat `live/sakuvo.id` (untuk `sakuvo.id` dan `www.sakuvo.id`) sudah terbit; gw sudah menerima `dompet.novandafadly.com sakuvo.id`.
- `dompetku.conf` baru memakai `server_name` yang sama dengan site `sakuvo` (`sakuvo.id`, `www.sakuvo.id`), jadi **site `sakuvo` harus dilepas dari `sites-enabled` pada saat `dompetku.conf` baru dipasang** (langkah 5). Dua site dengan `server_name` yang sama di port yang sama tidak boleh hidup bersama: nginx hanya memperingatkan dan memakai yang pertama, jadi hasilnya tidak terduga.
- nginx di VM App dipakai situs lain. `dompetku.conf` sengaja **tidak** memuat blok `default_server`; tujuan bawaan port 443 tidak diubah dari repo ini.

## Sebelum mulai

Semua ini terpenuhi dulu; jangan mulai dengan sebagian.

1. **PR pindah domain sudah di-merge dan dideploy.** Teks Kebijakan Privasi, Syarat Layanan (kontak `hello@sakuvo.id`), dan pengirim bawaan ikut terbit saat merge, jadi `hello@sakuvo.id` harus sudah terbukti menerima email (kirim dari alamat lain, lihat masuk) dan `sakuvo.id` sudah terverifikasi di Resend (SPF, DKIM, dan sebaiknya DMARC; kirim satu email uji dari `Sakuvo <hello@sakuvo.id>` ke kotak masukmu sendiri dan periksa tidak masuk spam).
2. **Jangan menyalin `infra/db-vm/compose.yml` ke VM.** Versi di `main` memuat OpenWA `0.42.1` yang izin pemasangannya terpisah (tidak sebelum 2027-01-05 05:11 WIB, `docs/ops/runbook-wa.md` "Naik ke OpenWA 0.42.1 dan kembali ke 0.40.0"). Runbook ini hanya menyentuh tiga hal: nilai `web.env`, `gw/Caddyfile`, dan berkas nginx.
3. **Jendela waktu pendek.** Semua sesi aktif keluar sesudah pindah (cookie `__Host-` terikat host) dan semua orang masuk lagi. Beri tahu Farida.
4. Ingat dampak passkey: passkey terikat `AUTH_RP_ID`. Passkey lama (`dompet.novandafadly.com`) tidak berlaku di `sakuvo.id`; masuk dulu dengan kata sandi + kode autentikator (atau kode pemulihan), lalu buat passkey baru. **Jangan hapus passkey lama sampai semuanya stabil**: itu jalan mundur.

## Langkah

### 1. Simpan salinan (VM DB dan VM App)

```bash
# VM DB
d=$(date +%F)
sudo cp -a /opt/dompetku/env/web.env /opt/dompetku/env/web.env.sebelum-sakuvo-$d
sudo cp -a /opt/dompetku/gw/Caddyfile /opt/dompetku/gw/Caddyfile.sebelum-sakuvo-$d
# VM App
sudo cp -a /etc/nginx/sites-available/dompetku /etc/nginx/sites-available/dompetku.sebelum-sakuvo-$d
sudo cp -a /etc/nginx/sites-available/sakuvo /etc/nginx/sites-available/sakuvo.sebelum-dompetku-$d   # site halaman depan; tetap ada di sites-available untuk jalan mundur
ls -l /etc/nginx/sites-enabled/ | grep -E 'dompetku|sakuvo'                                           # catat symlink yang ada
```

### 2. DNS (Hostinger, zona `sakuvo.id`)

- `A` `sakuvo.id` dan `A` `www` ke IP VM App (`168.110.202.175`, sama dengan `dompet.novandafadly.com`, `docs/ops/runbook-s1.md`). Tanpa `AAAA`. TTL rendah (300) selama pindah.
- Catatan email (SPF, DKIM, DMARC dari Resend, MX untuk `hello@`) ditambah mengikuti petunjuk Resend dan penyedia kotak masuk; jangan menimpa satu sama lain.
- Verifikasi: `dig +short A sakuvo.id` dan `dig +short A www.sakuvo.id` = IP VM App (juga `dig @8.8.8.8`).

### 3. Sertifikat `sakuvo.id` + `www.sakuvo.id` (VM App)

Sertifikat sudah terbit. Pastikan saja masih berlaku dan diperpanjang:

```bash
sudo certbot certificates          # memuat sakuvo.id (sakuvo.id, www.sakuvo.id) dan dompet.novandafadly.com
sudo test -f /etc/letsencrypt/live/sakuvo.id/fullchain.pem && echo ada
```

Bila sertifikat belum ada (mis. di VM lain), terbitkan lewat `certbot --nginx` atau `--webroot -w /var/www/html -d sakuvo.id -d www.sakuvo.id` sebelum langkah 5; blok port 80 di `dompetku.conf` sudah memuat acme-challenge untuk ketiga nama. Satu sertifikat `live/sakuvo.id/` memuat kedua nama; sertifikat `dompet.novandafadly.com` tetap ada dan tetap diperpanjang.

### 4. gw menerima kedua host (VM DB)

gw di VM sudah menerima `dompet.novandafadly.com sakuvo.id`. Cocokkan dengan repo; pasang ulang hanya bila berbeda:

```bash
diff <checkout repo>/infra/db-vm/gw/Caddyfile /opt/dompetku/gw/Caddyfile && echo sama
# bila berbeda:
sudo install -m 644 <checkout repo>/infra/db-vm/gw/Caddyfile /opt/dompetku/gw/Caddyfile
cd /opt/dompetku
sudo docker compose run --rm --no-deps --entrypoint caddy gw validate --config /etc/caddy/Caddyfile
sudo docker compose restart gw     # memutus sambungan beberapa detik
```

gw menerima `sakuvo.id` dan `dompet.novandafadly.com`; host lain tetap 421 dan `/api/wa/*` tetap 404. Periksa: `curl -s https://dompet.novandafadly.com/api/health` dari VM App masih `ok`.

### 5. Uji nginx baru tanpa memuatnya (VM App)

Melepas symlink dan mengganti berkas tidak mengubah nginx yang sedang berjalan; perubahan baru berlaku saat `reload` di langkah 6.

```bash
# lepas site halaman depan (server_name-nya bentrok dengan dompetku.conf baru); berkasnya tetap di sites-available
sudo rm /etc/nginx/sites-enabled/sakuvo
sudo install -m 644 <checkout repo>/infra/app-vm/nginx/dompetku.conf /etc/nginx/sites-available/dompetku
sudo nginx -t        # wajib "successful" dan tanpa peringatan "conflicting server name"; jangan reload dulu
```

Bila `nginx -t` gagal atau masih ada `conflicting server name` (mis. site lain juga memuat `sakuvo.id`), pulihkan dan berhenti; nginx yang sedang berjalan belum berubah:

```bash
sudo ln -s /etc/nginx/sites-available/sakuvo /etc/nginx/sites-enabled/sakuvo
sudo cp -a /etc/nginx/sites-available/dompetku.sebelum-sakuvo-<tanggal> /etc/nginx/sites-available/dompetku
sudo nginx -t
```

### 6. Ganti alamat web lalu segera muat nginx

Urutannya ketat supaya jendela tanpa layanan pendek.

```bash
# VM DB: ubah tiga nilai di /opt/dompetku/env/web.env
#   BETTER_AUTH_URL=https://sakuvo.id
#   AUTH_RP_ID=sakuvo.id
#   AUTH_EMAIL_FROM=Sakuvo <hello@sakuvo.id>
# SAKUVO_BETA_URL tetap kosong (daftar tunggu dibuka terpisah, docs/ops/sakuvo-beta.md).
cd /opt/dompetku
sudo docker compose --profile web up -d --no-deps --force-recreate web    # env_file dibaca ulang hanya saat dibuat ulang
sudo docker compose --profile web ps web                                  # healthy
```

```bash
# VM App, langsung sesudahnya (dalam satu menit)
sudo systemctl reload nginx
```

Selama beberapa detik antara kedua perintah, Host lama masih diteruskan ke web yang sudah beralamat `sakuvo.id`; aksi formulir dari alamat lama bisa ditolak sesaat. Ini sebabnya nginx dimuat segera.

### 7. Uji

```bash
curl -sI https://sakuvo.id/ | head -5                                   # 200, Strict-Transport-Security ada
curl -s  https://sakuvo.id/api/health                                   # {"status":"ok",...}
curl -sI "https://dompet.novandafadly.com/terima-undangan?t=x&y=1"      # 302, Location: https://sakuvo.id/terima-undangan?t=x&y=1
curl -sI https://www.sakuvo.id/pribadi/beranda                          # 302, Location: https://sakuvo.id/pribadi/beranda
curl -sk --resolve sakuvo.id:443:127.0.0.1 https://sakuvo.id/manifest.webmanifest -o /dev/null -w '%{http_code}\n'   # 200 (dulu 404 di site halaman depan)
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://sakuvo.id/api/wa/webhook -d '{}' # 404
sudo certbot renew --dry-run                                            # kedua sertifikat lulus
```

Lalu di browser:

1. `https://sakuvo.id/` menampilkan halaman Sakuvo (landing), bukan halaman masuk.
2. Masuk dengan kata sandi + kode autentikator. Buat passkey baru (Pengaturan > Keamanan), keluar, masuk dengan passkey.
3. Minta reset kata sandi untuk akun sendiri: email datang dari `Sakuvo <hello@sakuvo.id>` dan tautannya `https://sakuvo.id/lupa-sandi/atur?...`.
4. Catat satu transaksi; kirim satu pesan WhatsApp uji ke bot (webhook OpenWA lewat `wa-proxy` di VM DB, tidak lewat nginx, jadi tidak terpengaruh).
5. Log nginx tetap tanpa query: `sudo tail -n 3 /var/log/nginx/dompetku.access.log` tidak memuat `?t=` atau `token=`.

### 8. Sesudah itu

- Perbarui alamat pemantau uptime ke `https://sakuvo.id/api/health` (alamat lama kini 302; sebagian pemantau tidak mengikuti pengalihan).
- Aplikasi yang dipasang (PWA) di alamat lama: pasang ulang dari `https://sakuvo.id`.
- Beri tahu Farida: masuk ulang, buat passkey baru.

## Cara mundur

Bisa kapan saja sebelum alamat lama dimatikan; tidak ada migrasi DB.

```bash
# VM DB
cd /opt/dompetku
sudo cp -a env/web.env.sebelum-sakuvo-<tanggal> env/web.env
sudo docker compose --profile web up -d --no-deps --force-recreate web
# gw boleh tetap (menerima kedua host); bila ingin kembali penuh:
sudo cp -a gw/Caddyfile.sebelum-sakuvo-<tanggal> gw/Caddyfile && sudo docker compose restart gw
# VM App: kembalikan dompetku.conf lama dan pasang lagi site halaman depan
sudo cp -a /etc/nginx/sites-available/dompetku.sebelum-sakuvo-<tanggal> /etc/nginx/sites-available/dompetku
sudo ln -s /etc/nginx/sites-available/sakuvo /etc/nginx/sites-enabled/sakuvo
sudo nginx -t && sudo systemctl reload nginx
```

Tanpa site `sakuvo` yang dipasang lagi, `sakuvo.id` dan `www.sakuvo.id` tidak punya blok di nginx dan halaman depannya mati; pasang lagi symlink itu pada jalan mundur.

Passkey lama masih tersimpan di DB dan berfungsi lagi begitu `AUTH_RP_ID` kembali; passkey yang dibuat di `sakuvo.id` tersimpan tetapi tidak berlaku di alamat lama. Cookie sesi terikat host, jadi sesi di alamat yang ditinggalkan mati.

## Setelah stabil (paling cepat seminggu)

1. Ganti `return 302` jadi `return 301` pada blok `www.sakuvo.id` dan `dompet.novandafadly.com` di nginx; `nginx -t`, reload. (302 dulu supaya peramban tidak menyimpan pengalihan permanen selama masih bisa mundur.)
2. Hapus passkey lama (RP ID lama) lewat Pengaturan > Keamanan di `sakuvo.id`, satu per satu, sesudah passkey baru terbukti dipakai.
3. Pertahankan blok pengalih `dompet.novandafadly.com` selama email lama masih mungkin dibuka (undangan berlaku 7 hari, reset 30 menit; tautan di kotak masuk orang bisa lebih tua).
4. Catat di `CLAUDE.md` bila alamat lama boleh dilepas dari Caddyfile (sakuvo.id saja).

## Catatan

- Webhook OpenWA memanggil `http://wa-proxy:8081/api/wa/webhook` di jaringan internal, bukan alamat publik, jadi pengalihan alamat lama tidak merusaknya. Permintaan publik ke `/api/wa/*` tetap 404 di gw.
- Aplikasi tidak mengirim email tautan ke alamat lama lagi sesudah langkah 6 (tautan dibuat dari `BETTER_AUTH_URL`).
- Host asing ditolak di gw (421). nginx tidak punya blok `default_server` di berkas ini karena dipakai situs lain. Tes teks: `apps/web/src/server/infra-domain.test.ts`; tes auth: `apps/web/src/server/auth/__int__/domain-sakuvo.int.test.ts`.
