# Runbook: pindah alamat ke sakuvo.id

Alamat utama aplikasi berpindah dari `dompet.novandafadly.com` ke `https://sakuvo.id`. Alamat lama tetap hidup sebagai pengalih (302, jalur dan query tetap), jadi tautan undangan dan reset kata sandi yang sudah terkirim tetap jalan. Semua langkah di bawah dijalankan pemilik di VM; agen tidak menyentuh server atau DNS.

Yang berubah: `BETTER_AUTH_URL`, `AUTH_RP_ID`, `AUTH_EMAIL_FROM` di `web.env`, Caddyfile gw, dan nginx VM App. Yang tidak berubah dengan sengaja (`apps/web/src/components/brand/nama-lama.ts`): nama cookie sesi (`__Host-dompetku.*`), penerbit kode 6 angka (`DompetKu`), dan nama teknis passkey, supaya aplikasi autentikator yang sudah terpasang tidak rancu.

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
```

### 2. DNS (Hostinger, zona `sakuvo.id`)

- `A` `sakuvo.id` dan `A` `www` ke IP VM App (`168.110.202.175`, sama dengan `dompet.novandafadly.com`, `docs/ops/runbook-s1.md`). Tanpa `AAAA`. TTL rendah (300) selama pindah.
- Catatan email (SPF, DKIM, DMARC dari Resend, MX untuk `hello@`) ditambah mengikuti petunjuk Resend dan penyedia kotak masuk; jangan menimpa satu sama lain.
- Verifikasi: `dig +short A sakuvo.id` dan `dig +short A www.sakuvo.id` = IP VM App (juga `dig @8.8.8.8`).

### 3. Terbitkan sertifikat `sakuvo.id` + `www.sakuvo.id` (VM App)

`nginx -t` menolak blok 443 yang sertifikatnya belum ada, jadi pasang dulu berkas sementara yang hanya melayani acme-challenge port 80:

```bash
cd <checkout repo>/infra/app-vm/nginx
sudo install -m 644 sakuvo-acme-sementara.conf /etc/nginx/sites-available/sakuvo-acme-sementara
sudo ln -s /etc/nginx/sites-available/sakuvo-acme-sementara /etc/nginx/sites-enabled/sakuvo-acme-sementara
sudo nginx -t && sudo systemctl reload nginx
sudo certbot certonly --webroot -w /var/www/html -d sakuvo.id -d www.sakuvo.id --non-interactive
sudo certbot certificates        # memuat sakuvo.id (sakuvo.id, www.sakuvo.id) dan dompet.novandafadly.com
```

Satu sertifikat `live/sakuvo.id/` memuat kedua nama. Sertifikat `dompet.novandafadly.com` tetap ada dan tetap diperpanjang (blok port 80 di `dompetku.conf` memuat ketiga nama).

### 4. gw menerima kedua host (VM DB)

```bash
sudo install -m 644 <checkout repo>/infra/db-vm/gw/Caddyfile /opt/dompetku/gw/Caddyfile
cd /opt/dompetku
sudo docker compose run --rm --no-deps --entrypoint caddy gw validate --config /etc/caddy/Caddyfile
sudo docker compose restart gw     # memutus sambungan beberapa detik
```

Sesudahnya gw menerima `sakuvo.id` dan `dompet.novandafadly.com`; host lain tetap 421 dan `/api/wa/*` tetap 404. Periksa: `curl -s https://dompet.novandafadly.com/api/health` dari VM App masih `ok`.

### 5. Uji nginx baru tanpa memuatnya (VM App)

```bash
sudo rm /etc/nginx/sites-enabled/sakuvo-acme-sementara /etc/nginx/sites-available/sakuvo-acme-sementara
sudo install -m 644 <checkout repo>/infra/app-vm/nginx/dompetku.conf /etc/nginx/sites-available/dompetku
sudo nginx -t        # wajib "successful"; jangan reload dulu
```

Bila `nginx -t` gagal, pulihkan salinan langkah 1 (`sudo cp -a .../dompetku.sebelum-sakuvo-<tanggal> /etc/nginx/sites-available/dompetku`) dan berhenti. Nginx yang sedang berjalan belum berubah.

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
curl -s -o /dev/null -w '%{http_code}\n' -H 'Host: contoh.test' -k https://<IP VM App>/   # 421 (host asing)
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
# VM App
sudo cp -a /etc/nginx/sites-available/dompetku.sebelum-sakuvo-<tanggal> /etc/nginx/sites-available/dompetku
sudo nginx -t && sudo systemctl reload nginx
```

Passkey lama masih tersimpan di DB dan berfungsi lagi begitu `AUTH_RP_ID` kembali; passkey yang dibuat di `sakuvo.id` tersimpan tetapi tidak berlaku di alamat lama. Cookie sesi terikat host, jadi sesi di alamat yang ditinggalkan mati.

## Setelah stabil (paling cepat seminggu)

1. Ganti `return 302` jadi `return 301` pada blok `www.sakuvo.id` dan `dompet.novandafadly.com` di nginx; `nginx -t`, reload. (302 dulu supaya peramban tidak menyimpan pengalihan permanen selama masih bisa mundur.)
2. Hapus passkey lama (RP ID lama) lewat Pengaturan > Keamanan di `sakuvo.id`, satu per satu, sesudah passkey baru terbukti dipakai.
3. Pertahankan blok pengalih `dompet.novandafadly.com` selama email lama masih mungkin dibuka (undangan berlaku 7 hari, reset 30 menit; tautan di kotak masuk orang bisa lebih tua).
4. Catat di `CLAUDE.md` bila alamat lama boleh dilepas dari Caddyfile (sakuvo.id saja).

## Catatan

- Webhook OpenWA memanggil `http://wa-proxy:8081/api/wa/webhook` di jaringan internal, bukan alamat publik, jadi pengalihan alamat lama tidak merusaknya. Permintaan publik ke `/api/wa/*` tetap 404 di gw.
- Aplikasi tidak mengirim email tautan ke alamat lama lagi sesudah langkah 6 (tautan dibuat dari `BETTER_AUTH_URL`).
- Host asing ditolak di dua lapis: nginx (blok `default_server` menjawab 421) dan gw (421). Tes teks: `apps/web/src/server/infra-domain.test.ts`; tes auth: `apps/web/src/server/auth/__int__/domain-sakuvo.int.test.ts`.
