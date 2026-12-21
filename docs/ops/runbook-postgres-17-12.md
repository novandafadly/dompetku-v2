# Runbook: naikkan image Postgres VM ke 17.12 (BUG-02)

Dasar: `infra/db-vm/postgres/Dockerfile` sekarang `FROM postgres:17.12-bookworm@sha256:40865bc8…` (digest sama dengan job CI `db`) dan tag image menjadi `dompetku-postgres:17.12-1`. Perubahan di repo **tidak** menyentuh VM: `deploy` memakai salinan `compose.yml` di VM yang disalin pemilik. Jalankan langkah ini sekali, bersama jadwal upgrade OpenWA (satu kali sentuh VM).

Mengapa: sejak 2026-11-12 paket PGDG `postgresql-17-pgtap` menarik pustaka `postgresql-17` 17.12 yang tidak cocok dengan server 17.11 (`plpgsql.so: undefined symbol heap_datum_update_type`). Membangun ulang image VM dari basis 17.11 gagal; basis 17.12 mencocokkan paket. 17.11 ke 17.12 adalah rilis minor: direktori data tidak berubah, tanpa `pg_upgrade`.

## Sebelum mulai

- Backup terakhir sehat: `docker compose exec -T postgres wal-g backup-list` menunjukkan backup < 24 jam, dan uji restore mingguan (`restore-test.sh`, BR5) hijau.
- Tidak sedang ada deploy: pegang kunci yang sama dengan deployer (`flock /run/lock/dompetku-deploy.lock`).

## Langkah

1. Tandai image lama untuk rollback (tidak bergantung pada PGDG/GitHub):

   ```bash
   sudo docker tag dompetku-postgres:17.11-1 dompetku-postgres:17.11-1-pra-17-12
   sudo docker run --rm --entrypoint dpkg-query dompetku-postgres:17.11-1 -W postgresql-17-pgaudit postgresql-17-pgtap   # catat versi
   ```

2. Salin `compose.yml` dan `bin/restore-test.sh` terbaru dari repo ke VM (tag baru `17.12-1`), lalu bangun dan naikkan hanya Postgres:

   ```bash
   cd /opt/dompetku   # ROOT deploy di VM
   sudo flock /run/lock/dompetku-deploy.lock sh -c 'docker compose build postgres && docker compose up -d postgres'
   ```

3. Verifikasi:

   ```bash
   sudo docker compose exec -T postgres gosu postgres psql -X -d dompetku -Atc "select version()"            # PostgreSQL 17.12
   sudo docker compose exec -T postgres gosu postgres psql -X -d dompetku -Atc "select extname, extversion from pg_extension where extname in ('pgaudit','pgtap')"
   sudo docker run --rm --entrypoint dpkg-query dompetku-postgres:17.12-1 -W postgresql-17-pgaudit postgresql-17-pgtap   # bandingkan dengan catatan langkah 1
   curl -fsS https://dompet.novandafadly.com/api/health   # status ok, db ok
   ```

   Lalu jalankan satu `dompetku-dq` dan satu `restore-test.sh` manual; keduanya harus lulus.

## Rollback

Hanya minor, jadi data tetap kompatibel dengan 17.11:

```bash
sudo docker tag dompetku-postgres:17.11-1-pra-17-12 dompetku-postgres:17.11-1
# kembalikan compose.yml dan restore-test.sh ke tag 17.11-1, lalu:
sudo flock /run/lock/dompetku-deploy.lock sh -c 'docker compose up -d --no-build postgres'
```

Hapus tag `17.11-1-pra-17-12` (`docker rmi`) hanya sesudah seminggu stabil (uji restore mingguan hijau pada image baru).
