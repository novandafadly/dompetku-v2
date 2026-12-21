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

4. Pasca-upgrade dari catatan rilis 17.12 ([release-17-12](https://www.postgresql.org/docs/17/release-17-12.html)): indeks GIN, GiST `gist_trgm_ops`, dan btree pada kolom `bpchar` tanpa panjang mungkin perlu `REINDEX`.

   Hasil cek dari repo (2026-12-21): **tidak ada yang kena.** Migrasi `0001`–`0157` hanya membuat indeks btree biasa (107 `CREATE INDEX`); tidak ada `USING gin`/`gist`, `pg_trgm`, kolom `bpchar`/`char(n)`, maupun `CREATE EXTENSION`. Jadi tidak ada `REINDEX` wajib. Migrasi tidak melihat indeks yang dibuat manual di DB produksi, jadi cek sekali di VM:

   ```bash
   sudo docker compose exec -T postgres gosu postgres psql -X -d dompetku -Atc "
     select schemaname||'.'||indexname, indexdef from pg_indexes
     where indexdef ~* 'using (gin|gist)'
        or exists (select 1 from pg_index i join pg_class c on c.oid = i.indexrelid
                   join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
                   where c.relname = pg_indexes.indexname and a.atttypid = 'bpchar'::regtype)"
   ```

   Hasil kosong = selesai. Bila ada baris, jalankan `REINDEX INDEX CONCURRENTLY <nama>;` hanya untuk indeks itu (di luar transaksi, satu per satu).

5. Backup dasar baru dan uji restore sesudah upgrade (supaya titik pulih berikutnya dibuat oleh biner 17.12):

   ```bash
   sudo systemctl start dompetku-backup.service    # bin/backup.sh: wal-g backup-push + ping Healthchecks
   sudo docker compose exec -T postgres wal-g backup-list    # backup baru muncul, < 5 menit
   sudo bin/restore-test.sh                                  # harus lulus
   ```

## Rollback

Hanya minor, jadi data tetap kompatibel dengan 17.11:

```bash
sudo docker tag dompetku-postgres:17.11-1-pra-17-12 dompetku-postgres:17.11-1
# kembalikan compose.yml dan restore-test.sh ke tag 17.11-1, lalu:
sudo flock /run/lock/dompetku-deploy.lock sh -c 'docker compose up -d --no-build postgres'
```

Hapus tag `17.11-1-pra-17-12` (`docker rmi`) hanya sesudah seminggu stabil (uji restore mingguan hijau pada image baru).
