# BSD: Backend & Schema Design DompetKu v2

Status: **disetujui pemilik 2026-10-31** (putaran 2 + jawaban §15). Perubahan berikutnya lewat migrasi expand di sprint fiturnya. Tanggal: 2026-10-31.

Dokumen ini memformalkan model data yang sekarang hidup di `packages/demo-data` (tipe dan selector `balances`, `safeToSpend`, `budgetProgress`, `monthSummary`, `activityFeed`) menjadi skema Postgres 17. Sumber yang mengikat: spec induk `docs/superpowers/specs/2026-10-29-dompetku-v2-design.md` §9.1 dan §9.2, `docs/m0a-keputusan.md`. Riset tim (`docs/team/round1/backend-engineer.md`, `data-engineer.md`, `security.md`, `docs/team/round2/*`) dipakai sebagai bahan; bagian yang belum disahkan ditandai **usulan** atau **Belum diputuskan**. Arsitektur dan NFR ada di `docs/product/TRD.md`.

**Status validasi.** Semua blok SQL di dokumen ini sudah dijalankan berurutan di cluster sekali pakai **PostgreSQL 16** (Postgres 17 tidak tersedia di sandbox), ditambah stub tabel `auth."user"`. Skrip uji perilaku `bsd-check/test.sql` (harness SQL biasa karena pgTAP tidak terpasang; jumlah asersi di `bsd-check/README.md`) lulus: isolasi dua user, idempotensi, pasangan `space_transfer`, saldo negatif termasuk dua koneksi paralel (dblink), kewajiban XOR, undangan dan akun setengah jadi, tagihan, arsip, Sampah, purge, audit, dan tes katalog. DDL tidak memakai fitur yang hanya ada di 17; `ON DELETE SET NULL (kolom)` butuh ≥ 15. Uji ulang di Postgres 17 + pgTAP wajib di CI M0b.

## 1. Keputusan desain

| Topik                | Keputusan                                                                                                                                                                        | Sumber                                            |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| Skema                | `app` (tabel domain, view, helper konteks), `api` (fungsi yang dipanggil server), `private` (helper dan trigger), `jobs` (job worker), `audit` (log audit), `auth` (Better Auth) | spec §5.1, §9.1; round1 security R12              |
| Model uang           | Jurnal `entries` (header) + `entry_lines` (nominal bertanda). Saldo = Σ lines, tidak ada kolom saldo                                                                             | spec §5.1; v1 DESIGN §4 D3-B, D4-A                |
| Nominal              | `bigint` rupiah utuh. Input fungsi dan tabel non-ledger: `amount > 0`. Lines bertanda (`<> 0`), batas `                                                                          | amount                                            | ≤ 10^13` | v1 DESIGN D2; round1 backend §2 |
| Ruang                | `spaces.kind` `personal` (satu per user) atau `shared` (satu per rumah tangga). Setiap tabel domain punya `space_id` dengan FK komposit                                          | spec §5.4                                         |
| Transfer antar ruang | Dua entri `space_transfer`, `link_id` sama, `direction` `out`/`in`, void bersama; deskripsi hanya di kaki ruang Pribadi, kaki ruang Bersama hanya membawa `shared_note`          | spec §9.1; m0a-keputusan T6; keputusan pemilik #9 |
| Isolasi transaksi    | READ COMMITTED untuk semua transaksi tulis, dipaksa di role dan diperiksa di setiap fungsi tulis; penjaga saldo, batas user, dan kewajiban memakai lock eksplisit                | review backend 2026-10-31                         |
| Fee transfer         | `main = −amount`, `fee = −fee` (akun sumber), `counter = +amount`; Σ = −fee                                                                                                      | spec §9.1                                         |
| Idempotensi          | `app.idempotency_keys`, PK `(user_id, client_id)`, simpan `op` + `request_hash`; kunci sama isi beda = `DK410`                                                                   | spec §9.1; round2 backend A6                      |
| Edit                 | Optimistic lock `version`; setiap mutasi menaikkan version dan menulis `entry_history` (juga saat create)                                                                        | round1 backend R6                                 |
| Hapus                | Void (`voided_at`); pulihkan ≤ 90 hari; purge permanen setelah 90 hari dengan `entry_tombstones` tanpa nominal/deskripsi                                                         | spec §9.1                                         |
| Tanggal              | `occurred_on date` = tanggal kalender WIB; `app.today()`/`app.now()`; `current_date` dilarang                                                                                    | spec §9.1                                         |
| Kewajiban            | Satu kewajiban = tagihan ATAU anggaran wajib, tidak pernah keduanya; ditegakkan trigger                                                                                          | m0a-keputusan T6                                  |
| Net worth            | operasional + tabungan; Kas Kantor ditampilkan tetapi dikecualikan                                                                                                               | m0a-keputusan T11                                 |
| Migrasi              | dbmate, maju-saja di produksi, expand/contract, uji N-1                                                                                                                          | spec §9.1                                         |

### 1.1 Logika hitung: SQL atau aplikasi

Dipilih **SQL (fungsi `SECURITY INVOKER`) untuk semua angka uang**: saldo, aman dipakai, ringkasan bulan, progres anggaran, net worth, feed.

- Satu sumber aturan klasifikasi (`app.report_class`) untuk laporan, anggaran, ekspor, AI, net worth (spec §9.1). Di v1 setiap layar punya filter sendiri dan hasilnya salah (audit INT-07/08/09).
- INVOKER berarti RLS tetap berlaku; laporan tidak bisa membaca ruang Pribadi pasangan walau ada bug di TypeScript.
- Tanggal dihitung di DB dengan WIB eksplisit; tidak ada konversi `Date` di Node.
- Aplikasi hanya memformat angka dan menyusun teks (misalnya "Setoran dari Farida" dari `kind`, `direction`, `created_by` + `app.space_roster`).

Selector di `packages/demo-data` tetap dipakai prototipe dan menjadi oracle tes: fixture yang sama harus menghasilkan angka yang sama di selector dan di fungsi SQL, kecuali perbedaan yang disengaja di §2.2.

## 2. Pemetaan dari `packages/demo-data`

### 2.1 Nama

| demo-data                                                | DB                                                                                                          | Catatan                                                           |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `Ruang` `'pribadi' \| 'bersama'`                         | `app.spaces.kind` `'personal' \| 'shared'` + `space_id`                                                     | URL tetap `/pribadi`, `/bersama`; server me-resolve ke `space_id` |
| `Member {id, name, initial}`                             | `auth."user".id` + `app.profiles (display_name, initial, payday_day)`                                       |                                                                   |
| `Account.ruang`, `ownerId`                               | `accounts.space_id`; pemilik diturunkan dari `spaces.owner_user_id`                                         | `ownerId` dihapus                                                 |
| `Account.walletType`, `openedOn`, `pocket`               | `wallet_type`, `opened_on`, `pocket`                                                                        |                                                                   |
| `Category.parentId`, `type`, `icon`                      | `parent_id`, `type`, `icon` (nama Phosphor)                                                                 | maksimal 2 level                                                  |
| `Entry.amount` (selalu positif) + `kind`                 | `entry_lines.amount` bertanda per `role`                                                                    | input `p_amount > 0`                                              |
| `Entry.accountId`, `counterAccountId`                    | line `main`, line `counter`                                                                                 |                                                                   |
| `Entry.occurredOn`, `createdAt`, `createdBy`, `voidedAt` | `occurred_on`, `created_at`, `created_by`, `voided_at` (+ `voided_by`)                                      |                                                                   |
| `Entry.linkId`, `direction`, `sharedNote`                | `link_id`, `direction`, `shared_note`                                                                       |                                                                   |
| `Entry.clientId`                                         | `app.idempotency_keys.client_id`                                                                            | bukan kolom entri; satu operasi bisa membuat 2 entri              |
| `Entry.reimbursable`                                     | `reimbursable`                                                                                              | hanya pengeluaran ruang Pribadi                                   |
| `Bill {name, amount, dueOn, posted}`                     | `app.bills` (aturan) + `app.bill_occurrences` (jatuh tempo); view `app.bill_schedule` memberi bentuk `Bill` | `posted` diturunkan: entri tertaut ada dan hidup                  |
| `Budget {ruang, categoryId, month, amount, wajib}`       | `app.budgets` dengan nama kolom sama                                                                        | hanya kategori induk                                              |
| `noSpendDays`                                            | `app.no_spend_days`                                                                                         |                                                                   |
| `Activity`                                               | `api.activity_feed` dari `entry_history`                                                                    | teks disusun di aplikasi                                          |
| `kind` baru                                              | `adjustment` (cocokkan saldo), `reimbursement` (penggantian talangan)                                       | belum ada di demo                                                 |

### 2.2 Perbedaan perilaku yang disengaja

1. **Pengeluaran talangan** (`reimbursable`) dan **pengeluaran di dompet kantor** tidak masuk "pengeluaran" maupun realisasi anggaran (kelas `x_talangan`, `x_kantor`). Selector demo menghitung talangan sebagai pengeluaran dan menghitung kantor dalam realisasi anggaran. Mengikuti keputusan pemilik v1 DESIGN §12-5 dan audit INT-08/09. Selector demo perlu diselaraskan. Talangan yang tidak pernah diganti diubah lewat alur "Tidak diganti" (`api.update_entry` dengan `p_reimbursable => false`), sehingga menjadi pengeluaran biasa; daftar talangan terbuka adalah fungsi baca M1 (§9, belum ditulis).
2. **Biaya transfer** masuk pengeluaran (`expense_fee`), kecuali fee yang dibayar dari dompet kantor: fee itu kelas `x_kantor` dan masuk `kantor_keluar` (keputusan pemilik #7). Fee tidak berkategori, sehingga tidak mengurangi anggaran mana pun (`budget_progress` hanya menjumlah kelas `expense`). Demo belum punya fee.
3. **`month_summary`**: `transfer` dihitung per entri (Σ |line `main`| entri `transfer` dan `space_transfer`), tanpa melihat jenis dompet; sama dengan selector `monthSummary`, termasuk transfer dari dan ke dompet kantor. Bedanya hanya di kantor: demo memberi satu angka `kantor` (|masuk| + |keluar|), DB memecahnya menjadi `kantor_masuk` dan `kantor_keluar` agar angkanya bermakna.
4. **Arsip dompet** hanya boleh bila saldo 0 (`api.archive_account`, keputusan pemilik #8). Karena itu "aman dipakai" dan net worth selalu memakai himpunan dompet yang sama: dompet terarsip bersaldo 0 tidak mengubah keduanya. Demo belum punya arsip.
5. **`api.activity_feed`** menampilkan kaki `out` di Bersama (demo melewatinya), peristiwa `update`/`void`/`restore` (demo hanya `create`), dan entri yang sudah dibatalkan tetap terlihat lewat riwayatnya. Ketiganya masuk tes oracle.
6. **Tagihan rutin** dengan `starts_on` sebelum bulan tagihan dibuat: bulan-bulan sebelumnya tidak dimaterialisasi, hanya bulan berjalan dan sesudahnya (keputusan pemilik #6). Tagihan terarsip tidak dihitung di "aman dipakai"; `api.archive_bill` melewati semua kemunculan terbuka.
7. **Transfer antar ruang**: deskripsi hanya disimpan di kaki ruang Pribadi, ke arah mana pun. Saat mengambil uang Bersama ke Pribadi, Bersama hanya melihat "Diambil oleh ..." plus `shared_note` bila diisi (keputusan pemilik #9).

## 3. Role

Spec §9.1 menetapkan lima role. `dompetku_monitor` adalah tambahan usulan (round1 devops §6) untuk `postgres_exporter`.

| Role               | Login | BYPASSRLS | Hak                                                                                     | Dipakai oleh                                                          |
| ------------------ | ----- | --------- | --------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `dompetku_owner`   | ya    | ya        | pemilik semua skema dan tabel; DDL                                                      | container `migrate` (dbmate), CLI admin. Tidak di-mount ke web/worker |
| `dompetku_api`     | tidak | tidak     | pemilik fungsi tulis `api.*` (DEFINER); DML ledger dibatasi policy `TO dompetku_api`    | dipakai lewat fungsi saja                                             |
| `dompetku_web`     | ya    | tidak     | `SELECT` tabel domain (RLS), `EXECUTE api.*`, R/W skema `auth`, `INSERT product_events` | web                                                                   |
| `dompetku_worker`  | ya    | tidak     | `EXECUTE jobs.*`, R/W `jobs.job_runs`; tanpa akses tabel domain dan `auth`              | worker                                                                |
| `dompetku_auditor` | tidak | ya        | `SELECT` tabel `app`; pemilik `private.dq_run()`                                        | lewat `jobs.dq_reconcile()`                                           |
| `dompetku_monitor` | ya    | tidak     | `pg_monitor`                                                                            | `postgres_exporter` (usulan)                                          |

`pg_monitor` memuat `pg_read_all_stats`, sehingga `dompetku_monitor` melihat teks query semua sesi. Ini aman selama semua query berparameter: lint `sql.raw` berlaku untuk `apps/**` dan worker, dan `log_parameter_max_length=0` mencegah nilai parameter masuk log.

**Isolasi transaksi.** Semua transaksi tulis berjalan di READ COMMITTED. Penjaga saldo negatif, batas 2 user, dan kewajiban XOR hanya benar di tingkat ini: statement sesudah lock mengambil snapshot baru, sehingga transaksi kedua melihat baris yang sudah di-commit transaksi pertama. Di REPEATABLE READ, dua pengeluaran paralel bisa sama-sama lolos (terbukti di review backend: saldo 100, dua pengeluaran 80, saldo akhir −60). Tiga lapis penegakan:

1. `default_transaction_isolation = 'read committed'` di role `dompetku_web` dan `dompetku_worker` (blok di bawah).
2. `private.require_read_committed()` dipanggil `private.require_user()` (jadi oleh setiap fungsi `api.*` tulis), `private.provision_user`, trigger penerimaan user, dan `api.decline_invitation`. Tingkat lain = `DK500 isolation_not_read_committed`.
3. Lint melarang `SET TRANSACTION ISOLATION` dan opsi `isolationLevel` Kysely di `apps/**`; `withUser` tidak menerima parameter isolasi.

Lock eksplisit yang diandalkan: akun `for no key update` urut id (saldo), advisory lock `dompetku.user_cap` (batas user), advisory lock `dompetku.obligation:<space>` (XOR). Karena itu retry `40001` di Node hanya menangani kasus serialisasi yang tidak diharapkan; `40P01` (deadlock) tetap diulang.

Backup: WAL-G berjalan di container Postgres sebagai superuser lokal lewat socket Unix, bukan role jaringan. Uji restore memakai superuser container sekali pakai, bukan role produksi (round2 backend A3).

Role dan database dibuat sekali oleh superuser lewat runbook M0b (objek tingkat cluster, di luar dbmate):

```sql
-- Dijalankan sekali oleh superuser container (runbook M0b), bukan oleh dbmate.
-- Password diisi lewat \password dari secret file, tidak pernah ditulis di repo.
create role dompetku_owner   login    nosuperuser nocreatedb nocreaterole bypassrls;
create role dompetku_api     nologin  nosuperuser nobypassrls;
create role dompetku_web     login    nosuperuser nobypassrls;
create role dompetku_worker  login    nosuperuser nobypassrls;
create role dompetku_auditor nologin  nosuperuser bypassrls;
create role dompetku_monitor login    nosuperuser nobypassrls in role pg_monitor;

-- owner harus bisa SET ROLE ke api/auditor agar bisa ALTER ... OWNER TO.
grant dompetku_api, dompetku_auditor to dompetku_owner;

create database dompetku owner dompetku_owner;
revoke all on database dompetku from public;
grant connect on database dompetku to dompetku_web, dompetku_worker, dompetku_monitor;
alter database dompetku set timezone = 'UTC';

-- Timeout per role (angka dari round2/backend-engineer §2.4). Worker 60 s untuk purge dan dq_run
-- pada data besar; diukur di job CI kinerja.
alter role dompetku_web    set statement_timeout = '5s';
alter role dompetku_web    set lock_timeout = '3s';
alter role dompetku_web    set idle_in_transaction_session_timeout = '15s';
alter role dompetku_worker set statement_timeout = '60s';
alter role dompetku_worker set lock_timeout = '3s';
alter role dompetku_worker set idle_in_transaction_session_timeout = '15s';

-- Isolasi wajib READ COMMITTED (lihat atas); fungsi tulis juga memeriksanya.
alter role dompetku_web    set default_transaction_isolation = 'read committed';
alter role dompetku_worker set default_transaction_isolation = 'read committed';
```

## 4. Skema, konteks request, dan waktu

`withUser` menjalankan `select set_config('app.user_id', $1, true)` di awal setiap transaksi. `true` = lokal transaksi, sehingga koneksi pool berikutnya kembali kosong dan `app.current_user_id()` = NULL (fail-closed, semua policy false). `SET` sesi dan `set_config(..., false)` dilarang lint (spec §9.1).

Batas kepercayaan: role web bisa mengisi `app.user_id` sembarang. RLS melindungi dari bug aplikasi (lupa `WHERE`, salah id), bukan dari SQL injection. Karena itu `sql.raw` dilarang (round1 backend R4, security R5).

```sql
-- migrate:up
-- Dijalankan dbmate sebagai dompetku_owner. Semua objek milik dompetku_owner kecuali disebut lain.
revoke all on schema public from public;

create schema app;      -- tabel domain, view, helper konteks
create schema api;      -- fungsi yang dipanggil server (tulis = DEFINER, baca = INVOKER)
create schema private;  -- helper dan fungsi trigger; tanpa EXECUTE untuk role login
create schema jobs;     -- fungsi job worker
create schema audit;    -- log audit append-only
create schema auth;     -- tabel Better Auth (dibuat migrasi Better Auth, lihat §5)

alter default privileges for role dompetku_owner revoke execute on functions from public;
alter default privileges for role dompetku_api   revoke execute on functions from public;
alter default privileges for role dompetku_owner revoke all on tables from public;

grant usage on schema app     to dompetku_web, dompetku_worker, dompetku_api, dompetku_auditor;
grant usage on schema api     to dompetku_web, dompetku_api;  -- api: fungsi api.* memanggil api.* lain
grant usage on schema private to dompetku_api, dompetku_auditor;
grant usage on schema jobs    to dompetku_worker;
grant usage on schema audit   to dompetku_web, dompetku_worker;
grant usage on schema auth    to dompetku_web;

-- Penanda lingkungan. Hanya owner yang menulis; tes katalog di prod memastikan env = 'prod'.
create table app.settings (
  key   text primary key check (key ~ '^[a-z_]{1,40}$'),
  value text not null check (length(value) <= 200)
);
insert into app.settings (key, value) values ('env', 'prod');
-- 'owner_email' (email akun pertama, dari env AUTH_OWNER_EMAIL) diisi runbook M0b, bukan migrasi.
grant select on app.settings to dompetku_web, dompetku_worker, dompetku_api, dompetku_auditor;

-- Penjaga isolasi (lihat §3). Dipanggil require_user, provision_user, trigger penerimaan user.
create function private.require_read_committed() returns void
language plpgsql stable set search_path = '' as $$
begin
  if pg_catalog.current_setting('transaction_isolation') <> 'read committed' then
    raise exception using errcode = 'DK500', message = 'isolation_not_read_committed';
  end if;
end $$;
grant execute on function private.require_read_committed() to dompetku_api;

create function app.current_user_id() returns uuid
language sql stable parallel safe set search_path = '' as $$
  select nullif(pg_catalog.current_setting('app.user_id', true), '')::uuid
$$;

-- Jam yang bisa diganti hanya di dev/test (spec §9.1, round2 A7).
create function app.now() returns timestamptz
language sql stable set search_path = '' as $$
  select case
    when (select s.value from app.settings s where s.key = 'env') in ('dev', 'test')
         and nullif(pg_catalog.current_setting('app.now_override', true), '') is not null
      then pg_catalog.current_setting('app.now_override', true)::timestamptz
    else pg_catalog.now()
  end
$$;

-- Tanggal kalender WIB. Satu-satunya sumber "hari ini" di SQL.
create function app.today() returns date
language sql stable set search_path = '' as $$
  select (app.now() at time zone 'Asia/Jakarta')::date
$$;

grant execute on function app.current_user_id(), app.now(), app.today()
  to dompetku_web, dompetku_worker, dompetku_api, dompetku_auditor;
```

## 5. Auth (Better Auth)

- Tabel Better Auth (`user`, `session`, `account`, `verification`, plus plugin passkey dan two-factor) dibuat oleh generator migrasi Better Auth, disimpan sebagai file dbmate, di skema `auth`, di luar RLS, hanya bisa diakses `dompetku_web` (spec §9.1).
- Generator Better Auth menulis kolom id bertipe `text`. File migrasi yang disimpan diubah tangan: semua kolom id dan FK user menjadi `uuid`; `generateId` di konfigurasi menghasilkan UUID (round2 backend §2.1). Diff `schema.sql` di CI menangkap bila generator dijalankan ulang tanpa koreksi ini.
- Better Auth memakai pool `pg` tersendiri dengan `options=-c search_path=auth` (role `dompetku_web`), sehingga tabelnya selalu di skema `auth`. Pool domain tidak memakai `search_path` itu; query domain selalu memakai nama berskema.
- Hak `dompetku_web` atas tabel `auth` diberikan lewat `alter default privileges`, jadi berlaku juga untuk tabel plugin yang ditambah migrasi berikutnya.
- Field sesi tambahan `amr` diisi hook dan dibaca `requireUser` dari baris sesi DB (bukan cookie cache). Nilai: `passkey`, `password+totp` (sesi penuh); `password` = keadaan **enrolling** (sesudah `/buat-akun`, sebelum faktor kuat terdaftar) yang hanya boleh membuka `/amankan`; `recovery` = masuk dengan kode pemulihan, hanya boleh membuka `/amankan` untuk mendaftarkan faktor baru, mencabut sesi lain, menulis audit `recovery_code_used`, dan mengirim email pemberitahuan. Detail di TRD §3.4.
- **Kode pemulihan untuk semua akun**, termasuk akun yang hanya memakai passkey (keputusan pemilik #1). Kode cadangan bawaan plugin two-factor Better Auth terikat ke TOTP dan disimpan terenkripsi, jadi tidak dipakai. Tabel sendiri `auth.recovery_codes`: 10 kode per user, hash argon2id dihitung di Node, sekali pakai (`used_at`). Akun belum dianggap aman (dan undangan belum terpakai) sebelum kode pemulihan dibuat.
- FK dari tabel domain ke `auth."user"` memakai `on delete restrict`: menghapus akun auth tidak boleh menghapus ledger. Pengecualian satu-satunya: akun setengah jadi (belum punya profil) dihapus `jobs.purge_unfinished_users` setelah 72 jam.

**Pendaftaran** (keputusan pemilik #2, #3, #5). Trigger `BEFORE INSERT` di `auth."user"` menegakkan aturan pendaftaran tertutup di DB, di bawah advisory lock `dompetku.user_cap`:

- Batas 2 user dihitung dari user yang sudah diprovisikan (punya baris `app.profiles`). Akun setengah jadi tidak memakan kuota.
- Sebelum rumah tangga ada, hanya email `app.settings.owner_email` (dari env `AUTH_OWNER_EMAIL`) yang boleh mendaftar.
- Sesudahnya, email baru wajib cocok dengan undangan terbuka yang belum kedaluwarsa. Undangan dikirim lewat email (Resend) ke alamat itu, sehingga membuka tautan membuktikan kepemilikan kotak masuk; hook Better Auth mengisi `emailVerified = true` saat user dibuat dari tautan undangan yang sah.
- Undangan baru ditandai terpakai di `api.accept_invitation`, setelah akun diamankan (faktor kuat dan kode pemulihan terdaftar), bukan saat user dibuat.

Tabel kode pemulihan, trigger pendaftaran, dan hak skema `auth` (dipasang setelah migrasi Better Auth membuat `auth."user"`):

Untuk validasi, stub berikut dipakai sebagai pengganti tabel Better Auth (tidak masuk migrasi):

```sql
-- HANYA UNTUK VALIDASI: bentuk minimal tabel Better Auth "user" (id uuid).
create table auth."user" (
  id              uuid primary key,
  name            text not null,
  email           text not null unique,
  "emailVerified" boolean not null default false,
  image           text,
  "createdAt"     timestamptz not null default now(),
  "updatedAt"     timestamptz not null default now()
);
```

```sql
-- migrate:up
-- Kode pemulihan untuk semua akun (keputusan pemilik #1). Hash argon2id dari Node.
create table auth.recovery_codes (
  user_id    uuid not null references auth."user" (id) on delete cascade,
  code_hash  text not null check (code_hash like '$argon2id$%' and length(code_hash) <= 200),
  created_at timestamptz not null default now(),
  used_at    timestamptz,
  primary key (user_id, code_hash)
);

-- Pendaftaran tertutup + batas keras 2 user (spec §9.2, keputusan pemilik #2, #3, #5).
-- Batas dihitung dari user yang sudah diprovisikan (punya profil); akun setengah jadi tidak dihitung.
-- app.* belum ada saat blok ini dijalankan; fungsi plpgsql baru di-resolve saat dipanggil.
create function private.tg_user_admission() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_email text := lower(btrim(new.email));
begin
  perform private.require_read_committed();
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('dompetku.user_cap'));
  if (select count(*) from app.profiles) >= 2 then
    raise exception using errcode = 'DK422', message = 'user_limit';
  end if;
  if not exists (select 1 from app.households) then
    if not exists (select 1 from app.settings s where s.key = 'owner_email' and s.value = v_email) then
      raise exception using errcode = 'DK422', message = 'signup_closed';
    end if;
  elsif not exists (
      select 1 from app.invitations i
      where i.email = v_email and i.used_at is null and i.revoked_at is null
        and i.expires_at > app.now()) then
    raise exception using errcode = 'DK422', message = 'signup_closed';
  end if;
  return new;
end $$;

create trigger user_admission before insert on auth."user"
  for each row execute function private.tg_user_admission();

grant select, insert, update, delete on all tables in schema auth to dompetku_web;
alter default privileges for role dompetku_owner in schema auth
  grant select, insert, update, delete on tables to dompetku_web;
```

## 6. Tabel

Aturan yang ditegakkan secara deklaratif (tanpa trigger):

- **FK komposit `(space_id, x_id)`**: line, kategori, akun, tagihan, dan anggaran tidak bisa menunjuk baris ruang lain.
- **Kantor hanya di Pribadi**: `accounts.space_kind` + FK `(space_id, space_kind) → spaces(id, kind)` + CHECK.
- **Tipe kategori = jenis entri**: kolom generated `entries.category_type` ikut FK `(space_id, category_id, category_type)`.
- **Anggaran hanya pada kategori induk pengeluaran**: FK ke `(space_id, id, type, is_root)`.
- **Privasi transfer antar ruang**: `CHECK (kind <> 'space_transfer' or space_kind = 'personal' or description is null)`; `shared_note` hanya di kaki ruang Bersama (keputusan pemilik #9).
- **Indeks pendukung FK**: setiap FK punya indeks non-parsial yang kolom terdepannya sama dengan kolom FK (tes katalog #7).
- **Satu rumah tangga, satu ruang Bersama, satu ruang Pribadi per user**: indeks unik parsial.
- **Undangan**: `token_hash` 32 byte (SHA-256), `expires_at = created_at + 72 jam`, satu undangan terbuka per rumah tangga, sekali pakai, alasan pencabutan (`revoked`, `declined`, `resent`, `expired`).
- **Audit dan metrik produk**: nama event daftar tertutup; `audit.events.meta` hanya kunci yang diizinkan, nilai skalar, maksimal 1 kB; `product_events` tanpa kolom nominal atau deskripsi.

```sql
-- migrate:up
create type app.space_kind      as enum ('personal', 'shared');
create type app.member_role     as enum ('owner', 'member');
create type app.pocket          as enum ('operasional', 'tabungan', 'kantor');
create type app.wallet_type     as enum ('cash', 'bank', 'ewallet');
create type app.category_type   as enum ('income', 'expense');
create type app.entry_kind      as enum ('income', 'expense', 'transfer', 'space_transfer',
                                         'opening_balance', 'adjustment', 'reimbursement');
create type app.line_role       as enum ('main', 'counter', 'fee');
create type app.entry_direction as enum ('out', 'in');
create type app.history_op      as enum ('create', 'update', 'void', 'restore');

-- ===== Rumah tangga, ruang, anggota =====
create table app.households (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (length(btrim(name)) between 1 and 60),
  created_at timestamptz not null default now()
);
create unique index households_singleton on app.households ((true));

create table app.spaces (
  id            uuid primary key default gen_random_uuid(),
  household_id  uuid not null references app.households on delete restrict,
  kind          app.space_kind not null,
  owner_user_id uuid references auth."user" (id) on delete restrict,
  created_at    timestamptz not null default now(),
  unique (id, kind),
  check ((kind = 'personal') = (owner_user_id is not null))
);
create unique index spaces_one_shared   on app.spaces (household_id)  where kind = 'shared';
create unique index spaces_one_personal on app.spaces (owner_user_id) where kind = 'personal';
create index on app.spaces (household_id);
create index on app.spaces (owner_user_id);

create table app.space_members (
  space_id  uuid not null references app.spaces on delete restrict,
  user_id   uuid not null references auth."user" (id) on delete restrict,
  role      app.member_role not null default 'member',
  joined_at timestamptz not null default now(),
  primary key (space_id, user_id)
);
create index on app.space_members (user_id);

create table app.profiles (
  user_id      uuid primary key references auth."user" (id) on delete restrict,
  display_name text not null check (length(btrim(display_name)) between 1 and 40),
  initial      text not null check (length(initial) between 1 and 2),
  payday_day   smallint check (payday_day between 1 and 31),
  updated_at   timestamptz not null default now()
);

-- ===== Dompet =====
create table app.accounts (
  id          uuid primary key default gen_random_uuid(),
  space_id    uuid not null,
  space_kind  app.space_kind not null,
  name        text not null check (length(btrim(name)) between 1 and 60),
  pocket      app.pocket not null,
  wallet_type app.wallet_type not null,
  opened_on   date not null check (opened_on >= date '2000-01-01'),
  archived_at timestamptz,
  sort_order  int not null default 0,
  created_by  uuid not null references auth."user" (id) on delete restrict,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (space_id, id),
  foreign key (space_id, space_kind) references app.spaces (id, kind) on delete restrict,
  check (pocket <> 'kantor' or space_kind = 'personal')
);
create index on app.accounts (space_id, space_kind);
create index on app.accounts (created_by);

-- ===== Kategori (2 level, tipe anak = tipe induk) =====
create table app.categories (
  id          uuid primary key default gen_random_uuid(),
  space_id    uuid not null references app.spaces on delete restrict,
  parent_id   uuid,
  type        app.category_type not null,
  is_root     boolean generated always as (parent_id is null) stored,
  name        text not null check (length(btrim(name)) between 1 and 40),
  icon        text not null check (icon ~ '^[A-Z][A-Za-z0-9]{0,39}$'),
  is_system   boolean not null default false,
  archived_at timestamptz,
  sort_order  int not null default 0,
  created_at  timestamptz not null default now(),
  unique (space_id, id),
  unique (space_id, id, type),
  unique (space_id, id, type, is_root),
  foreign key (space_id, parent_id, type) references app.categories (space_id, id, type),
  check (parent_id is distinct from id)
);
create unique index categories_name_unique on app.categories
  (space_id, type, coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name))
  where archived_at is null;
create index on app.categories (space_id, parent_id, type);

-- ===== Jurnal =====
create table app.entries (
  id                  uuid primary key default gen_random_uuid(),
  space_id            uuid not null,
  space_kind          app.space_kind not null,
  kind                app.entry_kind not null,
  occurred_on         date not null check (occurred_on >= date '2000-01-01'),
  description         text check (length(description) between 1 and 200),
  category_id         uuid,
  category_type       app.category_type generated always as (
                        case kind when 'income'  then 'income'::app.category_type
                                  when 'expense' then 'expense'::app.category_type end) stored,
  reimbursable        boolean not null default false,
  reimburses_entry_id uuid,
  link_id             uuid,
  direction           app.entry_direction,
  shared_note         text check (length(shared_note) between 1 and 200),
  version             int not null default 1 check (version >= 1),
  voided_at           timestamptz,
  voided_by           uuid references auth."user" (id) on delete restrict,
  created_by          uuid not null references auth."user" (id) on delete restrict,
  created_at          timestamptz not null default now(),
  updated_by          uuid not null references auth."user" (id) on delete restrict,
  updated_at          timestamptz not null default now(),
  unique (space_id, id),
  foreign key (space_id, space_kind) references app.spaces (id, kind) on delete restrict,
  foreign key (space_id, category_id, category_type)
    references app.categories (space_id, id, type) on delete restrict,
  foreign key (space_id, reimburses_entry_id) references app.entries (space_id, id) on delete restrict,
  check (category_id is null or kind in ('income', 'expense')),
  check (not reimbursable or (kind = 'expense' and space_kind = 'personal')),
  check ((kind = 'reimbursement') = (reimburses_entry_id is not null)),
  check (kind <> 'reimbursement' or space_kind = 'personal'),
  check ((kind = 'space_transfer') = (link_id is not null)),
  check ((kind = 'space_transfer') = (direction is not null)),
  -- Deskripsi transfer antar ruang hanya di kaki Pribadi; Bersama hanya membawa shared_note.
  check (kind <> 'space_transfer' or space_kind = 'personal' or description is null),
  check (shared_note is null or (kind = 'space_transfer' and space_kind = 'shared')),
  check ((voided_at is null) = (voided_by is null))
);
create unique index entries_link_space on app.entries (link_id, space_id) where link_id is not null;
create index entries_list on app.entries (space_id, occurred_on desc, created_at desc, id desc)
  where voided_at is null;
create index on app.entries (space_id, category_id, category_type);
create index on app.entries (space_id, reimburses_entry_id);
create index on app.entries (space_id, space_kind);
create index on app.entries (voided_at) where voided_at is not null;
create index on app.entries (created_by);
create index on app.entries (updated_by);
create index on app.entries (voided_by);

create table app.entry_lines (
  entry_id   uuid not null,
  space_id   uuid not null,
  role       app.line_role not null,
  account_id uuid not null,
  amount     bigint not null
             check (amount <> 0 and amount between -10000000000000 and 10000000000000),
  primary key (entry_id, role),
  foreign key (space_id, entry_id)   references app.entries  (space_id, id) on delete cascade,
  foreign key (space_id, account_id) references app.accounts (space_id, id) on delete restrict
);
create index entry_lines_balance on app.entry_lines (account_id) include (amount, entry_id);
create index entry_lines_space   on app.entry_lines (space_id, entry_id);
create index on app.entry_lines (space_id, account_id);

create table app.entry_history (
  entry_id   uuid not null,
  space_id   uuid not null,
  version    int not null check (version >= 1),
  op         app.history_op not null,
  snapshot   jsonb not null,                          -- entri + lines SESUDAH op
  changed_by uuid not null references auth."user" (id) on delete restrict,
  via        text not null default 'web' check (via in ('web', 'job', 'cli')),
  changed_at timestamptz not null default now(),
  primary key (entry_id, version),
  foreign key (space_id, entry_id) references app.entries (space_id, id) on delete cascade
);
create index on app.entry_history (space_id, changed_at desc);
create index on app.entry_history (space_id, entry_id);
create index on app.entry_history (changed_by);

-- Jejak entri yang dipurge: tanpa nominal, tanpa deskripsi, tanpa FK (spec §9.1).
create table app.entry_tombstones (
  entry_id    uuid primary key,
  link_id     uuid,
  space_id    uuid not null,
  kind        app.entry_kind not null,
  occurred_on date not null,
  voided_at   timestamptz not null,
  voided_by   uuid not null,
  purged_at   timestamptz not null default now()
);
create index on app.entry_tombstones (space_id, purged_at);

create table app.idempotency_keys (
  user_id      uuid not null references auth."user" (id) on delete restrict,
  client_id    uuid not null,
  op           text not null check (op ~ '^[a-z_]{1,40}$'),
  request_hash bytea not null check (length(request_hash) = 32),
  result       jsonb,
  created_at   timestamptz not null default now(),
  primary key (user_id, client_id)
);
create index on app.idempotency_keys (created_at);

-- ===== Tagihan rutin =====
create table app.bills (
  id            uuid primary key default gen_random_uuid(),
  space_id      uuid not null,
  name          text not null check (length(btrim(name)) between 1 and 60),
  amount        bigint not null check (amount > 0 and amount <= 10000000000000),
  category_id   uuid not null,
  category_type app.category_type not null default 'expense' check (category_type = 'expense'),
  account_id    uuid,                                     -- dompet bayar default
  day_of_month  smallint not null check (day_of_month between 1 and 31),
  starts_on     date not null,
  ends_on       date,
  archived_at   timestamptz,
  created_by    uuid not null references auth."user" (id) on delete restrict,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (space_id, id),
  foreign key (space_id, category_id, category_type)
    references app.categories (space_id, id, type) on delete restrict,
  foreign key (space_id, account_id) references app.accounts (space_id, id) on delete restrict,
  check (ends_on is null or ends_on >= starts_on)
);
create index on app.bills (space_id, category_id, category_type);
create index on app.bills (space_id, account_id);
create index on app.bills (created_by);

create table app.bill_occurrences (
  id         uuid primary key default gen_random_uuid(),
  space_id   uuid not null,
  bill_id    uuid not null,
  due_on     date not null,
  amount     bigint not null check (amount > 0 and amount <= 10000000000000),
  entry_id   uuid,                                       -- terbayar = entri ini hidup
  skipped_at timestamptz,
  unique (bill_id, due_on),
  foreign key (space_id, bill_id)  references app.bills   (space_id, id) on delete restrict,
  foreign key (space_id, entry_id) references app.entries (space_id, id) on delete set null (entry_id),
  check (entry_id is null or skipped_at is null)
);
create index on app.bill_occurrences (space_id, due_on);
create index on app.bill_occurrences (space_id, bill_id);
create index on app.bill_occurrences (space_id, entry_id);

-- ===== Anggaran (hanya kategori induk pengeluaran) =====
create table app.budgets (
  space_id         uuid not null,
  category_id      uuid not null,
  category_type    app.category_type not null default 'expense' check (category_type = 'expense'),
  category_is_root boolean not null default true check (category_is_root),
  month            date not null check (extract(day from month) = 1),
  amount           bigint not null check (amount > 0 and amount <= 10000000000000),
  wajib            boolean not null default false,
  updated_by       uuid not null references auth."user" (id) on delete restrict,
  updated_at       timestamptz not null default now(),
  primary key (space_id, category_id, month),
  foreign key (space_id, category_id, category_type, category_is_root)
    references app.categories (space_id, id, type, is_root) on delete restrict
);
create index on app.budgets (space_id, month) where wajib;
create index on app.budgets (space_id, category_id, category_type, category_is_root);
create index on app.budgets (updated_by);

create table app.no_spend_days (
  space_id  uuid not null references app.spaces on delete restrict,
  on_date   date not null,
  marked_by uuid not null references auth."user" (id) on delete restrict,
  marked_at timestamptz not null default now(),
  primary key (space_id, on_date)
);
create index on app.no_spend_days (marked_by);

-- ===== Undangan =====
create table app.invitations (
  id           uuid primary key default gen_random_uuid(),
  household_id uuid not null references app.households on delete restrict,
  email        text not null check (email = lower(btrim(email))
                                    and length(email) between 3 and 254
                                    and position('@' in email) > 1),
  token_hash   bytea not null unique check (length(token_hash) = 32),
  created_by   uuid not null references auth."user" (id) on delete restrict,
  created_at   timestamptz not null default now(),
  expires_at   timestamptz not null,
  revoked_at   timestamptz,
  revoke_reason text check (revoke_reason in ('revoked', 'declined', 'resent', 'expired')),
  used_at      timestamptz,
  used_by      uuid references auth."user" (id) on delete restrict,
  check (expires_at = created_at + interval '72 hours'),
  check ((revoked_at is null) = (revoke_reason is null)),
  check ((used_at is null) = (used_by is null)),
  check (used_at is null or revoked_at is null)
);
create unique index invitations_one_open on app.invitations (household_id)
  where used_at is null and revoked_at is null;
create index on app.invitations (household_id);
create index on app.invitations (email) where used_at is null and revoked_at is null;
create index on app.invitations (created_by);
create index on app.invitations (used_by);

-- ===== Metrik produk (tanpa nominal/deskripsi; keputusan pemilik #15) =====
-- Satu sesi Catat = flow_id sama. catat_disimpan/catat_batal membawa jumlah ketukan dan durasi,
-- sehingga median waktu catat dan porsi catatan <= 3 ketukan bisa dihitung tanpa nominal.
create table app.product_events (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references auth."user" (id) on delete restrict,
  space_kind  app.space_kind,
  event       text not null check (event in ('catat_dibuka', 'catat_disimpan', 'catat_batal',
                                             'tanpa_pengeluaran')),
  flow_id     uuid,
  taps        smallint check (taps between 0 and 100),
  duration_ms int check (duration_ms between 0 and 3600000),
  at          timestamptz not null default now(),
  check (event not in ('catat_disimpan', 'catat_batal')
         or (flow_id is not null and taps is not null and duration_ms is not null))
);
create index on app.product_events (user_id, at);

-- ===== Audit & job =====
create table audit.events (
  id         bigint generated always as identity primary key,
  at         timestamptz not null default now(),
  user_id    uuid,
  event      text not null check (event in (
               'login_success', 'login_failed', 'logout', 'step_up',
               'password_reset_requested', 'password_reset_done',
               'factor_added', 'factor_removed', 'recovery_code_used', 'recovery_codes_regenerated',
               'session_revoked', 'invitation_created', 'invitation_revoked', 'invitation_declined',
               'invitation_accepted', 'space_member_change', 'unfinished_user_purged',
               'export', 'space_move', 'entry_purged', 'purge_voided', 'db_manual_access', 'deploy')),
  ip         inet,
  user_agent text check (length(user_agent) <= 200),
  space_id   uuid,
  -- Daftar kunci yang diizinkan (bukan daftar larangan), nilai skalar saja, maksimal 1 kB.
  meta       jsonb not null default '{}'::jsonb
             check (jsonb_typeof(meta) = 'object'
                    and meta - array['count', 'reason', 'method', 'op', 'job', 'status', 'via',
                                     'target', 'amr'] = '{}'::jsonb
                    and not jsonb_path_exists(meta, 'strict $.* ? (@.type() == "object" || @.type() == "array")')
                    and length(meta::text) <= 1024)
);
create index on audit.events (user_id, at desc);
create index on audit.events (at);

create table jobs.job_runs (
  id          bigint generated always as identity primary key,
  job         text not null check (job ~ '^[a-z_]{1,40}$'),
  started_at  timestamptz not null default now(),
  finished_at timestamptz,
  status      text not null default 'running' check (status in ('running', 'ok', 'failed')),
  error_code  text check (length(error_code) <= 40),
  rows        int
);
create index on jobs.job_runs (job, started_at desc);
```

## 7. Helper, cek bentuk, dan trigger

- `app.my_space_ids()` dan `app.space_roster()` adalah satu-satunya fungsi baca `SECURITY DEFINER` (spec §9.1). Tes katalog mengunci daftar ini.
- Cek bentuk lines dan pasangan `space_transfer` berjalan sebagai constraint trigger `DEFERRABLE INITIALLY DEFERRED`. Setiap fungsi `api.*` membuka dengan `set constraints all deferred` dan menutup dengan `set constraints all immediate`, sehingga pelanggaran muncul sebagai `DK500` di dalam fungsi dan pgTAP (yang selalu rollback) ikut menguji (spec §9.1).
- Fungsi trigger dan cek yang perlu melihat kedua kaki pasangan dimiliki `dompetku_owner` (DEFINER), tanpa `EXECUTE` untuk role login.
- Kewajiban XOR dibandingkan pada kategori induk per bulan, di bawah advisory lock per ruang. Memindah induk kategori yang dipakai tagihan atau anggaran ditolak (`category_in_obligation`), sehingga XOR tidak bisa dilewati lewat `update_category`.
- `entry_history` dan `audit.events` append-only: UPDATE dan TRUNCATE selalu ditolak; DELETE hanya bila GUC lokal `dompetku.purge = 'on'`, yang diisi fungsi purge milik owner (`private.purge_entries`, `jobs.purge_audit`). Hanya owner yang punya hak DELETE, jadi GUC ini pagar terhadap salah ketik di sesi admin, bukan batas keamanan; akses admin dicatat terpisah (TRD §3.4).

```sql
-- migrate:up
-- ===== Keanggotaan (DEFINER, daftar tertutup spec §9.1) =====
create function app.my_space_ids() returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(m.space_id), '{}')
  from app.space_members m
  where m.user_id = app.current_user_id()
$$;

create function app.space_roster(p_space_id uuid)
returns table (user_id uuid, display_name text, initial text)
language sql stable security definer set search_path = '' as $$
  select p.user_id, p.display_name, p.initial
  from app.space_members m
  join app.profiles p on p.user_id = m.user_id
  where m.space_id = p_space_id
    and p_space_id = any (app.my_space_ids())
$$;

create function app.assert_member(p_space_id uuid) returns void
language plpgsql stable set search_path = '' as $$
begin
  if app.current_user_id() is null then
    raise exception using errcode = 'DK401', message = 'unauthenticated';
  end if;
  if p_space_id is null or not (p_space_id = any (app.my_space_ids())) then
    raise exception using errcode = 'DK404', message = 'space_not_found';
  end if;
end $$;

-- ===== Helper untuk fungsi api.* (dimiliki dompetku_api) =====
create function private.require_user() returns uuid
language plpgsql stable set search_path = '' as $$
declare v uuid := app.current_user_id();
begin
  perform private.require_read_committed();
  if v is null then
    raise exception using errcode = 'DK401', message = 'unauthenticated';
  end if;
  return v;
end $$;

create function private.req_hash(p jsonb) returns bytea
language sql immutable set search_path = '' as $$
  select pg_catalog.sha256(pg_catalog.convert_to(p::text, 'UTF8'))
$$;

-- NULL = kunci baru (lanjutkan); selain itu = hasil lama untuk diputar ulang.
create function private.idem_begin(p_uid uuid, p_client_id uuid, p_op text, p_hash bytea)
returns jsonb
language plpgsql set search_path = '' as $$
declare v app.idempotency_keys%rowtype;
begin
  if p_client_id is null then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'client_id';
  end if;
  insert into app.idempotency_keys (user_id, client_id, op, request_hash)
  values (p_uid, p_client_id, p_op, p_hash)
  on conflict (user_id, client_id) do nothing;
  if found then
    return null;
  end if;
  select * into v from app.idempotency_keys where user_id = p_uid and client_id = p_client_id;
  if v.op <> p_op or v.request_hash <> p_hash or v.result is null then
    raise exception using errcode = 'DK410', message = 'idempotency_key_reused';
  end if;
  return v.result || jsonb_build_object('replayed', true);
end $$;

create function private.idem_finish(p_uid uuid, p_client_id uuid, p_result jsonb) returns jsonb
language plpgsql set search_path = '' as $$
begin
  update app.idempotency_keys set result = p_result
   where user_id = p_uid and client_id = p_client_id;
  return p_result || jsonb_build_object('replayed', false);
end $$;

-- Kunci akun urut id, lalu kembalikan yang terlihat (RLS dompetku_api).
create function private.lock_accounts(p_ids uuid[]) returns void
language sql set search_path = '' as $$
  select null from app.accounts a where a.id = any (p_ids) order by a.id for no key update
$$;

create function private.get_account(p_id uuid, p_detail text) returns app.accounts
language plpgsql stable set search_path = '' as $$
declare v app.accounts%rowtype;
begin
  select * into v from app.accounts where id = p_id;
  if v.id is null or not (v.space_id = any (app.my_space_ids())) then
    raise exception using errcode = 'DK404', message = 'account_not_found', detail = p_detail;
  end if;
  return v;
end $$;

create function private.balance(p_account_id uuid) returns bigint
language sql stable set search_path = '' as $$
  select coalesce(sum(l.amount), 0)::bigint
  from app.entry_lines l join app.entries e on e.id = l.entry_id
  where l.account_id = p_account_id and e.voided_at is null
$$;

-- Tolak saldo negatif hanya bila mutasi ini mengurangi saldo (round2 A10).
create function private.assert_balance(p_account_id uuid, p_delta bigint, p_allow boolean)
returns void
language plpgsql stable set search_path = '' as $$
begin
  if p_delta < 0 and not coalesce(p_allow, false) and private.balance(p_account_id) < 0 then
    raise exception using errcode = 'DK422', message = 'saldo_negatif', detail = 'account_id';
  end if;
end $$;

create function private.entry_snapshot(p_entry_id uuid) returns jsonb
language sql stable set search_path = '' as $$
  select to_jsonb(e) || jsonb_build_object('lines', coalesce(
           (select jsonb_agg(to_jsonb(l) order by l.role)
              from app.entry_lines l where l.entry_id = e.id), '[]'::jsonb))
  from app.entries e where e.id = p_entry_id
$$;

create function private.write_history(p_entry_id uuid, p_op app.history_op, p_uid uuid)
returns void
language sql set search_path = '' as $$
  insert into app.entry_history (entry_id, space_id, version, op, snapshot, changed_by)
  select e.id, e.space_id, e.version, p_op, private.entry_snapshot(e.id), p_uid
  from app.entries e where e.id = p_entry_id
$$;

create function private.check_date(p_on date) returns date
language plpgsql stable set search_path = '' as $$
declare v date := coalesce(p_on, app.today());
begin
  if v < date '2000-01-01' or v > app.today() then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'occurred_on';
  end if;
  return v;
end $$;

create function private.check_amount(p_amount bigint, p_detail text) returns void
language plpgsql immutable set search_path = '' as $$
begin
  if p_amount is null or p_amount <= 0 or p_amount > 10000000000000 then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = p_detail;
  end if;
end $$;

create function private.clean_text(p text, p_detail text) returns text
language plpgsql immutable set search_path = '' as $$
declare v text := nullif(btrim(p), '');
begin
  if length(v) > 200 then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = p_detail;
  end if;
  return v;
end $$;

-- ===== Cek bentuk & pasangan (DEFINER milik owner, melihat kedua kaki) =====
create function private.assert_space_transfer_pair(p_link_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  select count(*)                                       as n,
         count(distinct e.space_id)                     as n_space,
         count(*) filter (where e.space_kind = 'shared') as n_shared,
         count(distinct e.occurred_on)                  as n_date,
         count(distinct (e.voided_at is null))          as n_void_state,
         count(*) filter (where e.direction = 'out' and l.amount < 0) as n_out,
         count(*) filter (where e.direction = 'in'  and l.amount > 0) as n_in,
         coalesce(sum(l.amount), 0)                     as net,
         bool_or(a.pocket = 'kantor')                   as any_kantor
    into r
    from app.entries e
    join app.entry_lines l on l.entry_id = e.id and l.role = 'main'
    join app.accounts a    on a.id = l.account_id
   where e.link_id = p_link_id;
  if r.n = 0 then
    return;                                            -- pasangan sudah dipurge
  end if;
  if not (r.n = 2 and r.n_space = 2 and r.n_shared >= 1 and r.n_date = 1
          and r.n_void_state = 1 and r.n_out = 1 and r.n_in = 1 and r.net = 0
          and not r.any_kantor) then
    raise exception using errcode = 'DK500', message = 'space_transfer_pair_invalid';
  end if;
end $$;

-- Matriks bentuk lines per kind (round1/backend R2, rumus fee §9.1).
create function private.assert_entry_shape(p_entry_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  e  app.entries%rowtype;
  m  app.entry_lines%rowtype;
  c  app.entry_lines%rowtype;
  f  app.entry_lines%rowtype;
  ok boolean;
begin
  select * into e from app.entries where id = p_entry_id;
  if not found then
    return;
  end if;
  select * into m from app.entry_lines where entry_id = p_entry_id and role = 'main';
  select * into c from app.entry_lines where entry_id = p_entry_id and role = 'counter';
  select * into f from app.entry_lines where entry_id = p_entry_id and role = 'fee';

  ok := m.entry_id is not null
        and (f.entry_id is null or (f.amount < 0 and f.account_id = m.account_id));
  ok := ok and case
    when e.kind = 'income'  then c.entry_id is null and f.entry_id is null and m.amount > 0
    when e.kind = 'expense' then c.entry_id is null and f.entry_id is null and m.amount < 0
    when e.kind = 'reimbursement' then c.entry_id is null and f.entry_id is null and m.amount > 0
    when e.kind = 'transfer' then
         c.entry_id is not null and m.amount < 0 and c.amount = -m.amount
         and c.account_id <> m.account_id
    when e.kind = 'space_transfer' then
         c.entry_id is null
         and case e.direction when 'out' then m.amount < 0
                              else m.amount > 0 and f.entry_id is null end
    when e.kind = 'opening_balance' then
         c.entry_id is null and f.entry_id is null and m.amount > 0
    when e.kind = 'adjustment' then c.entry_id is null and f.entry_id is null
    else false
  end;
  if not ok then
    raise exception using errcode = 'DK500', message = 'entry_shape_invalid';
  end if;
  if e.kind = 'space_transfer' then
    perform private.assert_space_transfer_pair(e.link_id);
  end if;
end $$;

create function private.tg_entry_shape() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'entry_lines' then
    perform private.assert_entry_shape(case when tg_op = 'DELETE' then old.entry_id
                                            else new.entry_id end);
  else
    perform private.assert_entry_shape(new.id);
  end if;
  return null;
end $$;

create constraint trigger entry_lines_shape after insert or update or delete on app.entry_lines
  deferrable initially deferred for each row execute function private.tg_entry_shape();
create constraint trigger entries_shape after insert or update on app.entries
  deferrable initially deferred for each row execute function private.tg_entry_shape();

-- ===== Trigger penjaga lain =====
create function private.tg_space_member_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare s app.spaces%rowtype;
begin
  select * into s from app.spaces where id = new.space_id;
  if s.kind = 'personal' and new.user_id <> s.owner_user_id then
    raise exception using errcode = 'DK422', message = 'personal_space_owner_only';
  end if;
  return new;
end $$;
create trigger space_member_guard before insert or update on app.space_members
  for each row execute function private.tg_space_member_guard();

create function private.tg_category_depth() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- Pindah induk kategori yang dipakai kewajiban akan mengubah kategori induk pembanding XOR.
  if tg_op = 'UPDATE' and new.parent_id is distinct from old.parent_id
     and (exists (select 1 from app.bills b where b.category_id = new.id)
          or exists (select 1 from app.budgets bu where bu.category_id = new.id)) then
    raise exception using errcode = 'DK422', message = 'category_in_obligation';
  end if;
  if new.parent_id is not null then
    if exists (select 1 from app.categories p where p.id = new.parent_id and p.parent_id is not null)
       or exists (select 1 from app.categories ch where ch.parent_id = new.id) then
      raise exception using errcode = 'DK422', message = 'category_depth';
    end if;
  end if;
  return new;
end $$;
create trigger category_depth before insert or update of parent_id on app.categories
  for each row execute function private.tg_category_depth();

-- Kewajiban = tagihan ATAU anggaran wajib, tidak pernah keduanya (m0a-keputusan).
-- Dibandingkan pada kategori induk; berlaku per bulan.
create function private.tg_obligation_xor() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_conflict boolean;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('dompetku.obligation:' || new.space_id));
  if tg_table_name = 'budgets' then
    if not new.wajib then
      return new;
    end if;
    select exists (
      select 1 from app.bills b
      join app.categories c on c.id = b.category_id
      where b.space_id = new.space_id and b.archived_at is null
        and coalesce(c.parent_id, c.id) = new.category_id
        and b.starts_on < (new.month + interval '1 month')::date
        and (b.ends_on is null or b.ends_on >= new.month)
    ) into v_conflict;
  else
    if new.archived_at is not null then
      return new;
    end if;
    select exists (
      select 1 from app.budgets bu
      join app.categories c on c.id = new.category_id
      where bu.space_id = new.space_id and bu.wajib
        and bu.category_id = coalesce(c.parent_id, c.id)
        and bu.month >= (new.starts_on - (extract(day from new.starts_on)::int - 1))
        and (new.ends_on is null or bu.month <= new.ends_on)
    ) into v_conflict;
  end if;
  if v_conflict then
    raise exception using errcode = 'DK422', message = 'obligation_double';
  end if;
  return new;
end $$;
create trigger budgets_obligation_xor before insert or update on app.budgets
  for each row execute function private.tg_obligation_xor();
create trigger bills_obligation_xor before insert or update on app.bills
  for each row execute function private.tg_obligation_xor();

-- Append-only: UPDATE dan TRUNCATE selalu ditolak; DELETE hanya di dalam fungsi purge
-- (GUC lokal dompetku.purge = 'on'), termasuk cascade dari entries.
create function private.tg_append_only() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' and pg_catalog.current_setting('dompetku.purge', true) = 'on' then
    return old;
  end if;
  raise exception using errcode = 'DK422', message = 'append_only';
end $$;
create trigger entry_history_append_only before update or delete on app.entry_history
  for each row execute function private.tg_append_only();
create trigger audit_events_append_only before update or delete on audit.events
  for each row execute function private.tg_append_only();
create trigger entry_history_no_truncate before truncate on app.entry_history
  for each statement execute function private.tg_append_only();
create trigger audit_events_no_truncate before truncate on audit.events
  for each statement execute function private.tg_append_only();
```

## 8. Baca: view dan fungsi

### 8.1 Klasifikasi laporan

Aturan pertama yang cocok menang. Turunan: Pemasukan = Σ `income`; Pengeluaran = Σ |`expense`| + Σ |`expense_fee`|; Selisih = Pemasukan − Pengeluaran. Spec §9.1 menyebut 15 kelas; M1 memakai 13 kelas di bawah, sisanya (`x_pokok_utang`, `x_pelunasan_utang`, `x_valuasi`) ditambah bersama `entry_kind` utang dan valuasi di M3 dan M4 (S11 menambah dua kelas utang, S12 `x_patungan`, S14 `x_valuasi` lewat `0140`; `app.report_class` kini 16 nilai, tabel di bawah belum memuat kelas tambahan itu: lihat Catatan S11, S12, S14 di §16).

| #   | Kondisi line                                    | Kelas               | Masuk pemasukan/pengeluaran |
| --- | ----------------------------------------------- | ------------------- | --------------------------- |
| 1   | dompet `pocket = 'kantor'`                      | `x_kantor`          | tidak                       |
| 2   | `role = 'fee'` pada `transfer`/`space_transfer` | `expense_fee`       | pengeluaran                 |
| 3   | `income`                                        | `income`            | pemasukan                   |
| 4   | `expense` + `reimbursable`                      | `x_talangan`        | tidak                       |
| 5   | `expense`                                       | `expense`           | pengeluaran                 |
| 6   | `space_transfer`, Pribadi, `out`                | `x_setor_bersama`   | tidak                       |
| 7   | `space_transfer`, Pribadi, `in`                 | `x_ambil_bersama`   | tidak                       |
| 8   | `space_transfer`, Bersama, `in`                 | `x_setoran_anggota` | tidak (Kontribusi)          |
| 9   | `space_transfer`, Bersama, `out`                | `x_diambil_anggota` | tidak                       |
| 10  | `transfer`                                      | `x_transfer`        | tidak                       |
| 11  | `reimbursement`                                 | `x_reimburse`       | tidak                       |
| 12  | `opening_balance`, `adjustment`                 | `x_koreksi`         | tidak                       |

Aturan 1 menang atas aturan 2: fee yang dibayar dari dompet kantor berkelas `x_kantor` dan masuk `month_summary.kantor_keluar`, bukan pengeluaran pribadi (keputusan pemilik #7). `budget_progress` hanya menjumlah kelas `expense`, jadi `expense_fee` (tanpa kategori) tidak mengurangi anggaran mana pun.

### 8.2 Rumus "aman dipakai"

`total = Σ saldo dompet operasional − Σ tagihan belum dibayar jatuh tempo ≤ akhir bulan (termasuk lewat) − Σ max(0, anggaran wajib − realisasi)`; `per_day = floor(total / sisa hari termasuk hari ini)`. Sama dengan `safeToSpend` demo (m0a-keputusan T6). Tagihan terarsip dan kemunculan yang dilewati tidak dihitung; kemunculan sebelum bulan tagihan dibuat tidak pernah ada (§2.2 butir 6). Dompet terarsip bersaldo 0 (§2.2 butir 4). Default sampai akhir bulan; tanggal gajian per orang (`profiles.payday_day`) disimpan, rumusnya diputuskan di §8.2a.

### 8.2a Periode gajian (disetujui pemilik 2026-10-31)

Masalah: gaji tanggal 25 membiayai bulan berikutnya. Dengan bulan kalender, setelah gajian "aman dipakai" hanya menghitung sampai akhir bulan, padahal uang itu harus cukup sampai gajian berikutnya; tagihan dan anggaran wajib awal bulan depan tidak ikut dipotong.

Aturan gajian disimpan per rumah tangga (`app.households.payday_rule`, Novanda dan Farida sama-sama tanggal 25) dan berlaku untuk **Pribadi dan Bersama**; `profiles.payday_day` tetap ada sebagai pengecualian per orang bila kelak berbeda.

- **Hari gajian efektif** = `payday_day` (25); bila jatuh di Sabtu, Minggu, atau tanggal di tabel `app.holidays` (libur nasional dan cuti bersama), mundur ke hari kerja sebelumnya. Contoh: 25 Okt 2026 hari Minggu → Jumat 23 Okt; 25 Des 2026 libur Natal → Kamis 24 Des (atau 23 Des bila 24 Des ditetapkan cuti bersama).
- **Periode anggaran** = dari hari gajian efektif sampai sehari sebelum gajian efektif berikutnya, diberi nama bulan yang dibiayainya. Contoh: periode "November 2026" = 23 Okt sampai 24 Nov 2026. Anggaran (Pribadi dan Bersama), realisasinya, dan review bulanan memakai periode ini.
- **Aman dipakai** (per ruang) = Σ saldo dompet operasional ruang itu − Σ tagihan ruang itu belum dibayar yang jatuh tempo sebelum gajian efektif berikutnya (termasuk lewat) − Σ max(0, anggaran wajib periode berjalan − realisasi periode berjalan); `per_day` dibagi sisa hari sampai sehari sebelum gajian berikutnya.
- **Laporan dan ringkasan** tetap bisa dilihat per bulan kalender (pilihan tampilan); angka uangnya sama, hanya pemotongan tanggalnya yang berbeda.
- **`app.holidays`** diisi dari SKB libur nasional dan cuti bersama, diperbarui sekali setahun (pengingat di job Desember). Bila tabel kosong untuk tahun itu, hanya akhir pekan yang dihitung dan Beranda memberi tanda.
- Bila aturan gajian rumah tangga kosong, semua ruang memakai bulan kalender seperti sekarang.
- Waktu: S9 (anggaran dan "aman dipakai" nyata). Skema: kolom `payday_rule` di `app.households` (override per orang lewat `profiles.payday_day`), tabel `app.holidays`, fungsi `app.pay_period(space, date)` sebagai satu sumber untuk anggaran, aman dipakai, dan review bulanan.

Alternatif yang ditolak: bulan kalender + horizon sampai gajian (anggaran wajib bulan depan diprorata). Lebih sedikit perubahan, tapi kewajiban seperti SPP atau cicilan bukan biaya harian sehingga prorata menyesatkan.

```sql
-- migrate:up
-- ===== Saldo =====
create view app.account_balances with (security_invoker = true) as
select a.space_id, a.id as account_id, a.pocket,
       coalesce(sum(l.amount) filter (where e.voided_at is null), 0)::bigint as balance
from app.accounts a
left join app.entry_lines l on l.account_id = a.id
left join app.entries     e on e.id = l.entry_id
group by a.space_id, a.id, a.pocket;

-- ===== Klasifikasi laporan: satu sumber aturan (spec §9.1, data-engineer §2a) =====
create function app.report_class(
  p_kind app.entry_kind, p_role app.line_role, p_pocket app.pocket,
  p_space_kind app.space_kind, p_direction app.entry_direction, p_reimbursable boolean
) returns text
language sql immutable parallel safe set search_path = '' as $$
  select case
    when p_pocket = 'kantor'                                         then 'x_kantor'
    when p_role = 'fee' and p_kind in ('transfer', 'space_transfer') then 'expense_fee'
    when p_kind = 'income'                                           then 'income'
    when p_kind = 'expense' and p_reimbursable                       then 'x_talangan'
    when p_kind = 'expense'                                          then 'expense'
    when p_kind = 'space_transfer' then
      case when p_space_kind = 'personal'
           then case p_direction when 'out' then 'x_setor_bersama'   else 'x_ambil_bersama'   end
           else case p_direction when 'in'  then 'x_setoran_anggota' else 'x_diambil_anggota' end
      end
    when p_kind = 'transfer'                                         then 'x_transfer'
    when p_kind = 'reimbursement'                                    then 'x_reimburse'
    when p_kind in ('opening_balance', 'adjustment')                 then 'x_koreksi'
  end
$$;

create view app.report_lines with (security_invoker = true, security_barrier = true) as
select l.space_id, e.space_kind, l.entry_id, l.role, e.kind as entry_kind, e.direction,
       e.occurred_on, l.account_id, a.pocket, l.amount, e.category_id,
       coalesce(c.parent_id, c.id) as root_category_id, e.created_by,
       app.report_class(e.kind, l.role, a.pocket, e.space_kind, e.direction, e.reimbursable)
         as report_class
from app.entry_lines l
join app.entries  e on e.space_id = l.space_id and e.id = l.entry_id
join app.accounts a on a.space_id = l.space_id and a.id = l.account_id
left join app.categories c on c.space_id = e.space_id and c.id = e.category_id
where e.voided_at is null;

-- Tagihan per jatuh tempo, bentuk Bill di packages/demo-data.
create view app.bill_schedule with (security_invoker = true) as
select o.id, o.space_id, o.bill_id, b.name, o.amount, o.due_on, o.skipped_at,
       (o.entry_id is not null and e.voided_at is null) as posted,
       (b.archived_at is not null) as bill_archived
from app.bill_occurrences o
join app.bills b on b.id = o.bill_id
left join app.entries e on e.id = o.entry_id;

-- ===== Fungsi baca (SECURITY INVOKER: RLS tetap berlaku) =====
create function api.period_summary(p_space_id uuid, p_from date, p_to date)
returns table (report_class text, inflow bigint, outflow bigint, entry_count int)
language plpgsql stable set search_path = '' as $$
begin
  perform app.assert_member(p_space_id);
  if p_from is null or p_to is null or p_from > p_to or p_to - p_from > 3660 then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'period';
  end if;
  return query
  select r.report_class,
         coalesce(sum(r.amount) filter (where r.amount > 0), 0)::bigint,
         coalesce(-sum(r.amount) filter (where r.amount < 0), 0)::bigint,
         count(distinct r.entry_id)::int
  from app.report_lines r
  where r.space_id = p_space_id and r.occurred_on between p_from and p_to
  group by r.report_class
  order by r.report_class;
end $$;

-- Bentuk MonthSummary di demo-data (kantor dipecah, §2.2 butir 3). p_month = hari pertama bulan.
-- kantor_masuk  = Σ pemasukan di dompet kantor.
-- kantor_keluar = Σ pengeluaran + fee transfer di dompet kantor (keputusan pemilik #7).
-- transfer      = Σ |main| per entri transfer/space_transfer, tanpa melihat jenis dompet.
-- Saldo awal, koreksi, dan transfer dari/ke kantor tidak masuk kantor_masuk/keluar.
create function api.month_summary(p_space_id uuid, p_month date)
returns table (pemasukan bigint, pengeluaran bigint, selisih bigint,
               kantor_masuk bigint, kantor_keluar bigint, transfer bigint)
language plpgsql stable set search_path = '' as $$
begin
  perform app.assert_member(p_space_id);
  if p_month is null or extract(day from p_month) <> 1 then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'month';
  end if;
  return query
  with t as (
    select
      coalesce(sum(r.amount) filter (where r.report_class = 'income'), 0)::bigint as inc,
      coalesce(-sum(r.amount) filter (where r.report_class in ('expense', 'expense_fee')), 0)::bigint
        as exp,
      coalesce(sum(r.amount) filter (where r.report_class = 'x_kantor'
                                    and r.entry_kind = 'income'), 0)::bigint as kan_in,
      coalesce(-sum(r.amount) filter (where r.report_class = 'x_kantor'
                                     and (r.entry_kind = 'expense' or r.role = 'fee')), 0)::bigint
        as kan_out,
      coalesce(sum(abs(r.amount)) filter (where r.entry_kind in ('transfer', 'space_transfer')
                                         and r.role = 'main'), 0)::bigint as trf
    from app.report_lines r
    where r.space_id = p_space_id
      and r.occurred_on >= p_month and r.occurred_on < (p_month + interval '1 month')::date
  )
  select inc, exp, inc - exp, kan_in, kan_out, trf from t;
end $$;

create function api.budget_progress(p_space_id uuid, p_month date)
returns table (category_id uuid, amount bigint, wajib boolean, spent bigint, pct int)
language plpgsql stable set search_path = '' as $$
begin
  perform app.assert_member(p_space_id);
  if p_month is null or extract(day from p_month) <> 1 then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'month';
  end if;
  return query
  with spent as (
    select r.root_category_id, (-sum(r.amount))::bigint as amt
    from app.report_lines r
    where r.space_id = p_space_id and r.report_class = 'expense'
      and r.occurred_on >= p_month and r.occurred_on < (p_month + interval '1 month')::date
    group by r.root_category_id
  )
  select b.category_id, b.amount, b.wajib, coalesce(s.amt, 0)::bigint,
         floor(coalesce(s.amt, 0) * 100.0 / b.amount)::int
  from app.budgets b
  left join spent s on s.root_category_id = b.category_id
  where b.space_id = p_space_id and b.month = p_month
  order by b.category_id;
end $$;

-- "Aman dipakai" sampai akhir bulan (rumus m0a-keputusan T6, selector safeToSpend).
create function api.safe_to_spend(p_space_id uuid, p_today date default null)
returns table (operasional bigint, bills_until_eom bigint, budget_wajib_remaining bigint,
               total bigint, per_day bigint, days_left int, until date)
language plpgsql stable set search_path = '' as $$
declare
  v_today date := coalesce(p_today, app.today());
  v_month date := (v_today - (extract(day from v_today)::int - 1));
  v_until date := ((v_month + interval '1 month')::date - 1);
  v_ops   bigint;
  v_bills bigint;
  v_wajib bigint;
  v_days  int;
begin
  perform app.assert_member(p_space_id);
  select coalesce(sum(ab.balance), 0)::bigint into v_ops
    from app.account_balances ab
    join app.accounts a on a.id = ab.account_id
   where ab.space_id = p_space_id and ab.pocket = 'operasional' and a.archived_at is null;
  select coalesce(sum(bs.amount), 0)::bigint into v_bills
    from app.bill_schedule bs
   where bs.space_id = p_space_id and not bs.posted and bs.skipped_at is null
     and not bs.bill_archived and bs.due_on <= v_until;
  select coalesce(sum(greatest(0, bp.amount - bp.spent)), 0)::bigint into v_wajib
    from api.budget_progress(p_space_id, v_month) bp
   where bp.wajib;
  v_days := v_until - v_today + 1;
  return query select v_ops, v_bills, v_wajib, v_ops - v_bills - v_wajib,
    case when v_days > 0 then floor((v_ops - v_bills - v_wajib)::numeric / v_days)::bigint
         else v_ops - v_bills - v_wajib end,
    v_days, v_until;
end $$;

-- Net worth ruang = operasional + tabungan; Kas Kantor dikecualikan (m0a-keputusan T11).
-- Dompet terarsip ikut dijumlah, tetapi saldonya selalu 0 (api.archive_account), jadi sama
-- dengan himpunan dompet di safe_to_spend.
create function api.net_worth(p_space_id uuid)
returns table (operasional bigint, tabungan bigint, kantor_excluded bigint, total bigint)
language plpgsql stable set search_path = '' as $$
begin
  perform app.assert_member(p_space_id);
  return query
  with s as (
    select coalesce(sum(ab.balance) filter (where ab.pocket = 'operasional'), 0)::bigint as o,
           coalesce(sum(ab.balance) filter (where ab.pocket = 'tabungan'), 0)::bigint as t,
           coalesce(sum(ab.balance) filter (where ab.pocket = 'kantor'), 0)::bigint as k
    from app.account_balances ab
    where ab.space_id = p_space_id
  )
  select o, t, k, o + t from s;
end $$;

-- Feed Bersama dari entry_history: pelaku, op, nominal sesudah dan sebelum.
create function api.activity_feed(p_space_id uuid, p_limit int default 20)
returns table (entry_id uuid, version int, op app.history_op, kind app.entry_kind,
               direction app.entry_direction, actor_id uuid, at timestamptz,
               amount bigint, before bigint)
language plpgsql stable set search_path = '' as $$
begin
  perform app.assert_member(p_space_id);
  if p_limit is null or p_limit not between 1 and 100 then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'limit';
  end if;
  return query
  with h as (
    select h.entry_id, h.version, h.op, (h.snapshot ->> 'kind')::app.entry_kind as kind,
           (h.snapshot ->> 'direction')::app.entry_direction as direction,
           h.changed_by, h.changed_at,
           (select abs((l ->> 'amount')::bigint)
              from jsonb_array_elements(h.snapshot -> 'lines') l
             where l ->> 'role' = 'main') as amount
    from app.entry_history h
    join app.spaces s on s.id = h.space_id and s.kind = 'shared'
    where h.space_id = p_space_id
  )
  select h.entry_id, h.version, h.op, h.kind, h.direction, h.changed_by, h.changed_at, h.amount,
         lag(h.amount) over (partition by h.entry_id order by h.version)
  from h
  where h.kind <> 'opening_balance'
  order by h.changed_at desc, h.entry_id desc, h.version desc
  limit p_limit;
end $$;

-- Sampah (keputusan pemilik #10): entri batal yang masih bisa dipulihkan (<= 90 hari).
-- Pulihkan = api.restore_entry; hapus permanen = api.purge_entry.
create function api.trash_list(p_space_id uuid, p_limit int default 50)
returns table (entry_id uuid, version int, kind app.entry_kind, direction app.entry_direction,
               occurred_on date, description text, amount bigint, voided_at timestamptz,
               voided_by uuid, purge_after timestamptz)
language plpgsql stable set search_path = '' as $$
begin
  perform app.assert_member(p_space_id);
  if p_limit is null or p_limit not between 1 and 100 then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'limit';
  end if;
  return query
  select e.id, e.version, e.kind, e.direction, e.occurred_on, e.description,
         (select abs(l.amount) from app.entry_lines l where l.entry_id = e.id and l.role = 'main'),
         e.voided_at, e.voided_by, e.voided_at + interval '90 days'
  from app.entries e
  where e.space_id = p_space_id and e.voided_at is not null
    and e.voided_at >= app.now() - interval '90 days'
  order by e.voided_at desc, e.id desc
  limit p_limit;
end $$;
```

## 9. Tulis: fungsi `api.*`

### 9.1 Kontrak

- Parameter bernama berawalan `p_`, dipanggil `select api.f(p_x => $1, ...)`. Wrapper TypeScript ditulis tangan dan memvalidasi hasil dengan Zod (round1 backend R8).
- Semua fungsi tulis menerima `p_client_id uuid`, kecuali operasi yang idempoten secara alami (`set_budget`, `delete_budget`, `mark_no_spend_day`, `update_profile`, undangan). Hash permintaan dihitung dari argumen mentah sebelum default tanggal, tanpa `p_allow_negative`.
- Edit dan void menerima `p_expected_version`. Edit memakai semantik ganti-penuh: parameter yang diganti (`p_category_id`, `p_occurred_on`, `p_description`, `p_reimbursable`) tidak punya default, sehingga pemanggil wajib mengirim nilainya (boleh NULL) dan tidak ada field yang terhapus diam-diam.
- Hasil `jsonb`: `{entry_id, version, replayed, warnings[]}` (+ `linked_entry_id`, `link_id`, `affected` bila relevan).
- Ruang diturunkan dari akun. `p_space_id` hanya pemeriksa: berbeda dari ruang akun = `DK422 space_mismatch` (spec §9.1; round2 backend C2).
- Saldo negatif: hanya dicek bila mutasi mengurangi saldo; tanpa `p_allow_negative` = `DK422 saldo_negatif`, tanpa menulis apa pun. UI menampilkan peringatan inline lalu mengirim `p_allow_negative => true` (spec §9.1). Berlaku untuk semua `pocket`, termasuk `tabungan`: "akun aset tidak boleh negatif" di spec §9.1 merujuk tabel aset M4 (saham, emas), bukan dompet.
- Isolasi: setiap fungsi tulis berjalan di READ COMMITTED (§3); `private.require_user()` menolak tingkat lain.
- `space_transfer`: edit dan void hanya oleh pencatat; selain pencatat mendapat `DK404`. Kedua kaki dikunci urut id dan naik versi bersama.
- Urutan lock: entri, lalu akun urut id (`for no key update`).
- Tanggal masa depan ditolak (`DK400 occurred_on`): diputuskan pemilik 2026-10-31. Tagihan dibayar di muka memakai kemunculan tagihan berikutnya, bukan entri bertanggal depan (§15 butir 2).

### 9.2 Kode error

| Kode    | Arti                                               | Pesan/detail                                                                                                                                                                    |
| ------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DK400` | argumen tidak valid                                | `detail` = nama field, tanpa nilai                                                                                                                                              |
| `DK401` | tanpa konteks user                                 |                                                                                                                                                                                 |
| `DK404` | tidak ditemukan **atau** bukan anggota (disamakan) |                                                                                                                                                                                 |
| `DK409` | konflik versi                                      |                                                                                                                                                                                 |
| `DK410` | kunci idempotensi dipakai ulang dengan isi berbeda |                                                                                                                                                                                 |
| `DK422` | aturan bisnis                                      | `message` = kode mesin: `space_mismatch`, `saldo_negatif`, `account_archived`, `before_opening`, `obligation_double`, `opening_locked`, `cross_space_kantor`, `user_limit`, ... |
| `DK500` | bentuk/invarian rusak (bug)                        | alert                                                                                                                                                                           |

Pesan dan detail tidak pernah memuat nominal atau deskripsi. `40001`/`40P01` diulang maksimal 3× di Node.

### 9.3 Akun pertama dan undangan

Akun pertama (Novanda, keputusan pemilik #5):

1. Email Novanda ada di env `AUTH_OWNER_EMAIL`; runbook M0b menyalinnya ke `app.settings.owner_email`. Trigger `user_admission` hanya menerima email itu selama rumah tangga belum ada.
2. Novanda mendaftar, memverifikasi email lewat Resend, mendaftarkan faktor kuat dan kode pemulihan di `/amankan`, lalu `api.bootstrap_owner` membuat rumah tangga, ruang Bersama, ruang Pribadi, dan profil.

Undangan pasangan (keputusan pemilik #2, #3):

1. Novanda (sesi step-up) membuat token 256-bit di Node, mengirim **hash SHA-256** ke `api.create_invitation`, lalu web mengirim tautan berisi token mentah lewat email (Resend) ke alamat undangan. Token mentah tidak pernah masuk DB atau log.
2. Halaman terima undangan memanggil `api.invitation_peek(hash)` tanpa `app.user_id` (rate limit per IP di rute `/terima-undangan`). Fungsi mengisi GUC lokal `app.invite_token_hash`; policy `invitations` hanya mencocokkan baris itu.
3. Farida menolak: `api.decline_invitation(hash)` mencabut undangan (`revoke_reason = 'declined'`). Novanda bisa mengundang lagi.
4. Farida menerima: Better Auth membuat user dengan email dari undangan dan `emailVerified = true` (tautan yang sampai di kotak masuk adalah buktinya). Trigger `user_admission` menolak email tanpa undangan terbuka. Undangan **belum** terpakai; user ini masih setengah jadi (sesi `amr = 'password'`, hanya `/amankan`).
5. Setelah faktor kuat dan kode pemulihan terdaftar, `api.accept_invitation(hash, nama)` (dalam `withUser` user baru) memeriksa email cocok dan terverifikasi, kode pemulihan ada, batas 2 user, lalu memprovisikan ruang dan menandai undangan terpakai. Bila Farida berhenti sebelum langkah ini, ia masuk lagi dengan kata sandi dan diarahkan ke `/amankan`.
6. Salah email atau tautan hilang: Novanda mencabut (`api.revoke_invitation`) atau mengirim ulang (`api.resend_invitation`, boleh dengan email baru). Undangan lama dicabut dengan alasan `resent`.
7. Akun setengah jadi (tanpa profil) dihapus `jobs.purge_unfinished_users` setelah 72 jam dan tidak memakan kuota 2 user.
8. User ketiga ditolak (`user_limit`), baik di trigger pendaftaran maupun saat provisioning.

`api.invitation_peek` adalah fungsi baca DEFINER di luar daftar tertutup spec §9.1 karena dipanggil sebelum login. Review security merekomendasikan menerimanya di daftar tertutup; tes katalog #5 mengunci daftar fungsi DEFINER baca menjadi `app.my_space_ids`, `app.space_roster`, `api.invitation_peek`.

```sql
-- migrate:up
-- Semua fungsi tulis: SECURITY DEFINER milik dompetku_api, search_path = '',
-- dibuka "set constraints all deferred" dan ditutup "set constraints all immediate".

-- ===== Dompet + saldo awal =====
create function api.create_account(
  p_client_id       uuid,
  p_space_id        uuid,
  p_name            text,
  p_pocket          app.pocket,
  p_wallet_type     app.wallet_type,
  p_opened_on       date   default null,
  p_opening_balance bigint default 0
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid   uuid := private.require_user();
  v_on    date;
  v_name  text := nullif(btrim(p_name), '');
  v_kind  app.space_kind;
  v_acc   uuid;
  v_entry uuid;
  v_r     jsonb;
begin
  set constraints all deferred;
  v_r := private.idem_begin(v_uid, p_client_id, 'create_account', private.req_hash(jsonb_build_object(
           'space', p_space_id, 'name', v_name, 'pocket', p_pocket, 'type', p_wallet_type,
           'on', p_opened_on, 'opening', p_opening_balance)));
  if v_r is not null then
    return v_r;
  end if;
  perform app.assert_member(p_space_id);
  if v_name is null or length(v_name) > 60 then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'name';
  end if;
  if p_pocket is null or p_wallet_type is null then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'pocket';
  end if;
  if p_opening_balance is null or p_opening_balance < 0 or p_opening_balance > 10000000000000 then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'opening_balance';
  end if;
  v_on := private.check_date(p_opened_on);
  select s.kind into v_kind from app.spaces s where s.id = p_space_id;
  if p_pocket = 'kantor' and v_kind <> 'personal' then
    raise exception using errcode = 'DK422', message = 'kantor_personal_only';
  end if;

  insert into app.accounts (space_id, space_kind, name, pocket, wallet_type, opened_on, created_by)
  values (p_space_id, v_kind, v_name, p_pocket, p_wallet_type, v_on, v_uid)
  returning id into v_acc;

  if p_opening_balance > 0 then
    insert into app.entries (space_id, space_kind, kind, occurred_on, created_by, updated_by)
    values (p_space_id, v_kind, 'opening_balance', v_on, v_uid, v_uid)
    returning id into v_entry;
    insert into app.entry_lines (entry_id, space_id, role, account_id, amount)
    values (v_entry, p_space_id, 'main', v_acc, p_opening_balance);
    perform private.write_history(v_entry, 'create', v_uid);
  end if;

  set constraints all immediate;
  return private.idem_finish(v_uid, p_client_id, jsonb_build_object(
    'account_id', v_acc, 'entry_id', v_entry, 'version', 1, 'warnings', '[]'::jsonb));
end $$;

-- ===== Pemasukan / pengeluaran =====
create function api.create_entry(
  p_client_id      uuid,
  p_space_id       uuid,
  p_account_id     uuid,
  p_kind           app.entry_kind,
  p_amount         bigint,
  p_category_id    uuid    default null,
  p_occurred_on    date    default null,
  p_description    text    default null,
  p_reimbursable   boolean default false,
  p_allow_negative boolean default false
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid   uuid := private.require_user();
  v_desc  text := private.clean_text(p_description, 'description');
  v_on    date;
  v_acc   app.accounts%rowtype;
  v_entry uuid;
  v_r     jsonb;
begin
  set constraints all deferred;
  -- Hash dari argumen mentah (p_occurred_on sebelum default), tanpa p_allow_negative.
  v_r := private.idem_begin(v_uid, p_client_id, 'create_entry', private.req_hash(jsonb_build_object(
           'space', p_space_id, 'account', p_account_id, 'kind', p_kind, 'amount', p_amount,
           'category', p_category_id, 'on', p_occurred_on, 'desc', v_desc,
           'reimbursable', coalesce(p_reimbursable, false))));
  if v_r is not null then
    return v_r;
  end if;
  if p_kind is null or p_kind not in ('income', 'expense') then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'kind';
  end if;
  perform private.check_amount(p_amount, 'amount');
  v_on := private.check_date(p_occurred_on);

  perform private.lock_accounts(array[p_account_id]);
  v_acc := private.get_account(p_account_id, 'account_id');
  if p_space_id is distinct from v_acc.space_id then
    raise exception using errcode = 'DK422', message = 'space_mismatch';
  end if;
  if v_acc.archived_at is not null then
    raise exception using errcode = 'DK422', message = 'account_archived';
  end if;
  if v_on < v_acc.opened_on then
    raise exception using errcode = 'DK422', message = 'before_opening';
  end if;
  if p_category_id is not null and not exists (
       select 1 from app.categories c
       where c.id = p_category_id and c.space_id = v_acc.space_id
         and c.type::text = p_kind::text and c.archived_at is null) then
    raise exception using errcode = 'DK404', message = 'category_not_found';
  end if;
  if coalesce(p_reimbursable, false) and (p_kind <> 'expense' or v_acc.space_kind <> 'personal') then
    raise exception using errcode = 'DK422', message = 'reimbursable_personal_expense_only';
  end if;

  insert into app.entries (space_id, space_kind, kind, occurred_on, description, category_id,
                           reimbursable, created_by, updated_by)
  values (v_acc.space_id, v_acc.space_kind, p_kind, v_on, v_desc, p_category_id,
          coalesce(p_reimbursable, false), v_uid, v_uid)
  returning id into v_entry;
  insert into app.entry_lines (entry_id, space_id, role, account_id, amount)
  values (v_entry, v_acc.space_id, 'main', v_acc.id,
          case p_kind when 'income' then p_amount else -p_amount end);
  perform private.write_history(v_entry, 'create', v_uid);
  perform private.assert_balance(v_acc.id,
          case p_kind when 'income' then p_amount else -p_amount end, p_allow_negative);

  set constraints all immediate;
  return private.idem_finish(v_uid, p_client_id, jsonb_build_object(
    'entry_id', v_entry, 'version', 1, 'warnings', '[]'::jsonb));
end $$;

-- ===== Transfer: satu ruang (1 entri) atau antar ruang (2 entri space_transfer) =====
create function api.create_transfer(
  p_client_id      uuid,
  p_space_id       uuid,
  p_from_account   uuid,
  p_to_account     uuid,
  p_amount         bigint,
  p_fee            bigint  default 0,
  p_occurred_on    date    default null,
  p_description    text    default null,
  p_shared_note    text    default null,
  p_allow_negative boolean default false
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid   uuid := private.require_user();
  v_desc  text := private.clean_text(p_description, 'description');
  v_note  text := private.clean_text(p_shared_note, 'shared_note');
  v_on    date;
  v_from  app.accounts%rowtype;
  v_to    app.accounts%rowtype;
  v_out   uuid;
  v_in    uuid;
  v_link  uuid;
  v_r     jsonb;
begin
  set constraints all deferred;
  v_r := private.idem_begin(v_uid, p_client_id, 'create_transfer', private.req_hash(jsonb_build_object(
           'space', p_space_id, 'from', p_from_account, 'to', p_to_account, 'amount', p_amount,
           'fee', p_fee, 'on', p_occurred_on, 'desc', v_desc, 'note', v_note)));
  if v_r is not null then
    return v_r;
  end if;
  perform private.check_amount(p_amount, 'amount');
  if p_fee is null or p_fee < 0 or p_fee > 10000000000000 then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'fee';
  end if;
  if p_from_account is null or p_to_account is null or p_from_account = p_to_account then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'to_account';
  end if;
  v_on := private.check_date(p_occurred_on);

  perform private.lock_accounts(array[p_from_account, p_to_account]);
  v_from := private.get_account(p_from_account, 'from_account');
  v_to   := private.get_account(p_to_account, 'to_account');
  if p_space_id is distinct from v_from.space_id then
    raise exception using errcode = 'DK422', message = 'space_mismatch';
  end if;
  if v_from.archived_at is not null or v_to.archived_at is not null then
    raise exception using errcode = 'DK422', message = 'account_archived';
  end if;
  if v_on < greatest(v_from.opened_on, v_to.opened_on) then
    raise exception using errcode = 'DK422', message = 'before_opening';
  end if;

  if v_from.space_id = v_to.space_id then
    if v_note is not null then
      raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'shared_note';
    end if;
    insert into app.entries (space_id, space_kind, kind, occurred_on, description, created_by, updated_by)
    values (v_from.space_id, v_from.space_kind, 'transfer', v_on, v_desc, v_uid, v_uid)
    returning id into v_out;
    insert into app.entry_lines (entry_id, space_id, role, account_id, amount)
    select v_out, v_from.space_id, r.role, r.account_id, r.amount
      from (values ('main'::app.line_role,    p_from_account, -p_amount),
                   ('counter'::app.line_role, p_to_account,    p_amount),
                   ('fee'::app.line_role,     p_from_account, -p_fee)) as r (role, account_id, amount)
     where r.amount <> 0;
    perform private.write_history(v_out, 'create', v_uid);
  else
    -- Antar ruang: pemanggil sudah terbukti anggota kedua ruang (get_account).
    if 'shared' <> all (array[v_from.space_kind, v_to.space_kind]) then
      raise exception using errcode = 'DK422', message = 'cross_space_not_allowed';
    end if;
    if 'kantor' = any (array[v_from.pocket, v_to.pocket]) then
      raise exception using errcode = 'DK422', message = 'cross_space_kantor';
    end if;
    v_link := gen_random_uuid();
    -- Deskripsi hanya di kaki ruang Pribadi; shared_note hanya di kaki ruang Bersama
    -- (keputusan pemilik #9). Ruang tujuan tidak melihat dompet sumber.
    insert into app.entries (space_id, space_kind, kind, occurred_on, description, shared_note,
                             link_id, direction, created_by, updated_by)
    values (v_from.space_id, v_from.space_kind, 'space_transfer', v_on,
            case when v_from.space_kind = 'personal' then v_desc end,
            case when v_from.space_kind = 'shared' then v_note end,
            v_link, 'out', v_uid, v_uid)
    returning id into v_out;
    insert into app.entry_lines (entry_id, space_id, role, account_id, amount)
    select v_out, v_from.space_id, r.role, p_from_account, r.amount
      from (values ('main'::app.line_role, -p_amount),
                   ('fee'::app.line_role,  -p_fee)) as r (role, amount)
     where r.amount <> 0;
    insert into app.entries (space_id, space_kind, kind, occurred_on, description, shared_note,
                             link_id, direction, created_by, updated_by)
    values (v_to.space_id, v_to.space_kind, 'space_transfer', v_on,
            case when v_to.space_kind = 'personal' then v_desc end,
            case when v_to.space_kind = 'shared' then v_note end,
            v_link, 'in', v_uid, v_uid)
    returning id into v_in;
    insert into app.entry_lines (entry_id, space_id, role, account_id, amount)
    values (v_in, v_to.space_id, 'main', p_to_account, p_amount);
    perform private.write_history(v_out, 'create', v_uid);
    perform private.write_history(v_in, 'create', v_uid);
  end if;

  perform private.assert_balance(p_from_account, -(p_amount + p_fee), p_allow_negative);
  set constraints all immediate;
  return private.idem_finish(v_uid, p_client_id, jsonb_build_object(
    'entry_id', v_out, 'linked_entry_id', v_in, 'link_id', v_link, 'version', 1,
    'warnings', '[]'::jsonb));
end $$;

-- ===== Ubah pemasukan/pengeluaran (dan saldo awal ≤ 7 hari) =====
create function api.update_entry(
  p_client_id        uuid,
  p_entry_id         uuid,
  p_expected_version int,
  p_account_id       uuid,
  p_amount           bigint,
  p_category_id      uuid,                    -- ganti-penuh: tanpa default (§9.1)
  p_occurred_on      date,                    -- NULL = tanggal lama
  p_description      text,
  p_reimbursable     boolean,
  p_allow_negative   boolean default false
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid  uuid := private.require_user();
  v_desc text := private.clean_text(p_description, 'description');
  v_e    app.entries%rowtype;
  v_old  app.entry_lines%rowtype;
  v_acc  app.accounts%rowtype;
  v_on   date;
  v_new  bigint;
  v_r    jsonb;
begin
  set constraints all deferred;
  v_r := private.idem_begin(v_uid, p_client_id, 'update_entry', private.req_hash(jsonb_build_object(
           'entry', p_entry_id, 'version', p_expected_version, 'account', p_account_id,
           'amount', p_amount, 'category', p_category_id, 'on', p_occurred_on, 'desc', v_desc,
           'reimbursable', coalesce(p_reimbursable, false))));
  if v_r is not null then
    return v_r;
  end if;
  perform private.check_amount(p_amount, 'amount');
  if p_account_id is null then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'account_id';
  end if;

  select * into v_e from app.entries where id = p_entry_id for update;
  if v_e.id is null then
    raise exception using errcode = 'DK404', message = 'entry_not_found';
  end if;
  if p_expected_version is null then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'expected_version';
  elsif v_e.version <> p_expected_version then
    raise exception using errcode = 'DK409', message = 'version_conflict';
  end if;
  if v_e.voided_at is not null then
    raise exception using errcode = 'DK422', message = 'entry_voided';
  end if;
  if v_e.kind not in ('income', 'expense', 'opening_balance') then
    raise exception using errcode = 'DK422', message = 'kind_not_editable';
  end if;
  select * into v_old from app.entry_lines where entry_id = v_e.id and role = 'main';
  perform private.lock_accounts(array[v_old.account_id, p_account_id]);
  v_acc := private.get_account(p_account_id, 'account_id');
  if v_acc.space_id <> v_e.space_id then
    raise exception using errcode = 'DK422', message = 'space_mismatch';
  end if;
  -- Dompet terarsip bersaldo 0 dan harus tetap 0 (keputusan pemilik #8).
  if exists (select 1 from app.accounts a
             where a.id in (v_old.account_id, p_account_id) and a.archived_at is not null) then
    raise exception using errcode = 'DK422', message = 'account_archived';
  end if;

  if v_e.kind = 'opening_balance' then
    -- Saldo awal: hanya nominal, akun tetap, maksimal 7 hari sejak dompet dibuat (spec §9.1).
    if p_account_id <> v_old.account_id or app.today() - (
         select (a.created_at at time zone 'Asia/Jakarta')::date
         from app.accounts a where a.id = v_old.account_id) > 7 then
      raise exception using errcode = 'DK422', message = 'opening_locked';
    end if;
    v_on := v_e.occurred_on;
    v_new := p_amount;
  else
    v_on := private.check_date(coalesce(p_occurred_on, v_e.occurred_on));
    if v_on < v_acc.opened_on then
      raise exception using errcode = 'DK422', message = 'before_opening';
    end if;
    if p_category_id is not null and not exists (
         select 1 from app.categories c
         where c.id = p_category_id and c.space_id = v_e.space_id
           and c.type::text = v_e.kind::text and c.archived_at is null) then
      raise exception using errcode = 'DK404', message = 'category_not_found';
    end if;
    if coalesce(p_reimbursable, false) and (v_e.kind <> 'expense' or v_e.space_kind <> 'personal') then
      raise exception using errcode = 'DK422', message = 'reimbursable_personal_expense_only';
    end if;
    v_new := case v_e.kind when 'income' then p_amount else -p_amount end;
  end if;

  update app.entries
     set occurred_on  = v_on,
         description  = case when kind = 'opening_balance' then null else v_desc end,
         category_id  = case when kind = 'opening_balance' then null else p_category_id end,
         reimbursable = case when kind = 'expense' then coalesce(p_reimbursable, false) else false end,
         version      = version + 1,
         updated_by   = v_uid,
         updated_at   = app.now()
   where id = v_e.id;
  delete from app.entry_lines where entry_id = v_e.id;
  insert into app.entry_lines (entry_id, space_id, role, account_id, amount)
  values (v_e.id, v_e.space_id, 'main', p_account_id, v_new);
  perform private.write_history(v_e.id, 'update', v_uid);

  if p_account_id = v_old.account_id then
    perform private.assert_balance(p_account_id, v_new - v_old.amount, p_allow_negative);
  else
    perform private.assert_balance(v_old.account_id, -v_old.amount, p_allow_negative);
    perform private.assert_balance(p_account_id, v_new, p_allow_negative);
  end if;

  set constraints all immediate;
  return private.idem_finish(v_uid, p_client_id, jsonb_build_object(
    'entry_id', v_e.id, 'version', v_e.version + 1, 'warnings', '[]'::jsonb));
end $$;

-- ===== Batalkan / pulihkan (space_transfer: kedua kaki, hanya pencatat) =====
create function private.set_void_state(
  p_client_id uuid, p_entry_id uuid, p_expected_version int, p_void boolean, p_allow_negative boolean
) returns jsonb
language plpgsql set search_path = '' as $$
declare
  v_uid  uuid := private.require_user();
  v_op   text := case when p_void then 'void_entry' else 'restore_entry' end;
  v_e    app.entries%rowtype;
  v_ids  uuid[];
  v_accs uuid[];
  v_acc  record;
  v_r    jsonb;
begin
  v_r := private.idem_begin(v_uid, p_client_id, v_op, private.req_hash(jsonb_build_object(
           'entry', p_entry_id, 'version', p_expected_version)));
  if v_r is not null then
    return v_r;
  end if;

  select * into v_e from app.entries where id = p_entry_id;
  if v_e.id is null then
    raise exception using errcode = 'DK404', message = 'entry_not_found';
  end if;
  if v_e.kind = 'space_transfer' then
    -- Edit/void hanya oleh pencatat; selain pencatat mendapat DK404 (spec §9.1, security A1).
    if v_e.created_by <> v_uid then
      raise exception using errcode = 'DK404', message = 'entry_not_found';
    end if;
    select array_agg(id order by id) into v_ids from app.entries where link_id = v_e.link_id;
  else
    v_ids := array[v_e.id];
  end if;
  perform 1 from app.entries where id = any (v_ids) order by id for update;
  select * into v_e from app.entries where id = p_entry_id;
  if p_expected_version is null then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'expected_version';
  elsif v_e.version <> p_expected_version then
    raise exception using errcode = 'DK409', message = 'version_conflict';
  end if;
  if (v_e.voided_at is not null) = p_void then
    raise exception using errcode = 'DK422',
      message = case when p_void then 'already_voided' else 'not_voided' end;
  end if;
  if p_void and v_e.kind = 'opening_balance' then
    raise exception using errcode = 'DK422', message = 'opening_locked';
  end if;
  if p_void and exists (select 1 from app.entries r
                         where r.reimburses_entry_id = any (v_ids) and r.voided_at is null) then
    raise exception using errcode = 'DK422', message = 'has_dependents';
  end if;
  if not p_void and v_e.voided_at < app.now() - interval '90 days' then
    raise exception using errcode = 'DK422', message = 'restore_window_closed';
  end if;

  select array_agg(distinct account_id order by account_id) into v_accs
    from app.entry_lines where entry_id = any (v_ids);
  perform private.lock_accounts(v_accs);
  if exists (select 1 from app.accounts a where a.id = any (v_accs) and a.archived_at is not null) then
    raise exception using errcode = 'DK422', message = 'account_archived';
  end if;

  update app.entries
     set voided_at  = case when p_void then app.now() end,
         voided_by  = case when p_void then v_uid end,
         version    = version + 1,
         updated_by = v_uid,
         updated_at = app.now()
   where id = any (v_ids);
  perform private.write_history(id, case when p_void then 'void' else 'restore' end::app.history_op, v_uid)
     from unnest(v_ids) as id;

  for v_acc in
    select l.account_id, sum(l.amount)::bigint as amt
    from app.entry_lines l where l.entry_id = any (v_ids) group by l.account_id
  loop
    perform private.assert_balance(v_acc.account_id,
            case when p_void then -v_acc.amt else v_acc.amt end, p_allow_negative);
  end loop;

  return private.idem_finish(v_uid, p_client_id, jsonb_build_object(
    'entry_id', v_e.id, 'version', v_e.version + 1, 'affected', to_jsonb(v_ids),
    'warnings', '[]'::jsonb));
end $$;

create function api.void_entry(
  p_client_id uuid, p_entry_id uuid, p_expected_version int, p_allow_negative boolean default false
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v jsonb;
begin
  set constraints all deferred;
  v := private.set_void_state(p_client_id, p_entry_id, p_expected_version, true, p_allow_negative);
  set constraints all immediate;
  return v;
end $$;

create function api.restore_entry(
  p_client_id uuid, p_entry_id uuid, p_expected_version int, p_allow_negative boolean default false
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v jsonb;
begin
  set constraints all deferred;
  v := private.set_void_state(p_client_id, p_entry_id, p_expected_version, false, p_allow_negative);
  set constraints all immediate;
  return v;
end $$;

-- ===== Sampah: hapus permanen entri batal sebelum 90 hari (keputusan pemilik #10) =====
-- Idempoten secara alami: panggilan kedua mendapat DK404 karena entri sudah tidak ada.
create function api.purge_entry(p_entry_id uuid, p_expected_version int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_user();
  v_e   app.entries%rowtype;
  v_ids uuid[];
  v_n   int;
begin
  set constraints all deferred;
  select * into v_e from app.entries where id = p_entry_id;
  if v_e.id is null or (v_e.kind = 'space_transfer' and v_e.created_by <> v_uid) then
    raise exception using errcode = 'DK404', message = 'entry_not_found';
  end if;
  if v_e.kind = 'space_transfer' then
    select array_agg(id order by id) into v_ids from app.entries where link_id = v_e.link_id;
  else
    v_ids := array[v_e.id];
  end if;
  perform 1 from app.entries where id = any (v_ids) order by id for update;
  select * into v_e from app.entries where id = p_entry_id;
  if p_expected_version is null then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'expected_version';
  elsif v_e.version <> p_expected_version then
    raise exception using errcode = 'DK409', message = 'version_conflict';
  end if;
  if v_e.voided_at is null then
    raise exception using errcode = 'DK422', message = 'not_voided';
  end if;
  if exists (select 1 from app.entries r where r.reimburses_entry_id = any (v_ids)) then
    raise exception using errcode = 'DK422', message = 'has_dependents';
  end if;
  v_n := private.purge_entries(v_ids, 'entry_purged');
  set constraints all immediate;
  return jsonb_build_object('affected', to_jsonb(v_ids), 'purged', v_n);
end $$;

-- ===== Cocokkan saldo: terima saldo nyata, DB menghitung selisih =====
create function api.reconcile_balance(p_client_id uuid, p_account_id uuid, p_target_balance bigint)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid   uuid := private.require_user();
  v_acc   app.accounts%rowtype;
  v_diff  bigint;
  v_entry uuid;
  v_r     jsonb;
begin
  set constraints all deferred;
  v_r := private.idem_begin(v_uid, p_client_id, 'reconcile_balance', private.req_hash(
           jsonb_build_object('account', p_account_id, 'target', p_target_balance)));
  if v_r is not null then
    return v_r;
  end if;
  if p_target_balance is null or abs(p_target_balance) > 10000000000000 then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'target_balance';
  end if;
  perform private.lock_accounts(array[p_account_id]);
  v_acc := private.get_account(p_account_id, 'account_id');
  if v_acc.archived_at is not null then
    raise exception using errcode = 'DK422', message = 'account_archived';
  end if;
  v_diff := p_target_balance - private.balance(v_acc.id);
  if v_diff <> 0 then
    insert into app.entries (space_id, space_kind, kind, occurred_on, created_by, updated_by)
    values (v_acc.space_id, v_acc.space_kind, 'adjustment', app.today(), v_uid, v_uid)
    returning id into v_entry;
    insert into app.entry_lines (entry_id, space_id, role, account_id, amount)
    values (v_entry, v_acc.space_id, 'main', v_acc.id, v_diff);
    perform private.write_history(v_entry, 'create', v_uid);
  end if;
  set constraints all immediate;
  return private.idem_finish(v_uid, p_client_id, jsonb_build_object(
    'entry_id', v_entry, 'version', 1, 'warnings', '[]'::jsonb));
end $$;

-- ===== Arsip dompet: hanya bila saldo 0 (keputusan pemilik #8); idempoten secara alami =====
create function api.archive_account(p_account_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_user();
  v_acc app.accounts%rowtype;
begin
  perform private.lock_accounts(array[p_account_id]);
  v_acc := private.get_account(p_account_id, 'account_id');
  if v_acc.archived_at is null then
    if private.balance(v_acc.id) <> 0 then
      raise exception using errcode = 'DK422', message = 'balance_not_zero';
    end if;
    update app.accounts set archived_at = app.now(), updated_at = app.now() where id = v_acc.id;
  end if;
  return jsonb_build_object('account_id', v_acc.id, 'archived', true);
end $$;

-- ===== Kategori =====
create function api.create_category(
  p_client_id uuid, p_space_id uuid, p_type app.category_type, p_name text, p_icon text,
  p_parent_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_user();
  v_id  uuid;
  v_r   jsonb;
begin
  v_r := private.idem_begin(v_uid, p_client_id, 'create_category', private.req_hash(jsonb_build_object(
           'space', p_space_id, 'type', p_type, 'name', btrim(p_name), 'icon', p_icon,
           'parent', p_parent_id)));
  if v_r is not null then
    return v_r;
  end if;
  perform app.assert_member(p_space_id);
  insert into app.categories (space_id, parent_id, type, name, icon)
  values (p_space_id, p_parent_id, p_type, btrim(p_name), p_icon)
  returning id into v_id;
  return private.idem_finish(v_uid, p_client_id, jsonb_build_object('category_id', v_id));
end $$;

-- ===== Anggaran (upsert; idempoten secara alami) =====
create function api.set_budget(
  p_space_id uuid, p_category_id uuid, p_month date, p_amount bigint, p_wajib boolean default false
) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.require_user();
begin
  perform app.assert_member(p_space_id);
  perform private.check_amount(p_amount, 'amount');
  if p_month is null or extract(day from p_month) <> 1 then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'month';
  end if;
  insert into app.budgets (space_id, category_id, month, amount, wajib, updated_by)
  values (p_space_id, p_category_id, p_month, p_amount, coalesce(p_wajib, false), v_uid)
  on conflict (space_id, category_id, month) do update
     set amount = excluded.amount, wajib = excluded.wajib,
         updated_by = excluded.updated_by, updated_at = app.now();
end $$;

create function api.delete_budget(p_space_id uuid, p_category_id uuid, p_month date) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_user();
  perform app.assert_member(p_space_id);
  delete from app.budgets
   where space_id = p_space_id and category_id = p_category_id and month = p_month;
end $$;

-- ===== Tagihan rutin =====
create function api.create_bill(
  p_client_id uuid, p_space_id uuid, p_name text, p_amount bigint, p_category_id uuid,
  p_day_of_month smallint, p_starts_on date, p_ends_on date default null,
  p_account_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_user();
  v_id  uuid;
  v_r   jsonb;
begin
  v_r := private.idem_begin(v_uid, p_client_id, 'create_bill', private.req_hash(jsonb_build_object(
           'space', p_space_id, 'name', btrim(p_name), 'amount', p_amount,
           'category', p_category_id, 'day', p_day_of_month, 'starts', p_starts_on,
           'ends', p_ends_on, 'account', p_account_id)));
  if v_r is not null then
    return v_r;
  end if;
  perform app.assert_member(p_space_id);
  perform private.check_amount(p_amount, 'amount');
  insert into app.bills (space_id, name, amount, category_id, account_id, day_of_month,
                         starts_on, ends_on, created_by)
  values (p_space_id, btrim(p_name), p_amount, p_category_id, p_account_id, p_day_of_month,
          p_starts_on, p_ends_on, v_uid)
  returning id into v_id;
  return private.idem_finish(v_uid, p_client_id, jsonb_build_object('bill_id', v_id));
end $$;

-- Bayar tagihan = pengeluaran berkategori tagihan, ditautkan ke kemunculannya.
create function api.post_bill_occurrence(
  p_client_id uuid, p_occurrence_id uuid, p_account_id uuid default null,
  p_occurred_on date default null, p_allow_negative boolean default false
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_user();
  v_o   app.bill_occurrences%rowtype;
  v_b   app.bills%rowtype;
  v_res jsonb;
  v_r   jsonb;
begin
  v_r := private.idem_begin(v_uid, p_client_id, 'post_bill_occurrence', private.req_hash(
           jsonb_build_object('occurrence', p_occurrence_id, 'account', p_account_id,
                              'on', p_occurred_on)));
  if v_r is not null then
    return v_r;
  end if;
  select * into v_o from app.bill_occurrences where id = p_occurrence_id for update;
  if v_o.id is null then
    raise exception using errcode = 'DK404', message = 'bill_not_found';
  end if;
  if v_o.skipped_at is not null or (v_o.entry_id is not null and exists (
       select 1 from app.entries e where e.id = v_o.entry_id and e.voided_at is null)) then
    raise exception using errcode = 'DK422', message = 'already_posted';
  end if;
  select * into v_b from app.bills where id = v_o.bill_id;
  -- Panggil create_entry dengan client_id turunan agar kunci entri unik per pembayaran.
  v_res := api.create_entry(
    p_client_id      => gen_random_uuid(),
    p_space_id       => v_o.space_id,
    p_account_id     => coalesce(p_account_id, v_b.account_id),
    p_kind           => 'expense',
    p_amount         => v_o.amount,
    p_category_id    => v_b.category_id,
    p_occurred_on    => p_occurred_on,
    p_description    => v_b.name,
    p_allow_negative => p_allow_negative);
  update app.bill_occurrences set entry_id = (v_res ->> 'entry_id')::uuid where id = v_o.id;
  return private.idem_finish(v_uid, p_client_id, (v_res - 'replayed')
    || jsonb_build_object('occurrence_id', v_o.id));
end $$;

-- Arsip tagihan: kemunculan terbuka dilewati, tidak dihitung lagi di aman dipakai.
create function api.archive_bill(p_bill_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_user();
  v_b   app.bills%rowtype;
  v_n   int;
begin
  select * into v_b from app.bills where id = p_bill_id for update;
  if v_b.id is null then
    raise exception using errcode = 'DK404', message = 'bill_not_found';
  end if;
  if v_b.archived_at is null then
    update app.bills set archived_at = app.now(), updated_at = app.now() where id = v_b.id;
  end if;
  update app.bill_occurrences set skipped_at = app.now()
   where bill_id = v_b.id and entry_id is null and skipped_at is null;
  get diagnostics v_n = row_count;
  return jsonb_build_object('bill_id', v_b.id, 'skipped', v_n);
end $$;

-- ===== Hari tanpa pengeluaran =====
create function api.mark_no_spend_day(p_space_id uuid, p_on date default null) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.require_user();
begin
  perform app.assert_member(p_space_id);
  insert into app.no_spend_days (space_id, on_date, marked_by)
  values (p_space_id, private.check_date(p_on), v_uid)
  on conflict (space_id, on_date) do nothing;
end $$;

-- ===== Profil =====
-- Rancangan awal. Tidak pernah dibuat: diganti `api.update_profile_name(p_display_name)` (migrasi 0165,
-- hanya nama + initial; payday_day tidak disentuh). Lihat "Catatan Profil" di §16.
create function api.update_profile(p_display_name text, p_initial text, p_payday_day smallint)
returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.require_user();
begin
  update app.profiles
     set display_name = btrim(p_display_name), initial = p_initial,
         payday_day = p_payday_day, updated_at = app.now()
   where user_id = v_uid;
end $$;

-- ===== Akun pertama (keputusan pemilik #5): user sudah ada, email = app.settings.owner_email =====
create function api.bootstrap_owner(p_display_name text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_user();
  v_hh  uuid;
begin
  v_hh := private.provision_user(v_uid, p_display_name, null, null);
  return jsonb_build_object('household_id', v_hh);
end $$;

-- ===== Undangan (token mentah tidak pernah masuk DB; yang dikirim hash SHA-256) =====
create function api.create_invitation(p_email text, p_token_hash bytea) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_user();
  v_hh  uuid;
  v_id  uuid;
  v_now timestamptz := app.now();
begin
  select s.household_id into v_hh
    from app.spaces s join app.space_members m on m.space_id = s.id
   where s.kind = 'shared' and m.user_id = v_uid and m.role = 'owner';
  if v_hh is null then
    raise exception using errcode = 'DK404', message = 'household_not_found';
  end if;
  if (select count(*) from app.space_members m join app.spaces s on s.id = m.space_id
      where s.kind = 'shared') >= 2 then
    raise exception using errcode = 'DK422', message = 'user_limit';
  end if;
  -- Undangan terbuka yang kedaluwarsa dicabut otomatis; yang masih berlaku menolak undangan baru
  -- (pakai api.resend_invitation untuk mengganti).
  update app.invitations set revoked_at = v_now, revoke_reason = 'expired'
   where household_id = v_hh and used_at is null and revoked_at is null and expires_at <= v_now;
  insert into app.invitations (household_id, email, token_hash, created_by, created_at, expires_at)
  values (v_hh, lower(btrim(p_email)), p_token_hash, v_uid, v_now, v_now + interval '72 hours')
  returning id into v_id;
  return jsonb_build_object('invitation_id', v_id, 'expires_at', v_now + interval '72 hours');
end $$;

create function api.revoke_invitation(p_invitation_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.require_user();
begin
  update app.invitations set revoked_at = app.now(), revoke_reason = 'revoked'
   where id = p_invitation_id and created_by = v_uid and used_at is null and revoked_at is null;
  if not found then
    raise exception using errcode = 'DK404', message = 'invitation_not_found';
  end if;
end $$;

-- Kirim ulang: cabut undangan terbuka (alasan 'resent'), buat yang baru; email boleh dikoreksi.
create function api.resend_invitation(p_invitation_id uuid, p_email text, p_token_hash bytea)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_user();
  v     app.invitations%rowtype;
begin
  select * into v from app.invitations
   where id = p_invitation_id and created_by = v_uid and used_at is null and revoked_at is null
   for update;
  if v.id is null then
    raise exception using errcode = 'DK404', message = 'invitation_not_found';
  end if;
  update app.invitations set revoked_at = app.now(), revoke_reason = 'resent' where id = v.id;
  return api.create_invitation(coalesce(nullif(btrim(p_email), ''), v.email), p_token_hash);
end $$;

-- Pra-login: tanpa app.user_id. Policy invitations mencocokkan GUC app.invite_token_hash.
create function api.invitation_peek(p_token_hash bytea) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v app.invitations%rowtype;
begin
  perform pg_catalog.set_config('app.invite_token_hash', pg_catalog.encode(p_token_hash, 'hex'), true);
  select * into v from app.invitations where token_hash = p_token_hash;
  if v.id is null or v.used_at is not null or v.revoked_at is not null or v.expires_at <= app.now() then
    raise exception using errcode = 'DK404', message = 'invitation_not_found';
  end if;
  return jsonb_build_object('email', v.email, 'expires_at', v.expires_at);
end $$;

-- Pra-login: penerima menolak, undangan hangus (keputusan pemilik #3).
create function api.decline_invitation(p_token_hash bytea) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_read_committed();
  perform pg_catalog.set_config('app.invite_token_hash', pg_catalog.encode(p_token_hash, 'hex'), true);
  update app.invitations set revoked_at = app.now(), revoke_reason = 'declined'
   where token_hash = p_token_hash and used_at is null and revoked_at is null
     and expires_at > app.now();
  if not found then
    raise exception using errcode = 'DK404', message = 'invitation_not_found';
  end if;
end $$;

-- Dipanggil di withUser user baru SETELAH akun diamankan (faktor kuat + kode pemulihan).
-- user_id diambil dari konteks, bukan parameter.
create function api.accept_invitation(p_token_hash bytea, p_display_name text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_user();
  v     app.invitations%rowtype;
begin
  perform pg_catalog.set_config('app.invite_token_hash', pg_catalog.encode(p_token_hash, 'hex'), true);
  select * into v from app.invitations where token_hash = p_token_hash for update;
  if v.id is null or v.used_at is not null or v.revoked_at is not null or v.expires_at <= app.now() then
    raise exception using errcode = 'DK404', message = 'invitation_not_found';
  end if;
  perform private.provision_user(v_uid, p_display_name, v.household_id, v.email);
  update app.invitations set used_at = app.now(), used_by = v_uid where id = v.id;
  return jsonb_build_object('household_id', v.household_id);
end $$;
```

Belum ditulis di draf ini (pola sama, test-first di M1): `api.update_transfer`, `api.move_entry_to_space` ("Pindahkan ke ruang lain", void + buat ulang atomik), `api.update_category`/`archive_category`, `api.update_bill`, `api.skip_bill_occurrence`, `api.create_reimbursement`, `api.open_reimbursables` (daftar talangan terbuka), `api.suggest_categories`, ekspor CSV (M2). `api.archive_account`, `api.archive_bill`, `api.trash_list`, dan `api.purge_entry` sudah ditulis di putaran 2.

Fungsi yang idempoten secara alami (tanpa `p_client_id`) bertambah: `archive_account`, `archive_bill` (panggilan kedua tidak mengubah apa pun), `purge_entry` (panggilan kedua `DK404`), dan fungsi undangan.

## 10. Job, audit, dan cek kualitas data

- Job dimiliki `dompetku_owner` (DEFINER) dan hanya bisa dieksekusi `dompetku_worker`. Kredensial web yang bocor tidak bisa memurge data (round2 backend A3).
- `purge_voided` dan `api.purge_entry` memakai satu fungsi `private.purge_entries`: tombstone dulu, lalu hapus entri (lines dan history ikut cascade, GUC `dompetku.purge` dinyalakan lokal). Pasangan `space_transfer` dipurge berdua. Entri yang dirujuk `reimburses_entry_id` dilewati. Tanpa tabel sementara, sehingga tidak ada relasi tak berskema di fungsi DEFINER.
- `purge_unfinished_users`: user tanpa profil yang dibuat lebih dari 72 jam lalu dihapus (sesi, akun, faktor, dan kode pemulihan ikut cascade di tabel Better Auth); jumlahnya dicatat di audit.
- `audit.log` mengambil `user_id` dari `app.current_user_id()`, bukan dari parameter, dan hanya menerima `space_id` milik ruang pemanggil. Nama event dan kunci `meta` dibatasi CHECK tabel (§6). Event pra-login (`login_failed`, `password_reset_requested`) tersimpan tanpa `user_id`. Batasnya sama dengan RLS (§4): web yang dikuasai penyerang tetap bisa mengisi `app.user_id` sembarang.
- `dq_run` milik `dompetku_auditor`; keluaran hanya id cek dan jumlah pelanggaran, tanpa nominal. Draf memuat DQ01, DQ04, DQ04b, DQ06, DQ09, DQ10; DQ02 (checkpoint), DQ03, DQ05, DQ07, DQ08 ditambah saat tabelnya ada (data-engineer §3).

```sql
-- migrate:up
-- ===== Provisioning user (owner, BYPASSRLS): bootstrap CLI dan terima undangan =====
-- p_household_id NULL = akun pertama (email harus app.settings.owner_email).
create function private.provision_user(
  p_user_id uuid, p_display_name text, p_household_id uuid, p_expected_email text
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_hh       uuid := p_household_id;
  v_shared   uuid;
  v_personal uuid;
  v_role     app.member_role := 'member';
  v_name     text := nullif(btrim(p_display_name), '');
  v_email    text;
  v_verified boolean;
begin
  perform private.require_read_committed();
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('dompetku.user_cap'));
  select lower(u.email), u."emailVerified" into v_email, v_verified
    from auth."user" u where u.id = p_user_id;
  if v_email is null then
    raise exception using errcode = 'DK404', message = 'user_not_found';
  end if;
  if exists (select 1 from app.profiles p where p.user_id = p_user_id) then
    raise exception using errcode = 'DK422', message = 'already_provisioned';
  end if;
  if (select count(*) from app.profiles) >= 2 then
    raise exception using errcode = 'DK422', message = 'user_limit';
  end if;
  if not v_verified then
    raise exception using errcode = 'DK422', message = 'email_unverified';
  end if;
  -- Akun dianggap aman bila kode pemulihan sudah dibuat (langkah terakhir /amankan).
  if not exists (select 1 from auth.recovery_codes rc
                 where rc.user_id = p_user_id and rc.used_at is null) then
    raise exception using errcode = 'DK422', message = 'not_secured';
  end if;
  if v_name is null or length(v_name) > 40 then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'display_name';
  end if;
  if v_hh is null then
    if exists (select 1 from app.households) then
      raise exception using errcode = 'DK422', message = 'household_exists';
    end if;
    if not exists (select 1 from app.settings s where s.key = 'owner_email' and s.value = v_email) then
      raise exception using errcode = 'DK422', message = 'not_owner';
    end if;
    -- Bootstrap pemilik: buat rumah tangga + ruang Bersama (hanya sekali, indeks singleton).
    insert into app.households (name) values ('Rumah') returning id into v_hh;
    insert into app.spaces (household_id, kind) values (v_hh, 'shared') returning id into v_shared;
    v_role := 'owner';
  else
    if v_email is distinct from p_expected_email then
      raise exception using errcode = 'DK422', message = 'invitation_email_mismatch';
    end if;
    select id into v_shared from app.spaces where household_id = v_hh and kind = 'shared';
  end if;
  insert into app.spaces (household_id, kind, owner_user_id)
  values (v_hh, 'personal', p_user_id) returning id into v_personal;
  insert into app.space_members (space_id, user_id, role)
  values (v_personal, p_user_id, 'owner'), (v_shared, p_user_id, v_role);
  insert into app.profiles (user_id, display_name, initial)
  values (p_user_id, v_name, upper(left(v_name, 1)));
  insert into audit.events (user_id, event, space_id)
  values (p_user_id, 'space_member_change', v_shared);
  return v_hh;
end $$;

-- ===== Audit: satu-satunya jalan tulis untuk web/worker =====
-- user_id dari konteks request (tidak bisa dipalsukan lewat parameter); space_id hanya ruang sendiri.
create function audit.log(
  p_event text, p_ip inet default null, p_user_agent text default null,
  p_space_id uuid default null, p_meta jsonb default '{}'::jsonb
) returns void
language sql security definer set search_path = '' as $$
  insert into audit.events (event, user_id, ip, user_agent, space_id, meta)
  values (p_event, app.current_user_id(), p_ip, left(p_user_agent, 200),
          case when p_space_id = any (app.my_space_ids()) then p_space_id end,
          coalesce(p_meta, '{}'::jsonb))
$$;

-- ===== Purge entri (owner): dipakai jobs.purge_voided dan api.purge_entry =====
create function private.purge_entries(p_ids uuid[], p_event text) returns int
language plpgsql security definer set search_path = '' as $$
declare v_n int;
begin
  perform pg_catalog.set_config('dompetku.purge', 'on', true);
  -- Tombstone dari baris yang benar-benar terhapus (DELETE memeriksa ulang voided_at sesudah
  -- menunggu lock), jadi entri yang dipulihkan paralel tidak mendapat tombstone (review S5).
  with d as (
    delete from app.entries e where e.id = any (p_ids) and e.voided_at is not null
    returning e.id, e.link_id, e.space_id, e.kind, e.occurred_on, e.voided_at, e.voided_by
  ), t as (
    insert into app.entry_tombstones (entry_id, link_id, space_id, kind, occurred_on, voided_at, voided_by)
    select * from d
    on conflict (entry_id) do nothing
  )
  select count(*) into v_n from d;
  perform pg_catalog.set_config('dompetku.purge', 'off', true);
  if v_n > 0 then
    insert into audit.events (user_id, event, meta)
    values (app.current_user_id(), p_event, jsonb_build_object('count', v_n));
  end if;
  return v_n;
end $$;

-- ===== Job (EXECUTE hanya dompetku_worker) =====
-- Kemunculan tagihan s.d. p_through; tanggal 29 sampai 31 jatuh ke hari terakhir bulan pendek.
-- Mulai dari bulan tagihan dibuat (WIB) bila starts_on lebih awal: bulan lalu dilewati (keputusan #6).
create function jobs.materialize_bills(p_through date default null) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_through date := coalesce(p_through, (app.today() + interval '1 month')::date);
  v_n int;
begin
  insert into app.bill_occurrences (space_id, bill_id, due_on, amount)
  select b.space_id, b.id,
         least(m + (b.day_of_month - 1), (m + interval '1 month')::date - 1), b.amount
  from app.bills b
  cross join lateral (
    select greatest(b.starts_on,
                    date_trunc('month', b.created_at at time zone 'Asia/Jakarta')::date) as first_on
  ) f
  cross join lateral (
    select g::date as m
    from generate_series(
      date_trunc('month', f.first_on)::timestamp, v_through::timestamp, interval '1 month') g
  ) months
  where b.archived_at is null
    and least(m + (b.day_of_month - 1), (m + interval '1 month')::date - 1)
        between f.first_on and least(coalesce(b.ends_on, v_through), v_through)
  on conflict (bill_id, due_on) do nothing;
  get diagnostics v_n = row_count;
  return v_n;
end $$;

-- Purge entri batal > 90 hari: tombstone dulu, lalu hapus (lines + history ikut cascade).
create function jobs.purge_voided() returns int
language plpgsql security definer set search_path = '' as $$
declare v_ids uuid[];
begin
  -- Kunci urut id (sama dengan void/restore); baris yang dipulihkan paralel diperiksa ulang
  -- sesudah lock (READ COMMITTED) dan tidak ikut (review S5).
  select coalesce(array_agg(x.id), '{}') into v_ids
  from (
    select e.id
    from app.entries e
    where e.voided_at < app.now() - interval '90 days'
      and not exists (select 1 from app.entries r where r.reimburses_entry_id = e.id)
      and (e.link_id is null or not exists (
            select 1 from app.entries p
            where p.link_id = e.link_id
              and (p.voided_at is null or p.voided_at >= app.now() - interval '90 days')))
    order by e.id
    for update of e
  ) x;
  return private.purge_entries(v_ids, 'purge_voided');
end $$;

-- Akun setengah jadi (tanpa profil) > 72 jam (keputusan pemilik #3).
-- Tabel Better Auth (session, account, passkey, twoFactor) memakai FK on delete cascade ke user.
create function jobs.purge_unfinished_users() returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_ids uuid[];
  v_n   int;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('dompetku.user_cap'));
  select coalesce(array_agg(u.id), '{}') into v_ids
    from auth."user" u
   where not exists (select 1 from app.profiles p where p.user_id = u.id)
     and u."createdAt" < app.now() - interval '72 hours';
  delete from app.product_events where user_id = any (v_ids);
  delete from app.idempotency_keys where user_id = any (v_ids);
  delete from auth."user" where id = any (v_ids);
  get diagnostics v_n = row_count;
  if v_n > 0 then
    insert into audit.events (event, meta)
    values ('unfinished_user_purged', jsonb_build_object('count', v_n));
  end if;
  return v_n;
end $$;

create function jobs.purge_idempotency() returns int
language plpgsql security definer set search_path = '' as $$
declare v_n int;
begin
  delete from app.idempotency_keys where created_at < app.now() - interval '30 days';
  get diagnostics v_n = row_count;
  return v_n;
end $$;

create function jobs.purge_audit() returns int
language plpgsql security definer set search_path = '' as $$
declare v_n int;
begin
  perform pg_catalog.set_config('dompetku.purge', 'on', true);
  delete from audit.events where at < app.now() - interval '1 year';
  get diagnostics v_n = row_count;
  return v_n;
end $$;

-- ===== Cek kualitas data (milik dompetku_auditor, keluaran tanpa nominal) =====
create function private.dq_run()
returns table (check_id text, severity text, violations int)
language sql stable security definer set search_path = '' as $$
  -- DQ01 saldo view = Σ ulang lines (query independen dari view)
  select 'DQ01', 'error', count(*)::int from (
    select a.id from app.accounts a
    left join app.entry_lines l on l.account_id = a.id
    left join app.entries e on e.id = l.entry_id and e.voided_at is null
    group by a.id
    having coalesce(sum(case when e.id is not null then l.amount end), 0)
           <> (select ab.balance from app.account_balances ab where ab.account_id = a.id)
  ) x
  union all
  -- DQ04 transfer satu ruang: Σ = −fee
  select 'DQ04', 'error', count(*)::int from (
    select e.id from app.entries e join app.entry_lines l on l.entry_id = e.id
    where e.kind = 'transfer' group by e.id
    having sum(l.amount) <> coalesce(sum(l.amount) filter (where l.role = 'fee'), 0)
  ) x
  union all
  -- DQ04b pasangan space_transfer: 2 kaki, Σ main = 0, status void seragam
  select 'DQ04b', 'error', count(*)::int from (
    select e.link_id from app.entries e
    join app.entry_lines l on l.entry_id = e.id and l.role = 'main'
    where e.kind = 'space_transfer' group by e.link_id
    having count(*) <> 2 or sum(l.amount) <> 0 or count(distinct (e.voided_at is null)) <> 1
  ) x
  union all
  -- DQ06 version = jumlah history
  select 'DQ06', 'warn', count(*)::int from app.entries e
  where e.version <> (select count(*) from app.entry_history h where h.entry_id = e.id)
  union all
  -- DQ09 line menunjuk akun ruang lain
  select 'DQ09', 'error', count(*)::int from app.entry_lines l
  join app.accounts a on a.id = l.account_id where a.space_id <> l.space_id
  union all
  -- DQ10 purge macet
  select 'DQ10', 'warn', count(*)::int from app.entries e
  where e.voided_at < app.now() - interval '97 days'
$$;

create function jobs.dq_reconcile()
returns table (check_id text, severity text, violations int)
language sql security definer set search_path = '' as $$
  select * from private.dq_run()
$$;
```

## 11. RLS dan hak

| Tabel                                                                                                                        | `dompetku_web`   | `dompetku_api`         | Policy                                                                    |
| ---------------------------------------------------------------------------------------------------------------------------- | ---------------- | ---------------------- | ------------------------------------------------------------------------- |
| `accounts`, `categories`, `entries`, `entry_lines`, `entry_history`, `bills`, `bill_occurrences`, `budgets`, `no_spend_days` | SELECT           | SELECT + DML terbatas  | `space_id = any(app.my_space_ids())`                                      |
| `entry_tombstones`                                                                                                           | SELECT           | -                      | anggota ruang                                                             |
| `spaces`, `space_members`, `households`                                                                                      | SELECT           | SELECT                 | anggota ruang                                                             |
| `profiles`                                                                                                                   | SELECT           | SELECT, UPDATE         | `user_id = app.current_user_id()`; nama pasangan lewat `app.space_roster` |
| `idempotency_keys`                                                                                                           | -                | SELECT, INSERT, UPDATE | `user_id = app.current_user_id()`                                         |
| `invitations`                                                                                                                | -                | SELECT, INSERT, UPDATE | pembuat, atau pemegang hash token (GUC lokal)                             |
| `product_events`                                                                                                             | SELECT, INSERT   | -                      | `user_id = app.current_user_id()`                                         |
| `audit.events`                                                                                                               | SELECT           | -                      | `user_id = app.current_user_id()`; tulis lewat `audit.log()`              |
| `app.settings`, `jobs.job_runs`                                                                                              | settings: SELECT | settings: SELECT       | tanpa RLS (tanpa data user)                                               |

Semua tabel `app` dan `audit` (kecuali `app.settings`) `ENABLE` + `FORCE ROW LEVEL SECURITY`. Policy memakai `(select app.my_space_ids())::uuid[]` agar dievaluasi sekali per query (initplan).

FORCE tidak berpengaruh pada `dompetku_owner`: pemilik tabel punya BYPASSRLS. Fungsi DEFINER milik owner (trigger, cek bentuk, provisioning, purge, `audit.log`, `jobs.*`) melewati RLS sepenuhnya. Kontrol yang sebenarnya adalah daftar tertutup fungsi itu (tes katalog #5), yang menjadi penghalang merge di CI. FORCE tetap dipasang agar tabel baru yang lupa diberi policy tertutup untuk role lain.

Fungsi `api.*` DEFINER baru di migrasi berikutnya awalnya dimiliki `dompetku_owner` (BYPASSRLS). Setiap file migrasi yang menyentuh skema `api` diakhiri `select private.own_api_functions();` (template file dbmate), yang memindahkan kepemilikan ke `dompetku_api` dan memberi `EXECUTE` ke web. Tes katalog #5 menangkap yang lupa.

```sql
-- migrate:up
-- ===== RLS: aktif dan dipaksa di semua tabel domain =====
do $$
declare t text;
begin
  foreach t in array array[
    'app.households', 'app.spaces', 'app.space_members', 'app.profiles', 'app.accounts',
    'app.categories', 'app.entries', 'app.entry_lines', 'app.entry_history', 'app.entry_tombstones',
    'app.idempotency_keys', 'app.bills', 'app.bill_occurrences', 'app.budgets',
    'app.no_spend_days', 'app.invitations', 'app.product_events', 'audit.events']
  loop
    execute format('alter table %s enable row level security', t);
    execute format('alter table %s force row level security', t);
  end loop;
end $$;

-- Pola ruang: baca untuk web, tulis hanya dompetku_api (lewat fungsi api.*).
do $$
declare t text;
begin
  foreach t in array array[
    'app.accounts', 'app.categories', 'app.entries', 'app.entry_lines', 'app.entry_history',
    'app.bills', 'app.bill_occurrences', 'app.budgets', 'app.no_spend_days']
  loop
    execute format(
      'create policy member_read on %s for select to dompetku_web, dompetku_api
         using (space_id = any ((select app.my_space_ids())::uuid[]))', t);
    execute format(
      'create policy member_write on %s for all to dompetku_api
         using (space_id = any ((select app.my_space_ids())::uuid[]))
         with check (space_id = any ((select app.my_space_ids())::uuid[]))', t);
  end loop;
end $$;

create policy member_read on app.entry_tombstones for select to dompetku_web
  using (space_id = any ((select app.my_space_ids())::uuid[]));

create policy member_read on app.spaces for select to dompetku_web, dompetku_api
  using (id = any ((select app.my_space_ids())::uuid[]));
create policy member_read on app.space_members for select to dompetku_web, dompetku_api
  using (space_id = any ((select app.my_space_ids())::uuid[]));
create policy member_read on app.households for select to dompetku_web, dompetku_api
  using (id in (select s.household_id from app.spaces s));

create policy own_read on app.profiles for select to dompetku_web, dompetku_api
  using (user_id = (select app.current_user_id()));
create policy own_update on app.profiles for update to dompetku_api
  using (user_id = (select app.current_user_id()))
  with check (user_id = (select app.current_user_id()));

create policy own on app.idempotency_keys for all to dompetku_api
  using (user_id = (select app.current_user_id()))
  with check (user_id = (select app.current_user_id()));

-- Undangan: pembuatnya, atau pemegang token (GUC lokal diisi api.invitation_peek/accept).
create policy creator_or_token on app.invitations for all to dompetku_api
  using (created_by = (select app.current_user_id())
         or token_hash = decode(nullif(current_setting('app.invite_token_hash', true), ''), 'hex'))
  with check (created_by = (select app.current_user_id())
         or token_hash = decode(nullif(current_setting('app.invite_token_hash', true), ''), 'hex'));

create policy own on app.product_events for all to dompetku_web
  using (user_id = (select app.current_user_id()))
  with check (user_id = (select app.current_user_id()));

create policy own_read on audit.events for select to dompetku_web
  using (user_id = (select app.current_user_id()));

-- ===== Hak tabel =====
grant select on app.households, app.spaces, app.space_members, app.profiles, app.accounts,
  app.categories, app.entries, app.entry_lines, app.entry_history, app.entry_tombstones,
  app.bills, app.bill_occurrences, app.budgets, app.no_spend_days,
  app.account_balances, app.report_lines, app.bill_schedule
  to dompetku_web, dompetku_api;
grant select, insert on app.product_events to dompetku_web;
grant select on audit.events to dompetku_web;

grant insert, update         on app.accounts, app.categories, app.entries, app.bills,
                                app.bill_occurrences, app.invitations, app.idempotency_keys
                                to dompetku_api;
grant select                 on app.invitations, app.idempotency_keys to dompetku_api;
grant insert, delete         on app.entry_lines, app.no_spend_days to dompetku_api;
grant insert                 on app.entry_history to dompetku_api;
grant insert, update, delete on app.budgets to dompetku_api;
grant update                 on app.profiles to dompetku_api;

grant select on all tables in schema app to dompetku_auditor;
grant select, insert, update on jobs.job_runs to dompetku_worker;

-- ===== Kepemilikan & EXECUTE fungsi =====
-- Fungsi tulis api.* dan helper-nya milik dompetku_api (NOBYPASSRLS: tetap dipagari policy).
-- ALTER OWNER butuh hak CREATE di skema; diberikan sementara lalu dicabut.
-- Dipanggil di akhir setiap file migrasi yang menyentuh skema api (template dbmate).
create function private.own_api_functions() returns int
language plpgsql set search_path = '' as $$
declare
  f   regprocedure;
  v_n int := 0;
begin
  execute 'grant create on schema api, private to dompetku_api';
  for f in
    select p.oid::regprocedure from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where p.proowner <> 'dompetku_api'::regrole
      and ((n.nspname = 'api' and p.prosecdef)
        or (n.nspname = 'private' and p.proname in (
              'require_user', 'req_hash', 'idem_begin', 'idem_finish', 'lock_accounts',
              'get_account', 'balance', 'assert_balance', 'entry_snapshot', 'write_history',
              'check_date', 'check_amount', 'clean_text', 'set_void_state')))
  loop
    execute pg_catalog.format('alter function %s owner to dompetku_api', f);
    v_n := v_n + 1;
  end loop;
  for f in
    select p.oid::regprocedure from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'api'
  loop
    execute pg_catalog.format('grant execute on function %s to dompetku_web', f);
  end loop;
  execute 'revoke create on schema api, private from dompetku_api';
  return v_n;
end $$;
select private.own_api_functions();

grant create on schema private, jobs to dompetku_auditor;
alter function private.dq_run() owner to dompetku_auditor;
alter function jobs.dq_reconcile() owner to dompetku_auditor;
grant usage on schema jobs to dompetku_auditor;
revoke create on schema private, jobs from dompetku_auditor;

grant execute on function app.my_space_ids(), app.space_roster(uuid), app.assert_member(uuid),
  app.report_class(app.entry_kind, app.line_role, app.pocket, app.space_kind,
                   app.entry_direction, boolean)
  to dompetku_web, dompetku_api, dompetku_auditor;
grant execute on function private.provision_user(uuid, text, uuid, text),
  private.purge_entries(uuid[], text) to dompetku_api;
grant execute on function audit.log(text, inet, text, uuid, jsonb) to dompetku_web, dompetku_worker;

do $$
declare f regprocedure;
begin
  for f in
    select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'jobs'
  loop
    execute format('grant execute on function %s to dompetku_worker', f);
  end loop;
end $$;
```

## 12. Migrasi

- Tool: **dbmate** (biner tunggal multi-arch, SQL murni, satu transaksi per file, dump `schema.sql` untuk review diff) (spec §9.1).
- Lokasi usulan: `packages/db/migrations/NNNN_nama.sql`, satu blok `-- migrate:up` per file. Blok di dokumen ini dipecah menjadi file 0001 sampai 0008 sesuai urutan bagian.
- Maju-saja di produksi; `-- migrate:down` hanya untuk lokal. Expand/contract: kolom baru nullable/ber-default, fungsi `api.*` kompatibel mundur (argumen baru ber-default atau `_v2`), contract setelah ≥ 1 rilis stabil.
- Perubahan fungsi = `create or replace` utuh di file baru. Indeks `concurrently` memakai `-- migrate:up transaction:false`.
- Pembungkus migrasi: `flock` di host + `pg_advisory_lock`, `pg_create_restore_point` sebelum migrasi (round2 backend B1).
- Menambah nilai enum (`entry_kind` untuk utang, valuasi) memakai `alter type ... add value` di file tersendiri.
- CI: `pg_dump` versi 17, `kysely-codegen` (override `int8` → `number`, `date` → `string`), diff `schema.sql`, job `compat-n-1`.

Konfigurasi Postgres yang terkait skema (spec §9.1; round2 backend §2.3):

```
timezone = 'UTC'
password_encryption = scram-sha-256
log_statement = 'ddl'
log_parameter_max_length = 0
log_parameter_max_length_on_error = 0
archive_timeout = 300
default_transaction_isolation = 'read committed'
log_connections = on
log_disconnections = on
shared_preload_libraries = 'pgaudit'
pgaudit.role = 'dompetku_auditlog'
pgaudit.log_parameter = off
```

**Akses DB manual** (spec §9.5, review security): sesi `psql` sebagai superuser atau `dompetku_owner` tidak lewat `audit.log` dan bisa mengubah data. Mekanismenya:

- `log_connections`/`log_disconnections` mencatat setiap sesi; `pgaudit` dengan audit objek lewat role `dompetku_auditlog` (nologin, diberi hak semua tabel `app`, `audit`, `auth`) ditambah `alter role postgres set pgaudit.log = 'all'` dan `alter role dompetku_owner set pgaudit.log = 'write, ddl, role'`. Container `migrate` **tidak** menimpa `pgaudit.log` (diubah di S2, 2026-10-31): parameter itu hanya bisa diset superuser, dan memberi `dompetku_owner` hak `SET` atasnya berarti owner bisa mematikan auditnya sendiri. Migrasi tercatat dengan setelan owner `write, ddl, role`; volumenya kecil. Image Postgres resmi tidak memuat pgaudit; image dibangun dengan paket `postgresql-17-pgaudit` (M0b).
- Log Postgres dikirim ke luar VM DB (tujuan log di TRD §3.7), sehingga sesi admin tidak bisa menghapus jejaknya sendiri. **Belum ada (ditunda, TRD §3.7):** sampai saat itu root di VM DB bisa menghapus log lokal dan baris `audit.events`; jejak di luar VM hanya email Healthchecks dari `dompetku-psql`.
- Akses manual hanya lewat skrip host `dompetku-psql`: menulis `audit.events` (`db_manual_access`, `meta.via = 'cli'`) sebelum membuka sesi dan mengirim alert ke email pemilik. Koneksi superuser atau owner yang tidak didahului event itu (dicocokkan dari log koneksi) memicu alert anomali (ditunda, lihat §16 "Catatan pasca-S7").

## 13. Daftar tes pgTAP

Semua tes isolasi berjalan sebagai `dompetku_web`/`dompetku_api` dengan helper `tests.as_user(uid)`, bukan superuser. Tes memanggil fungsi `api.*`, bukan insert mentah.

**Katalog** (otomatis mencakup objek baru)

1. Semua tabel `app.*`/`audit.*` kecuali `app.settings`: `relrowsecurity` dan `relforcerowsecurity`.
2. Tidak ada fungsi di `app`, `api`, `private`, `jobs`, `audit` yang bisa dieksekusi PUBLIC (`aclexplode`).
3. Semua fungsi punya `search_path=""` di `proconfig`; fungsi DEFINER tanpa `create temp table` (tidak ada relasi tak berskema yang bisa dibajak lewat `pg_temp`).
4. `prosrc` tanpa `current_date`/`localtimestamp`; `raise` tanpa nilai nominal/deskripsi.
5. Fungsi DEFINER baca = tepat `app.my_space_ids`, `app.space_roster`, `api.invitation_peek`. Semua fungsi DEFINER di `api` dimiliki `dompetku_api`. Fungsi DEFINER milik `dompetku_owner` = daftar tertutup (trigger, cek bentuk, `provision_user`, `purge_entries`, `audit.log`, `jobs.*`). Penghalang merge.
6. `dompetku_web` tanpa INSERT/UPDATE/DELETE di tabel ledger dan `audit.events`; `dompetku_worker` tanpa SELECT tabel domain dan skema `auth`.
7. Setiap FK punya indeks non-parsial yang kolom terdepannya sama dengan kolom FK (sebagai himpunan).
8. Di produksi, `app.settings.env = 'prod'`.
9. `app.report_class` tidak NULL untuk setiap kombinasi `entry_kind × line_role × pocket × space_kind × direction × reimbursable` yang lolos cek bentuk.

**Isolasi dua user** (matriks dibangkitkan dari katalog)

10. Farida: `count(*)` setiap tabel dan view (`report_lines`, `account_balances`, `bill_schedule`) untuk ruang Pribadi Novanda = 0.
11. Farida memanggil setiap `api.*` dengan id milik Novanda (akun, kategori, entri, tagihan, ruang) = `DK404`.
12. Fungsi baca (`month_summary`, `period_summary`, `safe_to_spend`, `budget_progress`, `net_worth`, `activity_feed`) untuk ruang Pribadi pasangan = `DK404`.
13. Setoran Novanda ke Bersama: Farida melihat tepat satu kaki (`in`), `description` NULL, tidak ada akun sumber, tidak ada teks deskripsi di `entry_history.snapshot`, dan `void_entry` dari Farida = `DK404`. Pengambilan Bersama ke Pribadi: deskripsi hanya di kaki Pribadi; Farida tidak melihatnya di `entries` maupun `entry_history`.
14. Tanpa `app.user_id` (koneksi pool bekas `withUser`): 0 baris, tanpa error cast; fungsi tulis = `DK401`.
15. `profiles`: hanya baris sendiri; `space_roster` hanya untuk ruang sendiri.
16. Pendaftaran dan undangan: sebelum rumah tangga ada hanya `owner_email` yang bisa mendaftar; sesudahnya email tanpa undangan terbuka = `signup_closed`; `invitation_peek` dengan hash salah = `DK404`; tolak = undangan hangus; kirim ulang mencabut yang lama; `accept_invitation` sebelum kode pemulihan = `not_secured`, email belum terverifikasi = `email_unverified`; pemakaian kedua = `DK404`; akun setengah jadi tidak memakan kuota dan dihapus setelah 72 jam; user ketiga = `user_limit`.
17. `audit.log`: `user_id` selalu dari konteks; nama event di luar daftar dan kunci `meta` di luar daftar (misalnya `nominal`) ditolak; web tidak bisa INSERT langsung.

**Uang dan invarian**

18. Bentuk lines salah (lewat role owner) = `DK500` saat `set constraints all immediate`.
19. Transfer satu ruang Σ = −fee; pasangan `space_transfer` Σ main = 0, satu `out` satu `in`, tanggal sama, status void sama.
20. `space_transfer` dari/ke dompet kantor = `DK422 cross_space_kantor`; dua ruang Pribadi tidak mungkin.
21. Idempotensi: kunci sama isi sama = `replayed: true`, jumlah entri tetap; isi beda = `DK410`.
22. `p_expected_version` lama = `DK409`, data tidak berubah; setiap mutasi menambah tepat 1 baris history.
23. Saldo negatif tanpa flag = `DK422 saldo_negatif` tanpa efek; dengan flag tersimpan; pemasukan ke akun yang sudah negatif tidak ditolak. Fungsi tulis di REPEATABLE READ = `DK500 isolation_not_read_committed`.
24. Saldo awal: hanya bisa diubah ≤ 7 hari; tidak bisa di-void.
25. Cocokkan saldo: saldo akhir = target; selisih 0 tidak membuat entri.
26. Kewajiban XOR: anggaran wajib + tagihan pada kategori induk/anak yang sama di bulan yang sama = `DK422 obligation_double`, dari kedua arah; memindah induk kategori yang dipakai tagihan atau anggaran = `category_in_obligation`.
27. Anggaran pada subkategori (S10, 0125; menggantikan "ditolak FK"): sah hanya bila induknya beranggaran di label yang sama (`parent_budget_required`), jumlah rincian ≤ anggaran induk di dua arah (`sub_exceeds_parent`), rincian tidak wajib (`sub_not_wajib`); hapus anggaran induk menghapus rinciannya; `budget_progress`, `safe_to_spend`, dan Laporan hanya menghitung induk.
28. Kategori 3 level atau tipe anak ≠ induk = ditolak.
29. `month_summary`, `safe_to_spend`, `budget_progress`, `net_worth` pada fixture `golden.json` (dihitung manual) cocok, termasuk transfer dari dan ke dompet kantor dengan fee (`transfer` per entri, fee kantor di `kantor_keluar`).
30. Void/restore pasangan: kedua kaki berubah bersama; restore setelah 90 hari = `DK422`; void atau restore yang menyentuh dompet terarsip = `account_archived`.
31. Purge (jam di-override di env test): tombstone tanpa nominal, entri + lines + history hilang, pasangan berdua, entri yang dirujuk reimbursement dilewati. Sampah: `trash_list` hanya entri batal ≤ 90 hari; `purge_entry` hanya entri batal, pasangan berdua, hanya pencatat untuk `space_transfer`.
32. `entry_history` dan `audit.events`: UPDATE dan TRUNCATE selalu ditolak; DELETE di luar fungsi purge ditolak, juga untuk owner.
33. Tagihan: `starts_on` di masa lalu hanya dimaterialisasi mulai bulan tagihan dibuat; tagihan terarsip tidak dihitung di `safe_to_spend`.
34. Arsip dompet: saldo bukan 0 = `balance_not_zero`; dompet terarsip tidak bisa dicatat.
35. Properti: 1.000 operasi acak (`setseed`), lalu DQ01 sampai DQ10 nol temuan.

Konkurensi (idempotensi paralel, transfer A→B ∥ B→A, arsip ∥ catat, dua pengeluaran paralel pada saldo yang hanya cukup untuk satu) diuji di Vitest dua koneksi, bukan pgTAP. Kasus dua pengeluaran paralel sudah dijalankan di `bsd-check/test.sql` lewat dblink (yang kedua `saldo_negatif`, saldo akhir tidak negatif).

## 14. Di luar cakupan draf ini

Utang/piutang dan modal trading (M3), tujuan tabungan, aset, saham, snapshot net worth, harga (M4), trip dan ekspor PDF (M5), `ai_usage` dan lampiran struk (M6), skema `pgboss`. Polanya sama: `space_id` + FK komposit, tulis lewat `api.*`, baca INVOKER, kelas laporan baru di `app.report_class`.

## 15. Pertanyaan terbuka

Terjawab di putaran 2 (2026-10-31): `api.invitation_peek` masuk daftar tertutup DEFINER (rekomendasi security); pembuatan user dan konsumsi undangan tidak lagi butuh satu transaksi bersama Better Auth (trigger pendaftaran + `accept_invitation` setelah akun diamankan); faktor kuat = passkey ATAU kata sandi + TOTP (keputusan pemilik #1); `statement_timeout` worker 60 s.

Dijawab pemilik 2026-10-31 (butir 1 sampai 10 di bawah). Butir yang mengubah skema dikerjakan di sprint fiturnya dengan migrasi expand, bukan mengubah DDL M1.

1. **Anggaran subkategori: perlu.** Waktu bebas; dijadwalkan di S9 bersama anggaran. Arah: `app.budgets` menerima kategori induk atau sub; realisasi induk = Σ semua subnya; anggaran sub tidak menambah total induk (tidak dobel di "aman dipakai"); aturan kewajiban XOR berlaku per kategori dan leluhurnya. Detail dan tes ditulis di S9.
2. **Tagihan dibayar di muka: perlu, tanpa membuka tanggal masa depan.** Usulan: ledger tetap hanya mencatat yang sudah terjadi (`DK400 occurred_on` tetap). Bayar di muka = entri bertanggal hari bayar yang ditautkan ke kemunculan tagihan berikutnya (`api.post_bill_occurrence` dengan `due_on` di masa depan), sehingga saldo turun saat uang keluar dan tagihan bulan itu tampil lunas. Perlu tambahan: kemunculan berikutnya harus sudah ada (materialisasi sampai satu kemunculan ke depan, atau dibuat saat dibayar). Laporan memakai basis kas: pengeluaran masuk bulan uang keluar. Rencana masa depan lain dibaca dari jadwal tagihan (kalender arus kas S16), bukan entri bertanggal depan. Tes: bayar tagihan bulan depan hari ini, saldo turun hari ini, "aman dipakai" tidak memotong tagihan itu lagi.
3. **Disetujui.** Saldo awal ≥ 0; dompet yang dibuka minus dicatat lewat "Cocokkan saldo".
4. **Setelah penilaian M0a, paling lambat S6.** Angka demo tidak diubah selama N dan F menilai; di S6 selector demo diganti fungsi DB yang sudah mengikuti §2.2.
5. **`entry_tombstones` 1 tahun** (usulan backend).
6. **Disahkan:** `idempotency_keys` 30 hari, `audit.events` 1 tahun.
7. **Angka backend:** web `statement_timeout=5s`, `lock_timeout=3s`, `idle_in_transaction_session_timeout=15s`. Rute berat (ekspor CSV/PDF) boleh menaikkan `statement_timeout` lewat `set_config(..., true)` lokal transaksi sampai 30 s, hanya di fungsi yang terdaftar. Ditinjau ulang dengan data nyata M1.
8. **Disetujui:** `dompetku_monitor` sebagai role keenam.
9. **Tanggal gajian: Novanda tanggal 25, maju ke hari kerja sebelumnya bila 25 jatuh di Sabtu, Minggu, atau libur nasional/cuti bersama.** Farida tanggal yang sama; berlaku untuk Pribadi dan Bersama. Rumus disetujui (§8.2a).
10. **Diverifikasi di S4** saat versi Better Auth dipatok: nama opsi dicek di kode sumber versi itu, dicatat di ADR, dan dikunci dengan tes (cascade hapus user, `emailVerified` dari undangan, `amr` di sesi).

## 16. Catatan review (putaran 2)

Temuan review backend dan security (`docs/product/review/`) diterapkan, kecuali:

- Security Minor (id identity global di `audit.events` dan `product_events` memperlihatkan celah nomor): **diterima sebagai risiko**. Yang bisa diperkirakan hanya jumlah dan waktu kasar aktivitas pasangan, tanpa isi; `product_events` sekarang hanya event Catat. Ditinjau ulang bila tabel lain yang terlihat web memakai identity.
- Security Minor (tes katalog untuk relasi tak berskema di fungsi DEFINER): diganti dengan menghapus satu-satunya tabel sementara (`purge_voided`) dan tes "DEFINER tanpa `create temp table`". Parser relasi penuh dari `prosrc` tidak sepadan.
- Backend Minor (akun aset tidak boleh negatif): tidak mengubah perilaku. `tabungan` boleh negatif dengan konfirmasi seperti dompet lain; aturan spec §9.1 dibaca untuk tabel aset M4 (§9.1).
- Backend Penting (konsumsi undangan lewat trigger `BEFORE INSERT` di `auth."user"`): arah diambil sebagian. Trigger menegakkan pendaftaran tertutup dan batas user, tetapi undangan baru terpakai di `api.accept_invitation` setelah akun diamankan (keputusan pemilik #3). User setengah jadi tidak memakan kuota dan dihapus setelah 72 jam, sehingga kasus salah ketik email tidak lagi mengunci rumah tangga.
- Batas user paralel: dijaga advisory lock `dompetku.user_cap` di READ COMMITTED (trigger dan provisioning). Uji dua koneksi untuk pendaftaran paralel tidak dijalankan di `bsd-check` karena hanya ada satu undangan terbuka per rumah tangga; masuk tes Vitest dua koneksi M0b.

**Catatan review S4 (2026-11-01):** CHECK `audit.events.meta` (§6) memakai jsonpath `strict`; mode lax membuka array sehingga `{"reason": [1]}` lolos (temuan pgTAP S4, diputuskan atas nama pemilik).

Catatan review S4 lain (review backend/security branch `claude/m0b-s4-db`, 2026-11-01; migrasi `packages/db/migrations` adalah sumbernya):

- §11/§12: `dompetku_auditlog` diberi SELECT/INSERT/UPDATE/DELETE di semua tabel `app`, `audit`, `auth`, plus default privileges owner untuk tabel baru di ketiga skema (termasuk tabel Better Auth).
- §5/§10: `owner_email` dibandingkan sebagai `lower(btrim(value))` di `tg_user_admission` dan `provision_user`.
- §10: `audit.log` (plpgsql) menolak event sistem (`space_member_change`, `unfinished_user_purged`, `entry_purged`, `purge_voided`, `db_manual_access`, `deploy`) dengan `DK422 audit_event_reserved` untuk semua pemanggil; event itu hanya ditulis langsung oleh fungsi DEFINER atau owner.
- §10: `jobs.purge_unfinished_users` memanggil `private.require_read_committed()` sebelum kunci `dompetku.user_cap`.
- §5: trigger `user_email_immutable` (`BEFORE UPDATE OF email` di `auth."user"`) menolak ganti email (`DK422 email_immutable`); `changeEmail` Better Auth tetap mati.
- §12: blok `migrate:down` 0002 sampai 0008 ditolak (`DK500 migrate_down_blocked_prod`) selama `app.settings.env = 'prod'`.

**Catatan S5 (2026-11-01, branch `claude/m1-s5-ledger`):** ledger di migrasi `0100` sampai `0105` (nomor 0009 sampai 0099 dicadangkan untuk migrasi Better Auth). SQL disalin persis dari §6 sampai §11, kecuali:

- §6/§11: hanya tabel S5 (`accounts`, `categories`, `entries`, `entry_lines`, `entry_history`, `entry_tombstones`, `jobs.job_runs`). `bills`, `bill_occurrences`, `budgets`, `no_spend_days`, view `bill_schedule`, `budget_progress`, `materialize_bills`, dan fungsi api kategori, anggaran, tagihan, profil menyusul di sprint fiturnya. `categories` ikut S5 karena FK komposit `entries`.
- §7: `tg_category_depth` tanpa cabang `category_in_obligation` (tabel tagihan/anggaran belum ada); versi lengkap dipasang dengan `create or replace` di migrasi tagihan/anggaran.
- §8: `api.safe_to_spend` S5 memakai tanda tangan dan kolom yang sama, tetapi `bills_until_eom` dan `budget_wajib_remaining` selalu 0; badan lengkap (lalu periode gajian §8.2a) menyusul di S9.
- §11: `dompetku_auditor` diberi SELECT tabel/view S5 secara eksplisit (grant `all tables` di 0008 tidak berlaku untuk tabel baru).
- §13: konkurensi ledger (pengeluaran paralel, klik ganda paralel, transfer berlawanan, arsip paralel catat) diuji di pgTAP lewat dblink (`tests/99_konkurensi.sql`), bukan menunggu Vitest.
- Temuan: sesudah fungsi `api.*` menutup dengan `set constraints all immediate`, mode itu berlaku sampai akhir transaksi. Fungsi `api.*` berikutnya aman (dibuka `deferred`), tetapi DML mentah owner di transaksi yang sama harus membuka `set constraints all deferred` sendiri.

**Catatan review S5 (2026-11-01):**

- §9: `update_entry`, `set_void_state`, dan `purge_entry` menolak `p_expected_version` NULL (`DK400 expected_version`); sebelumnya `version <> NULL` bernilai NULL sehingga DK409 terlewati. `update_entry` menolak `p_account_id` NULL dengan `DK400 account_id` (bukan DK404).
- §10: `private.purge_entries` menulis tombstone dari baris yang terhapus (`with d as (delete ... returning) insert ... on conflict do nothing`), dan `jobs.purge_voided` mengunci kandidat urut id (`for update`). Restore paralel tidak lagi menghasilkan tombstone untuk entri hidup, dan tombstone ganda tidak menggagalkan purge berikutnya.

**Catatan S6 (2026-11-03, branch `claude/inspiring-hypatia-l7rvfz`):** migrasi `0106` (kategori), `0107` (saran kategori), `0108` (hari tanpa pengeluaran); tes pgTAP `11_kategori`, `12_saran_kategori`, `13_tanpa_pengeluaran`. Kecuali dicatat di bawah, SQL disalin persis dari BSD.

- §9 `api.create_category`: disalin persis dari BSD.
- §9 `api.update_category` dan `api.archive_category`: BSD menandainya "belum ditulis"; ditulis mengikuti pola `create_category`. `update_category` = ganti penuh (nama, ikon, induk), jenis dan ruang tidak bisa diubah, idempoten secara alami (tanpa `p_client_id`), menolak kategori terarsip (`DK422 category_archived`), induk lintas ruang `DK404`, induk beda jenis `DK400`, nama ganda di induk yang sama `23505` (indeks `categories_name_unique`), kedalaman > 2 `DK422 category_depth` (trigger 0101). Kategori dan induk barunya dikunci `for update` dalam urutan id sebelum dibaca ulang (review akhir S6): re-parent paralel (silang A/B, atau C ke bawah A saat A pindah ke bawah induk lain) saling menunggu sehingga trigger kedalaman melihat hasil yang sudah commit di READ COMMITTED (`tests/99_konkurensi.sql`). `archive_category` mengarsipkan kategori beserta anak aktifnya dalam satu panggilan (`affected` = jumlah baris berubah; panggilan kedua = 0); entri lama tetap memakai kategorinya.
- §9 `api.create_entry` dan `api.update_entry`: diganti utuh (disalin dari 0103) dengan cek `category_archived` bila kategori terarsip (`DK422`). Down mengembalikan definisi 0103.
- §9 `api.suggest_categories`: BSD menandainya "belum ditulis"; angka dan urutan disalin dari selector demo `suggestCategories`. Riwayat 30 hari (`occurred_on` di `(app.today() - 30, app.today()]`), entri hidup ruang ini, jenis = `p_type`, berkategori. Bobot per entri: 3 bila jam buat (WIB) berjarak melingkar <= 2 dari `p_hour`, selain itu 1; dikali 1,5 bila nominal mutlak di antara setengah dan dua kali `p_amount`. Kamus kata kunci menambah 5. Urutan: skor turun, lalu `lower(name)` naik. Hanya kategori ruang aktif, jenis ini, belum diarsipkan.
- §9 kamus kata kunci `app.category_keywords()`: ditaruh di skema `app` (bukan `private` seperti draf rencana) karena `suggest_categories` berjalan sebagai INVOKER dari `dompetku_web` yang tidak punya USAGE di `private`. Fungsi murni tanpa data user, pola sama dengan `app.report_class`. Tes `12_saran_kategori` menjaga setiap `category_name` ada di kategori awal ruang dengan jenis yang sama.
- §6/§9 kategori awal ruang baru: daftar sama dengan `CATEGORIES` seed demo per jenis ruang (keputusan pemilik 2026-11-01). `private.seed_categories(space_id)` dipanggil trigger `private.tg_seed_categories` di `app.space_members` saat anggota pertama masuk ruang yang belum punya kategori (0 baris bila ruang sudah punya, termasuk yang diarsipkan), ditambah backfill untuk ruang yang sudah ada.
- §6/§9/§11 `no_spend_days` dan `api.mark_no_spend_day`: disalin persis; tanggal = `app.today()` (WIB server) bila `p_on` kosong, tanggal masa depan `DK400 occurred_on`. Status per ruang (PK `space_id, on_date`), bukan per orang.
- Kode galat baru di sisi web (`apps/web/src/server/ledger/errors.ts`): `name_taken` hanya dari `23505` pada indeks `categories_name_unique`; `category_depth` dari `DK422`. Pesan `idem_mismatch` (DK410) juga dipakai tambah dompet dan tambah kategori.
- Batas panjang nama dompet 40 karakter di lapisan web (DB mengizinkan 60), seragam dengan kategori. **Keunikan nama dompet hanya ditegakkan di klien**; belum ada indeks unik di DB. Tindak lanjut S7: indeks unik nama dompet aktif per ruang dan kode galatnya.
- Aturan tombol Tanpa pengeluaran (ruling review akhir S6, menggantikan aturan "hari ini belum mencatat"): `todayStatus.hasExpense` hanya menghitung `expense` hidup dengan `occurred_on = app.today()` (WIB); pemasukan, transfer, antar ruang, saldo awal, dan cocokkan saldo tidak menyembunyikan tombol. Bila ada pengeluaran hari ini, tombol dan status "Hari ini tercatat tanpa pengeluaran." tidak dirender walau hari sudah ditandai; baris `no_spend_days` tidak dihapus. Event `tanpa_pengeluaran` hanya ditulis saat hari baru ditandai.
- Riwayat per dompet memakai `accountEntries` (maksimum 1000 baris, `?tampil=` untuk memuat lebih); ringkasan tetap menghitung semua baris.
- Pengujian: `test:int` menguji wrapper tulis, loader baca, dan aksi terhadap Postgres nyata (persona Novanda, Farida, orang luar); `e2e:ledger` (job CI `auth-ledger`) menguji kriteria keluar S6 di mode nyata, termasuk kanari Pribadi di rute Bersama.

**Catatan S7 (2026-11-04, branch `ccr-93c19006-ivqnyt`):** migrasi `0109` (nama dompet unik, kunci arsip kategori), `0110` (talangan, reimburse), `0111` (pindah ruang), `0112` (cek DQ, skema `pgboss`), `0113` (`purge_voided` dua lintasan); tes pgTAP `14_dompet_nama`, `15_talangan`, `16_pindah_ruang`, `17_dq`, tambahan di `99_konkurensi`, `00_katalog`, `08_ledger_isolasi`, `09_sampah_purge`. Semua migrasi expand-only. Kecuali dicatat di bawah, SQL disalin persis dari BSD. Ruling di `docs/superpowers/handoff/s7-ledger.md` menggantikan teks plan S7 bila berbeda.

- §9 `app.accounts_name_unique` (0109): indeks unik `(space_id, lower(btrim(name)))` untuk dompet aktif; dompet terarsip tidak ikut, jadi nama bisa dipakai lagi. Server memetakan `23505` dari indeks ini ke `name_taken` (nama indeks = kontrak; lapisan web tetap membatasi 40 karakter). Migrasi menolak lebih dulu dengan `DK500` bila ada nama ganda lama (detail = jumlah grup, tanpa nama) dan mengunci tabel `SHARE` sampai akhir transaksi; cek sebelum rilis: `docs/superpowers/handoff/cek-duplikat-dompet-0109.sh` (hasil harus 0).
- §9 `api.archive_category` (0109, diganti utuh dari 0106): induk dan semua anaknya (aktif atau tidak) dikunci dalam satu `select ... order by id for update`, urutan sama dengan `update_category`; menutup deadlock 40P01 re-parent versus arsip. Tanda tangan dan hasil tetap.
- §9 `api.create_reimbursement(p_client_id, p_entry_id, p_account_id, p_amount, p_occurred_on, p_description)` dan `api.open_reimbursables(p_space_id)`: BSD menandainya "belum ditulis". Reimburse = entri `reimbursement` satu line `+nominal` di dompet aktif mana pun di ruang talangan; boleh sebagian; Σ reimburse hidup tidak boleh melebihi nominal talangan (`DK422 reimbursement_exceeds`); talangan harus hidup dan `reimbursable` (`not_reimbursable`). `open_reimbursables` SECURITY INVOKER (RLS berlaku, grant hanya web) mengembalikan talangan hidup dengan `remaining = amount - reimbursed > 0`. Tambahan di luar BSD (R15): `restore_entry` reimburse ditolak `not_reimbursable`/`reimbursement_exceeds` bila talangannya batal atau Σ akan melebihi nominal; `update_entry` talangan: "Tidak diganti" ditolak `reimbursement_exists` selama ada reimburse hidup, dan nominal baru di bawah Σ reimburse ditolak `reimbursement_exceeds`. Talangan hanya `expense` di ruang Pribadi (`reimbursable_personal_expense_only`, dipetakan di web).
- §9 `api.move_entry_to_space(p_client_id, p_entry_id, p_expected_version, p_to_space_id, p_account_id, p_category_id, p_keep_description default false, p_allow_negative default false)`: BSD menandainya "belum ditulis". Satu transaksi: entri asal dibatalkan (versi diperiksa, kolom baru `moved_at = voided_at`) dan entri `income`/`expense` dibuat ulang di ruang tujuan dengan nominal dan tanggal sama, dompet dan kategori ruang tujuan. **Tanpa id lintas ruang yang disimpan (R16):** entri asal hanya punya `moved_at timestamptz` (CHECK `entries_moved_check`: `moved_at` terisi menuntut `voided_at` terisi), entri baru tanpa penunjuk ke asal; tidak ada id entri ruang lain di baris maupun snapshot `entry_history`, jadi Bersama tidak pernah menerima id entri Pribadi. Hasil fungsi mengembalikan kedua id hanya ke pemanggil. Kolom `moved_to_entry_id` dari draf plan tidak pernah dibuat. Aturan: hanya pencatat (`DK404 not_creator`, R10); hanya `income`/`expense` hidup (`kind_not_movable`); ruang sama `DK400 to_space_id`; bukan anggota tujuan `DK404`; dompet asal atau tujuan berjenis kantor `DK422 cross_space_kantor` (R17); kategori terarsip `DK422 category_archived`; keterangan: tujuan Pribadi selalu ikut (R13), tujuan Bersama hanya bila `p_keep_description` (R11, bawaan tidak ikut); talangan dengan reimburse hidup `reimbursement_exists`, tanpa reimburse flag dilepas bila tujuan bukan Pribadi. `p_allow_negative` di luar hash idempotensi (R18, pola `create_entry`/`update_entry`/`create_transfer`: kirim ulang sesudah konfirmasi saldo = replay). `private.set_void_state` menolak pulihkan entri ber-`moved_at` (`DK422 entry_moved`, dicek sesudah kunci entri) dan `api.trash_list` tidak memuatnya; purge 90 hari tetap normal.
- §9.1 urutan kunci talangan dan pindah (R14): entri dulu, lalu akun urut id (`private.lock_accounts`), sama dengan `update_entry` dan `set_void_state`. Urutan "akun dulu" di plan terbukti deadlock di `99_konkurensi`. `create_reimbursement` mengunci talangan `FOR UPDATE` sebelum akun tujuan; kunci talangan juga menyerialkan dua reimburse paralel sehingga Σ dibaca sesudah yang lain commit.
- §9 transfer antar ruang dan Batalkan/Pulihkan `space_transfer` (R25): hanya pencatat; oleh anggota lain DB mengembalikan `DK404 not_found` (keputusan DB 0103), jadi UI menyembunyikan Batalkan/Pulihkan untuk bukan pencatat. Transfer diubah dengan Batalkan + catat ulang; `api.update_transfer` tidak dibuat.
- §8.1 tanggal reimburse boleh lebih awal dari tanggal talangan (tidak ada cek urutan tanggal; yang dijaga hanya Σ nominal). Reimburse ke dompet `kantor` dihitung `x_kantor` (bukan pemasukan pribadi), konsisten dengan biaya Kas Kantor. Talangan sendiri `x_talangan`: bukan pengeluaran pribadi; dibuktikan pgTAP `15_talangan` (`period_summary`), sedangkan mode nyata belum menampilkan angka periode di UI.
- §10 `private.dq_run` (0112, diganti utuh; pemilik tetap `dompetku_auditor`, keluaran tetap `check_id, severity, violations`): tepat **10 cek**: DQ01, DQ03, DQ04, DQ04b, DQ06, DQ07, DQ09, DQ10, DQ11, DQ12. **DQ02** (checkpoint saldo) ditunda ke S10; **DQ05** dan **DQ08** menunggu tabel utang/snapshot (M3/M4). **DQ03** (error, bentuk line per kind untuk entri hidup) ditulis sebagai kueri SQL independen yang mengulang aturan `private.assert_entry_shape` (R2), tidak memanggilnya: fungsi itu milik owner dan auditor tidak punya EXECUTE `private.*`; biayanya aturan bentuk di dua tempat, itu tujuannya (DQ menjaga trigger). **DQ07** (warn): dompet `tabungan` negatif sekarang, atau dompet mana pun yang saldo akhir harinya negatif pada masing-masing dari 3 hari WIB terakhir. **DQ11** (error, versi R19): reimburse hidup menunjuk talangan hidup (`expense`, `reimbursable`, belum batal) di ruang yang sama. **DQ12** (error, versi R19): Σ reimburse hidup per talangan <= nominal talangan. Draf plan (DQ12 = `moved_to_entry_id` menunjuk entri/tombstone, R1) gugur oleh R16: `moved_at` ⇒ `voided_at` sudah dijamin CHECK sehingga cek itu tautologis. Pindah ruang tidak punya cek DQ.
- §10 `jobs.purge_voided` (0113, diganti utuh dari 0104): dua lintasan dalam satu transaksi. Lintasan 1 menghapus reimburse batal, lintasan 2 mengulang pemilihan sehingga talangan batal (atau dipindah) yang hanya dirujuk reimburse batal ikut terhapus pada siklus yang sama; tanpa ini umurnya bisa mencapai ±104 hari dan memicu DQ10 warn (ambang 97 hari) palsu. Satu lintasan tambahan cukup (rantai paling dalam dua tingkat). Tiap lintasan mengunci kandidat urut id; satu event audit `purge_voided` per lintasan yang menghapus. Pemilik, SECURITY DEFINER, dan EXECUTE tetap.
- §10/§11 skema `pgboss` (0112): milik `dompetku_owner`; `dompetku_worker` mendapat USAGE + CREATE di skema itu saja dan tidak punya CREATE di database. Worker memakai opsi resmi pg-boss `createSchema: false` (R22), jadi pg-boss tidak menjalankan `CREATE SCHEMA` (yang menuntut hak CREATE database); tabel pg-boss dibuat worker di skema yang sudah ada. Pembacaan skema ini oleh pemilik memakai login `dompetku_worker` (bukan superuser, bukan `set role`): pemilik skema worker bisa menanam view/fungsi yang dijalankan superuser.
- §10 alert `dq_reconcile` (R20, R23; `apps/worker`): Healthchecks saja (K2). `/fail` untuk setiap hasil `error` dan setiap `warn` **kecuali DQ07** (dompet tabungan negatif bisa sah lewat `p_allow_negative`); DQ07 > 0 dilaporkan di body ping sukses, dan boleh ikut di body `/fail` bila cek lain gagal. Log, `job_runs.error_code`, dan isi alert hanya memuat nama job, SQLSTATE, id cek, severity, dan jumlah pelanggaran, tanpa nominal, deskripsi, id entri, atau email. Jadwal WIB (`dq_reconcile` 01:00; `purge_voided` Senin 01:15; `purge_idempotency` 01:20; `purge_unfinished_users` 01:25; `purge_audit` 01:30; S10: `purge_wa_messages` 01:27). Tes int worker berjalan di job CI `auth` (bukan `db`: job `db` tanpa Node dan pgboss mengotori dump rollback).
- §11/IPD infra: Postgres memakai `log_error_verbosity = terse` (DETAIL `23505`/`23514` memuat nama dompet dan keterangan); `dompetku_worker` hanya boleh dari network `worker_db` (`172.16.25.0/24`, di luar pool bawaan Docker, berisi postgres + worker) lewat `pg_hba.conf`, terpisah dari network web (`172.24.0.0/16`); worker punya network egress sendiri untuk Healthchecks (URL `https` saja). Konsekuensi: image postgres wajib dibangun ulang (`pg_hba.conf`) sebelum `worker.env` dipasang, kalau tidak worker ditolak `28000` dan rilis dirollback (kode 3). Langkah: `docs/ops/runbook-s7-worker.md`.
- Respons Server Action atas permintaan pemilik Pribadi dari rute Bersama (R27: `moveTargetsAction('bersama','pribadi')`, `catatOptions('pribadi')`) boleh memuat dompet dan kategori Pribadi miliknya; data itu dimuat malas saat sheet dibuka, tidak pernah di URL, `searchParams`, cache bersama, atau props RSC. Hasil aksi tidak pernah memuat `linkedEntryId`/`linkId` (R24); `moveEntryAction` ke Pribadi tidak mengembalikan id entri baru, jadi UI menavigasi ke `/pribadi/transaksi`. Feed Bersama memberi event void untuk entri yang dipindah Bersama→Pribadi; labelnya "{Nama} memindahkan transaksi ke ruang lain" dikerjakan saat feed nyata dirender (R26, S8/S9).
- Pengujian: pgTAP 965 asersi (job CI `db`); `test:int` 154 (termasuk `s7.int` untuk aksi) dan worker int 8 (job `auth`); `e2e:ledger` `s7.spec` 18 tes (kanari Pribadi di 7 rute Bersama, pindah, talangan, Cocokkan saldo, arsip, axe, budget); `deploy-test.sh` 25 skenario (job `infra`).

**Catatan pasca-S7 (2026-11-04, keputusan pemilik atas review keamanan S7 M2):** `infra/db-vm/bin/dompetku-psql` dibuat (§12; operasi: `docs/ops/akses-db-manual.md`). Bentuknya:

- Alasan wajib, 3 sampai 120 karakter aman.
- `db_manual_access` ditulis sebagai `dompetku_owner` dalam transaksi sendiri sebelum sesi dibuka. Gagal tulis = sesi tidak dibuka.
- `meta` berisi `via = 'cli'`, `target` (role sesi), `reason` (alasan), `op` (`SUDO_USER`), dan `status` (`alert_on`/`alert_off`). Semuanya kunci yang sudah diizinkan, jadi tanpa migrasi.
- Alert: Healthchecks `dompetku-manual-access`. `/fail` dikirim saat sesi dibuka, ping sukses saat ditutup. Tanpa URL = peringatan saja, karena alat ini juga dipakai saat bootstrap.
- Sesi bawaan `role=dompetku_owner`; `--as postgres` harus diminta eksplisit. `application_name = dompetku-psql-<id event>`.

Yang ditunda:

- Alert anomali "koneksi admin tanpa event". Butuh log Postgres yang dikirim ke luar VM (TRD §3.7), dan itu belum ada.
- Event penutup sesi di DB.

Skrip cek 0109 dan pembacaan katalog di runbook S7 sengaja tidak memakai alat ini: keduanya read only dan keluarannya hanya hitungan.

**Catatan S8 (2026-11-05, branch `ccr-48ce6bf9-qkb933`):** dua fungsi baca baru di migrasi `0114` (`api.shared_activity`) dan `0115` (`api.member_contributions`); tidak ada tabel baru dan tidak ada perubahan skema (expand-only). Ruling di `docs/superpowers/handoff/s8-ledger.md` menggantikan teks plan S8 bila berbeda.

- §8 `api.shared_activity(p_space_id, p_limit default 20, p_before_at, p_before_entry, p_before_version)` (0114): SECURITY INVOKER + STABLE, pemilik `dompetku_owner`; `app.assert_member` dipanggil pertama, RLS FORCE tetap berlaku. Ruang Pribadi mengembalikan 0 baris. Kolom terproyeksi: `entry_id, version, op, kind, direction, actor_id, at, occurred_on, amount, before_amount, category_id, before_category_id, description, shared_note, moved`. Tidak ada `link_id`, `account_id`, nama dompet, atau id ruang lain; dari kaki transfer antar ruang hanya `shared_note` yang melintas (keterangan Pribadi tidak). `direction` adjustment diambil dari tanda line main; `before_*` diisi untuk semua op selain create (dari versi `version - 1` entri yang sama).
- §8 kursor feed (R5): urutan `(changed_at, entry_id, version)` turun; kursor = triple baris terakhir halaman sebelumnya, ketiganya NULL atau ketiganya terisi (selain itu `DK400 cursor`). Loader membangun kursor dari `to_char(at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')` (teks mikrodetik) di kueri yang sama, bukan dari `Date` JS (milidetik), dan `parseCursor` hanya menerima 6 digit pecahan; tes int mencakup `changed_at` seri dan beda mikrodetik dalam milidetik yang sama.
- §8 `api.member_contributions(p_space_id, p_from, p_to)` (0115): INVOKER + STABLE, `assert_member` dulu, ruang Pribadi mengembalikan 0 baris, periode tidak sah atau lebih dari 3660 hari = `DK400 period`. Definisi (K2, K3, K4): dihitung dari `report_lines` hidup (bukan batal) dengan `occurred_on` dalam periode kalender WIB (sama dengan `period_summary`), per `created_by` kaki Bersama; `setoran` = main line kelas `x_setoran_anggota`, `diambil` = |main line kelas `x_diambil_anggota`|; biaya (fee) tidak dihitung; income dan kategori `Kontribusi Farida` tidak dihitung (K4). Satu baris per anggota roster (left join; nol bila tidak ada kegiatan), plus jumlah peristiwa.
- R6 (perubahan di masa depan): left join dari roster benar selama anggota tidak bisa keluar (FK `created_by` restrict). Saat fitur "anggota keluar" dibangun, ganti ke roster ∪ distinct `created_by` dengan nama cadangan di loader (mis. `Mantan anggota`) agar Σ anggota tetap sama dengan `period_summary`.
- Periode Kontribusi di loader diambil dari `app.today()` (bulan kalender WIB), bukan dari jam Node; periode gajian §8.2a untuk Kontribusi ditunda ke M6/S9 (K3).
- Biaya kaki keluar Bersama (Task 9): `read.ts` sebelumnya hanya memuat baris `fee` untuk kaki Pribadi. Kini biaya dibaca untuk `kind = 'space_transfer'` dan `direction = 'out'` di ruang penonton sendiri (DB menaruh `fee` di kaki keluar ruang asal: setor = kaki Pribadi, ambil = kaki Bersama). Tanpa migrasi; subquery dibatasi `space_id` + `entry_id`.
- Utang yang diketahui (diselesaikan di Pra-S10, branch `claude/m2-pra-s10-utang-s9`): (1) riwayat dompet (`effectOnAccountVM` di `_real/dompet-detail.tsx`) kini memuat `fee` untuk `transfer` keluar dan `space_transfer` arah `out`, ditambah sub-baris `+ biaya Rp …` (`accountFeeNoteVM`). (2) `shouldRethrow` di `guarded.ts` hanya melempar ulang `40001`, `40P01`, `DK401`, dan `DK404 space_not_found`. (3) Semua loader halaman `/[ruang]/*` memetakan `isSpaceNotFoundError` (`DK404 space_not_found` dan `DK401`) ke `notFound()` (404). (4) `DK401` dipetakan ke `{ code: 'not_found' }` di `errors.ts`.
- Pengujian: pgTAP 1071 asersi (job CI `db`; `pg_prove` tidak tersedia di sandbox, naik dari 966: +57 untuk 0114, +48 untuk 0115) dengan mutan terbukti tertangkap; registry ID tes `packages/db/tests/REGISTRY.md` + `pnpm test:registry` (CI). Angka akhir gerbang sprint: `docs/superpowers/handoff/s8.md`.

**Catatan S9 (2026-11-06, dilengkapi 2026-11-08, branch `claude/bold-pasteur-535stf`, PR #24):** migrasi `0116` (periode gajian, `app.holidays`), `0117` (tabel kewajiban, aturan satu kewajiban), `0118` (API tagihan, materialisasi), `0119` (API anggaran, DQ13), `0120` (aman dipakai lengkap, `spend_pace`), `0121` (fungsi baca Laporan). Semua expand-only. Ruling dan catatan review per task ada di plan S9 (`docs/superpowers/plans/2026-11-05-dompetku-v2-s9-anggaran-laporan.md`, bagian "Catatan dari review Task N"); serah-terima dan angka akhir di `docs/superpowers/handoff/s9.md`.

- Keputusan plan yang dipakai: K1 (periode gajian satu sumber untuk anggaran, aman dipakai, Kontribusi, Laporan; Laporan punya pilihan `Bulan kalender`; daftar Transaksi tetap kalender), K2 (0116 mengisi `payday_rule = 25`, tanpa layar Pengaturan), K3 (`create_bill`/`update_bill` langsung membuat kemunculan + job `materialize_bills` 00:05 WIB), K4 (`Lewati bulan ini`, tautan ke transaksi lama ditunda), K5 (anggaran subkategori **ditunda ke S10**; anggaran hanya kategori induk), K6 (grafik SVG statis dari Server Component, 0 kB JS), K7 (keadaan `Aman`/`Hati-hati`/`Lewat batas`), K8 (tab Rencana selalu tampil di mode nyata, Laporan di `/[ruang]/laporan`; tanpa item sidebar), K9 (Claude Design hanya Laporan), K10 (Kontribusi ikut periode gajian), K11 (label `Setor`/`Diambil`, kategori tidak diubah kode), K12 (`p_amount` di `post_bill_occurrence`), K13 (`copy_budgets` dimajukan ke S9).
- §5 tabel baru (0116, 0117), DDL BSD §5 apa adanya: `app.bills`, `app.bill_occurrences`, `app.budgets` (RLS ENABLE + FORCE, pemilik `dompetku_owner`, tulis hanya lewat fungsi `api.*` DEFINER, web hanya SELECT; FK komposit `space_id` ke kategori dan dompet), view `app.bill_schedule` (`security_invoker`), kolom `app.households.payday_rule smallint` (1..31, NULL = bulan kalender), dan `app.holidays (on_date, name, kind libur|cuti_bersama)`: tabel **global** tanpa `space_id` (data publik SKB 3 Menteri, pengecualian bernama di tes katalog), RLS FORCE, baca untuk web/api/worker/auditor, tulis hanya owner. Isi 2026 dan 2027 (dicocokkan pemilik, P4); tahun tanpa baris dihitung hanya dengan akhir pekan.
- §8.2a periode gajian (0116): `app.effective_payday(p_day, p_month)` = `least(p_day, hari terakhir bulan)`, mundur selama Sabtu, Minggu, atau tanggal di `app.holidays` (bisa mundur ke bulan sebelumnya). `app.period_of_label(p_space_id, p_label_month)` = [gajian efektif bulan sebelum label, gajian efektif bulan label - 1]. `app.pay_period(p_space_id, p_on)` memilih label dari bulan terbesar (m+1, m, m-1) yang gajian efektifnya <= `p_on`, lalu memakai `period_of_label` (batas dihitung di satu tempat). `holidays_known` = setiap tahun yang disentuh punya baris; aturan kosong selalu `true`. `api.pay_period(p_space_id, p_on default app.today())` memanggil `assert_member` dulu dan menambah `days_left = ends_on - p_on + 1` (>= 1, aman sebagai pembagi; Z10). Ruang tak terlihat = `DK404 space_not_found`, bukan diam-diam kalender. Semua STABLE + INVOKER.
- **Aturan tampil Rencana (Task 10, ditegaskan Task 15):** kategori induk **terarsip tanpa anggaran** di periode itu tidak tampil di Rencana (baik di daftar anggaran maupun di `Tidak dianggarkan`); induk terarsip yang masih beranggaran tetap tampil dengan tanda arsip (`budget_overview.archived`). Pengeluaran pada induk terarsip tanpa anggaran tetap dihitung di Laporan (`category_summary` memuat kategori terarsip yang punya transaksi) dan di total Pengeluaran Beranda.
- **Selisih sah Beranda = Rencana = Laporan (Task 15, e2e `s9-keluar.spec`):** Pengeluaran periode berjalan Laporan = Σ realisasi anggaran + `Tidak dianggarkan` di Rencana + selisih sah, dan `Saldo operasional − Tagihan − Sisa wajib` di Beranda = angka besar. Selisih sah dihitung dari SQL mentah, bukan dari layar: (1) bayar tagihan yang kemunculannya jatuh tempo di periode lain pada kategori beranggaran **wajib** (Laporan menghitungnya, realisasi wajib tidak; review Task 7), dan (2) pengeluaran pada induk terarsip tanpa anggaran (tidak tampil di Rencana, aturan di atas). Selisih lain = galat.
- Pengujian akhir S9: pgTAP 1726 asersi di 27 berkas (rollback 0121→0116 dan up lagi lulus; sesudah rollback/up di DB lokal kembalikan `update app.settings set value='prod' where key='env'`, kalau tidak `00_katalog` tes 29 gagal), golden `support/golden-s9.{sql,json}` (T17), registry: T17, Z1, Z3, Z9, Z10, C9, B13 (laporan) aktif.

- §7 satu kewajiban dinilai per label periode gajian (`private.bill_due_in_label`, `app.period_of_label`), bukan bulan kalender. Kemunculan pertama = `private.bill_first_on` (`starts_on` atau awal bulan tagihan dibuat WIB, mana yang lebih akhir), sama dengan materialisasi. `tg_obligation_xor` cabang tagihan mengunci kategori `FOR SHARE` (cacat §7: lolos saat `update_category` memindah induk paralel).
- §9 tambahan di luar BSD: `api.update_bill`, `api.skip_bill_occurrence`, `api.unskip_bill_occurrence`, `p_amount` di `post_bill_occurrence` (K12), kode `DK422 bill_account_kantor` (dompet Kas Kantor ditolak di `create_bill`, `update_bill`, `post_bill_occurrence`), `bill_archived`, `already_posted`.
- Kemunculan **terbuka** = belum dilewati dan tanpa entri bayar hidup (`private.occurrence_posted`); kemunculan yang entri bayarnya dibatalkan dihitung terbuka. `update_bill` mengganti kemunculan terbuka dengan `due_on >= hari ini`; `archive_bill` melewati semua kemunculan terbuka dan melepas tautan ke entri batal.
- `update_bill` yang memajukan tanggal ke sebelum hari ini (tetapi tidak sebelum kemunculan pertama) membuat kemunculan bulan berjalan yang langsung lewat jatuh tempo. Diterima: UI menampilkannya di `Lewat jatuh tempo`, pengguna bisa `Lewati bulan ini`.
- Batasan yang diterima (review Task 5): (1) entri bayar yang dibatalkan lalu kemunculannya dibayar ulang, dilewati, atau diganti `update_bill`, tidak tertaut lagi; memulihkan entri lama dari Sampah menghasilkan dua pengeluaran hidup untuk satu kemunculan. Ledger tetap mengikuti tindakan pengguna; tidak ada peringatan di S9. (2) `api.update_entry` bisa memindah entri bayar ke Kas Kantor atau kategori lain; kemunculan tetap lunas. Penolakan `bill_account_kantor` hanya berlaku di fungsi tagihan.
- §8/§9 anggaran (0119): `budgets.month` = label periode gajian; `budget_progress` menjumlah realisasi atas `app.period_of_label` (bukan bulan kalender) dan menambah kolom `remaining` (`amount - spent`, negatif bila lewat). Tambahan di luar BSD: `api.copy_budgets` (K13; tidak menimpa, wajib bentrok dilewati per baris, kategori terarsip dilewati), `api.budget_overview` (layar Rencana; kategori induk terarsip yang beranggaran ikut, kolom `archived`), kode `DK422 category_not_root` di `set_budget` (subkategori atau induk yang sudah dipindah jadi anak; sebelumnya FK `23503`). `set_budget`/`delete_budget`/`copy_budgets` memanggil `assert_member` sebelum baca kategori dan DML (trigger XOR tidak menjadi oracle) dan mengisi `updated_at = app.now()`.
- §10 cek kualitas data: DQ13 (error) satu kewajiban, kueri invarian `xor_violations` di `tests/99_konkurensi.sql` dibatasi ke anggaran berlabel periode berjalan ke depan (review Task 6: bentrok label lampau tidak lagi memengaruhi aman dipakai dan tidak boleh membuat alert merah selamanya). XOR dinilai saat tulis saja; perubahan `payday_rule` atau `app.holidays` sesudahnya tertangkap DQ13 pada `dq_reconcile` berikutnya. `dompetku_auditor` mendapat EXECUTE pada `private.bill_due_in_label`, `private.bill_first_on`, `app.period_of_label`, `app.effective_payday`, `app.pay_period`.
- §10 job: `materialize_bills` dijadwalkan worker 00:05 WIB (K3, check `dompetku-jobs`).
- §8.2/§8.2a aman dipakai (0120): `api.safe_to_spend` memakai `app.pay_period(ruang, hari ini)` sebagai satu sumber untuk batas tagihan (`until` = sehari sebelum gajian efektif berikutnya) dan label anggaran wajib (`budget_progress(ruang, label_month)`), tanda tangan dan kolom hasil 0102 tetap; `bills_until_eom` mempertahankan namanya (kontrak web) walau batasnya kini akhir periode gajian. Tagihan terbuka = `bill_schedule` belum `posted` (entri bayar batal = terbuka lagi), belum dilewati, tagihan aktif, termasuk lewat jatuh tempo. Kemunculan lewat jatuh tempo dari periode lalu yang ikut dipotong bersama anggaran wajib periode berjalan **bukan hitungan dobel**: keduanya kewajiban periode berbeda (aturan satu kewajiban dinilai per label). Nominal yang dipotong = nominal kemunculan (perkiraan, K12); sesudah dibayar yang dihitung entri. Bayar di muka tidak dipotong lagi. Aturan gajian kosong (rumah tangga baru dari `bootstrap_owner`) = bulan kalender, sama dengan versi S5 untuk ruang tanpa tagihan/anggaran.
- Tambahan di luar BSD (0120): `api.spend_pace(p_space_id, p_today)` (K7) mengembalikan `avg_daily` = floor(Pengeluaran §8.1 tanggal [hari ini - 30, hari ini - 1] / 30) dengan pembagi tetap 30 (ruang baru mendapat rata-rata lebih kecil), `overdue_bills` (kemunculan terbuka dengan jatuh tempo < hari ini), dan `holidays_known` dari `app.pay_period` (aturan kosong selalu `true`, jadi Beranda tidak memberi tanda libur untuk rumah tangga tanpa aturan). Keadaan `Aman`/`Hati-hati`/`Lewat batas` disusun di aplikasi dari angka ini, tanpa aritmetika uang.
- Realisasi anggaran **wajib** (`budget_progress`, `budget_overview`) tidak menghitung entri bayar tagihan yang kemunculannya jatuh tempo di luar periode itu (review Task 7). Tanpa ini, membayar tagihan lewat jatuh tempo periode lalu (atau bayar di muka) pada kategori beranggaran wajib menurunkan sisa wajib sekaligus tagihan, sehingga aman dipakai naik sebesar nominal tagihan. Anggaran tidak wajib memakai realisasi penuh. Akibatnya realisasi anggaran wajib bisa lebih kecil dari pengeluaran kategori yang sama di Laporan; selisihnya = pembayaran tagihan periode lain.
- §8 Laporan (0121), tambahan di luar BSD, semua INVOKER atas `app.report_lines` + `app.report_class()` (satu sumber dengan Beranda): `api.category_summary(p_space_id, p_from, p_to)` memberi jumlah **langsung** per kategori (baris induk = pengeluaran langsung induk, tetap ada dengan `amount` 0 bila hanya anaknya terpakai) dan `root_total` induk + anak (= realisasi `budget_progress` anggaran tidak wajib untuk rentang periode yang sama; realisasi anggaran wajib bisa lebih kecil karena bayar tagihan periode lain tidak dihitung di sana), baris `uncategorized` (per type) dan `fee` (kelas `expense_fee`); permil `pct10`/`root_pct10`/`pct10_in_root` dibulatkan ke bawah dengan penyebut **Pengeluaran penuh** (`expense` + `expense_fee`) untuk pengeluaran, jadi persen kategori dan angka besar Laporan memakai total yang sama (spesifikasi Claude Design menulis "total pengeluaran berkategori"; pada data demo tanpa biaya keduanya sama). Kolom `name`, `icon`, `archived` ikut agar layar tidak butuh kueri kategori kedua; kategori terarsip yang masih punya transaksi di rentang tetap dihitung. `api.period_trend(p_space_id, p_label_month, p_count, p_basis)` memberi 1..12 periode `gajian` (`app.period_of_label`) atau `kalender` yang berakhir di label (tanggal 1), dengan `complete`, `is_current`, `days_left` dari `app.today()`, `holidays_known` (petunjuk libur per periode; kalender selalu `true`), dan `delta_pengeluaran` terhadap periode sebelumnya (juga di luar jendela), NULL bila periode ini belum lengkap, periode sebelumnya tanpa line hidup, atau periode sebelumnya memuat tanggal entri hidup tertua ruang (data awal parsial; saldo awal ikut dihitung sebagai entri). `api.excluded_summary(p_space_id, p_from, p_to)` memberi Σ per kelas `x_*` dan arah line (`in`/`out`) yang > 0, sama dengan `period_summary.inflow/outflow`. Kontribusi tetap `api.member_contributions` dengan batas periode (K10). BSD §13 #9 di `07_ledger_uang`: 53 kombinasi enum yang lolos cek bentuk memberi tepat 12 kelas (tiga kelas spec §9.1 sisa milik M3/M4).

**Catatan Pra-S10 (2026-11-09, branch `claude/m2-pra-s10-utang-s9`):** migrasi `0122_tagihan_batas_idem.sql` (expand-only) menutup dua temuan keamanan rendah dari review S9: (1) `private.materialize_bill` membatasi `v_through` maksimal `app.today() + 400` agar `jobs.materialize_bills(p_through)` dengan tanggal jauh di masa depan tidak membangkitkan ribuan baris sekaligus; (2) `api.create_bill` dan `api.post_bill_occurrence` memeriksa keanggotaan ruang (`app.assert_member`) sebelum `private.idem_begin`, sehingga pemanggil bukan anggota yang memakai ulang `client_id` miliknya sendiri tetap ditolak `DK404` (`space_not_found` / `bill_not_found`), bukan `DK410 idempotency_key_reused`. Di lapisan web: utang S7/S8/S9 (riwayat dompet + biaya transfer, pemetaan `DK401` dan loader `not_found` → 404, deduplikasi kueri `hasActiveBillsTx` di `loadBeranda`, salinan `partnerName`/`Catatan`/`Kamu`, penghapusan prop mati `SafeToSpendCard`, perbaikan critique minor `S9-C3`, `S9-C4`, `S9-C5`, `S9-C6`, `S9-C10`, `purls` di `.trivyignore.yaml`, deduplikasi fixture e2e, dan spesifikasi Web Vitals `apps/web/tests/e2e-ledger/vitals.spec.ts`) diselesaikan sebelum masuk fitur inti S10.

**Catatan WA (2026-11-10, branch `ccr-6fc4b982-0wmz1i`, PR #27):** fitur Catat lewat WhatsApp (OpenWA). Satu migrasi, `0123_wa_catat.sql` (expand-only; down hanya lokal/CI, ditolak bila `app.settings env = 'prod'`). Spec: `docs/superpowers/specs/2026-11-09-catat-wa-openwa-design.md` (bagian "Perubahan saat implementasi" menggantikan teks spec bila berbeda); serah-terima dan langkah pemilik: `docs/superpowers/handoff/wa.md`; pasang: `docs/ops/runbook-wa.md`. Ledger tidak berubah: entri WhatsApp lewat `createEntry`/`voidEntry` yang sama dengan app, atas nama user hasil pemetaan nomor.

- §5 tabel baru, semuanya RLS ENABLE + FORCE:
  - `app.wa_links(user_id pk, phone_e164 unik, verified_at)`: satu nomor E.164 (`^\+[1-9][0-9]{7,14}$`) per user dan satu user per nomor. FK ke `auth."user"` restrict.
  - `app.wa_link_codes(user_id pk, code_hash unik, expires_at)`: hanya hash SHA-256 (hex) dari kode 6 karakter huruf besar. Hash tanpa garam atas ruang kode 30 bit; anti tebak ada di web (lihat di bawah), bukan di DB. Satu kode aktif per user (kode baru menimpa).
  - `app.wa_messages(message_id pk, user_id, entry_id null, entry_version null, status, created_at)`: dedupe pesan, status, dan "catatan WhatsApp terakhir". `status` in `pending`, `recorded`, `rejected`, `cancelled`, `ignored`; `recorded` mewajibkan `entry_id` dan `entry_version`. Tanpa FK ke `entries` (entri bisa di-purge). `entry_version` adalah kolom di luar kontrak awal: versi entri saat dicatat, dipakai `batal` ("belum diubah sejak itu"). Teks mentah pesan tidak disimpan; `message_id` yang disimpan adalah SHA-256 hex dari id OpenWA (id mentah bisa memuat nomor).
- §9 fungsi baru (tanda tangan akhir):
  - `api.wa_create_link_code() returns jsonb` DEFINER (pemilik `dompetku_api`): `{code, expires_at}`; butuh user dan profil (`DK401`); alfabet 32 simbol tanpa `0/O/1/I` dari byte acak `gen_random_uuid()`; berlaku 10 menit.
  - `api.wa_confirm_link(p_code, p_phone) returns uuid` DEFINER: user_id bila kode cocok, belum kedaluwarsa, dan nomor belum milik user lain; selain itu NULL tanpa membedakan sebab (kode tidak dikonsumsi bila nomor milik user lain). Sukses mengganti nomor lama user itu, menghapus kode, mencatat `wa_linked`.
  - `api.wa_resolve_sender(p_phone) returns uuid` DEFINER: user_id atau NULL, hanya membaca.
  - `api.wa_unlink(p_via text default 'app') returns void` DEFINER: hapus nomor dan kode tertunda; `wa_unlinked` hanya bila ada nomor yang dihapus, meta `via` = `p_via`. `p_via` daftar tertutup: `app` (tombol Putuskan), `password_reset` (web, sesudah reset kata sandi selesai), `session_revoked` (web, sesudah masuk dengan kode pemulihan yang mencabut semua sesi); lainnya, termasuk NULL, `DK422 invalid_via`.
  - `api.wa_default_account(p_space_id) returns uuid` INVOKER STABLE: dompet pada kaki `main` entri income/expense hidup terbaru buatan user di ruang itu, atau, tanpa riwayat, dompet aktif pertama dengan `operasional` lebih dulu lalu `sort_order, created_at, id`. **Tidak pernah dompet `kantor`** (di kedua cabang; ruang yang hanya punya dompet kantor = NULL, web membalas "belum ada dompet aktif"), supaya pengeluaran sesudah talangan tidak diam-diam masuk Kas Kantor.
  - `api.wa_claim_message(p_message_id) returns boolean` INVOKER: insert status `pending`, `created_at = app.now()`. True untuk id baru, atau untuk klaim `pending` milik sendiri yang lebih tua dari 30 detik (pemulihan bila proses mati sebelum `finish`; `created_at` disegarkan sehingga hanya satu pengambil alih yang menang). Selain itu false (duplikat, atau id milik user lain).
  - `api.wa_finish_message(p_message_id, p_status, p_entry_id default null) returns void` INVOKER: hanya pesan sendiri (`DK404 wa_message_not_found`), entri harus terlihat (`DK404 entry_not_found`), mencatat versi entri.
  - `api.wa_last_cancellable(p_current text) returns jsonb` INVOKER STABLE: `{entry_id, space_id, version}`. Mengambil pesan `pending`, `recorded` atau `cancelled` terbaru milik user selain `p_current` (hash id pesan `batal` yang sedang diproses, sudah diklaim `pending`); hanya bila yang terbaru itu `recorded`, dicatat <= 10 menit lalu, entri hidup, dan versi sama dengan saat dicatat. Selain itu NULL (juga bila `p_current` NULL). Pesan lain yang masih `pending` (catatan sedang berjalan, atau `finish('recorded')` gagal sesudah `createEntry`) menghalangi batal. **Tidak pernah mundur ke pesan yang lebih lama**: `batal` kedua sesudah `batal` pertama tidak menyentuh catatan sebelumnya.
  - `private.wa_audit(p_user_id, p_event, p_via) returns void` DEFINER milik `dompetku_owner`, EXECUTE hanya `dompetku_api`; hanya `wa_linked` (via selalu `whatsapp`) dan `wa_unlinked` (via dari `api.wa_unlink`, bukan `whatsapp`), meta `{"via": ...}` (tanpa nomor); bentuk via `^[a-z_]{1,32}$`, selain itu `DK422 invalid_via`.
- Hak dan RLS: web punya SELECT `wa_links` (policy `own_read`) dan SELECT/INSERT/UPDATE `wa_messages` (policy `own`, baris sendiri, pola `app.product_events`); web tidak punya akses ke `wa_link_codes`. EXECUTE `api.wa_confirm_link` dan `api.wa_resolve_sender` hanya `dompetku_web` (PUBLIC kosong, diuji). `dompetku_api` punya S/I/U/D di `wa_links` dan `wa_link_codes` dengan policy `own_or_lookup`. Auditor tidak diberi akses ke tabel WA.
- **Invarian policy api yang dilebarkan GUC:** policy `own_or_lookup` melebarkan akses `dompetku_api` ke baris user lain lewat GUC lokal transaksi `app.wa_user_id`, `app.wa_phone`, `app.wa_code_hash` (pola `app.invite_token_hash`, 0008). Aman hanya selama (1) hanya `wa_confirm_link` dan `wa_resolve_sender` mengisi GUC itu, mengosongkannya lagi sebelum kembali, dan keduanya hanya bisa dipanggil `dompetku_web`; (2) policy web tidak membaca GUC apa pun (diuji: web yang mengisi GUC sendiri tetap tidak melihat baris user lain). Fungsi baru yang menulis GUC itu harus mengulang uji ini.
- §6 audit: dua event sistem baru, `wa_linked` dan `wa_unlinked`, masuk CHECK `audit.events.events_event_check` dan daftar reserved `audit.log` (tidak bisa ditulis dari app). Entri yang dicatat lewat WhatsApp **tidak** punya event audit; jejaknya baris ledger dan `app.wa_messages`. `00_katalog` dan `04_audit` diperbarui.
- Web (`apps/web/src/server/wa/`, route `/api/wa/webhook`):
  - Urutan route: fitur mati (variabel `WA_*`/`OPENWA_*` kosong) 404; konfigurasi setengah jadi 503 (body generik `{"ok":false}`; log `[wa] config_error` paling banyak sekali per 60 detik per proses karena terjadi sebelum verifikasi); `Content-Length` lebih dari 64 KiB 413, lalu body dibaca streaming (`readBodyCapped`, `getReader()`) dengan batas keras 64 KiB: lewat batas = `cancel()` dan 413; HMAC-SHA256 atas **byte mentah** (bukan `text()`) dengan `WA_WEBHOOK_SECRET`, banding waktu-tetap, header `X-OpenWA-Signature: sha256=<hex>` (tanpa stempel waktu, jadi tanpa jendela replay; dedupe lewat `wa_messages`) 401; lalu parse. Semua jawaban `Cache-Control: no-store`. gw menjawab 404 untuk `/api/wa/*` dari luar.
  - Pengirim: `senderPhone ?? from`, dinormalkan ke E.164 (`@c.us`, `@s.whatsapp.net`, `08…`, `62…`, `+62…`). `@lid` tanpa `senderPhone` (butuh `RESOLVE_LID_TO_PHONE=true` di OpenWA) diabaikan tanpa balasan. Hanya chat pribadi, bukan pesan sendiri, hanya teks.
  - Id pesan: `key = sha256hex(messageId)`; `key` dipakai untuk klaim `wa_messages` dan `clientId = uuidV5(WA_CLIENT_NAMESPACE, key)`, sehingga webhook ulang menjadi `replayed`, bukan entri ganda.
  - Batas laju: per nomor, jendela bergeser, `WA_RATE_PER_MIN` (bawaan 30), dicek sebelum pencarian pengirim (nomor asing ikut dibatasi), lewat batas = diabaikan tanpa balasan. Petunjuk "nomor belum terhubung" maksimal sekali per jam per nomor. Batas laju `hubung`: 5 per jam per nomor dan 30 per jam global (kunci `*`); batas dipakai sebelum DB dan balasannya sama dengan kode salah. Semua batas di memori satu proses (hilang saat restart).
  - Nominal di atas `WA_MAX_AMOUNT` (bawaan Rp100.000.000) ditolak ("Gunakan app"). `saldo_negatif` ditolak dari WhatsApp (tanpa penimpaan lewat chat; balasan mengarah ke app). Kategori: kamus kata kunci (0107) didahulukan, tanpa kecocokan dipakai saran teratas `api.suggest_categories` (riwayat, lalu nama); tidak ada kategori "Lainnya" di seed 0106.
  - Dompet per pesan (2026-11-10, tanpa migrasi): parser mengambil token `@nama` (`wallet`), `wallet.ts` mencocokkannya (nama persis, awalan nama, awalan kata/kantong; tepat satu per tingkat) dengan `app.accounts` aktif ruang tujuan, dibaca lewat `withLedger` di bawah RLS user pengirim (dompet ruang lain dan user lain tidak terlihat). Tidak ketemu/ambigu = ditolak dengan daftar penanda, log `rejected wallet_none|wallet_ambiguous`. `@kantor` eksplisit boleh (kantong `kantor` hanya ada di ruang Pribadi: CHECK `accounts` `pocket <> 'kantor' or space_kind = 'personal'`, jadi di Bersama tidak ada kandidat); dompet bawaan (`api.wa_default_account`) tetap tidak pernah `kantor`. Dompet bawaan = catatan terakhir user (termasuk yang dipilih lewat `@nama`). Balasan ✅ dan `insufficient` menyebut nama dompet. Fase 2 (perintah dompet bawaan permanen, tabel + migrasi) ditunda.
  - Tanggal per pesan (2026-11-11, tanpa migrasi): parser mengambil `kemarin`/`kmrn`/`kemaren`, `tgl|tanggal` + (D, D/M, D-M, D/M/YYYY, YYYY-MM-DD, D + nama bulan), dan ISO telanjang (`date` = `DateSpec`, murni); `date.ts` `resolveDate` memadukannya dengan `app.today()` yang dibaca dari DB di transaksi `withLedger` (bukan jam proses, supaya sama dengan `private.check_date`: masa depan `DK400`, sebelum 2000-01-01) lalu `createEntry({occurredOn})`. Masa depan ditolak lebih dulu dengan teks sendiri; `before_opening` (DK422, tanggal < `accounts.opened_on`) dibalas dengan nama dompet. Batas mundur WA 366 hari (`too_old`, di atas batas ledger 2000-01-01); `occurredOn` selalu dikirim bila ada penanda tanggal; `idem_mismatch` (hash idempotensi memuat `p_occurred_on`; tanggal relatif berubah lintas tengah malam pada klaim yang diambil ulang) dibalas "mungkin sudah tercatat", bukan "tidak bisa dicatat"; klaim pesan dibiarkan `pending` (tanpa `finish('rejected')`) karena `wa_last_cancellable` tidak menghitung `rejected` dan `batal` tidak boleh mundur ke catatan lama. Penolakan parser `bad_date`/`many_dates`, log `rejected date_future|date_invalid|date_too_old|before_opening|idem_mismatch`, tanpa teks tanggal. `wa_last_cancellable` memakai `created_at` pesan (bukan `occurred_on`), jadi `batal` tetap 10 menit sesudah dikirim.
  - `batal` (kata persis): `api.wa_last_cancellable(p_current)` lalu `voidEntry` dengan `expectedVersion`; di luar aturan = balasan "tidak bisa dibatalkan dari WhatsApp" tanpa perubahan.
  - Log hanya kode mesin (SQLSTATE, errno, kode domain, alasan parser); teks, nominal, nomor, id pesan, dan kode hubung tidak pernah dilog. Kegagalan kirim balasan hanya dilog; entri tetap tersimpan.
- Batasan yang diterima: `wa_messages` belum punya retensi (tumbuh terus; job purge menyusul); `wa_claim_message`/`wa_finish_message` berstatus INVOKER non-STABLE dan terdaftar sebagai pengecualian tertutup di `00_katalog`; down migrasi gagal bila `audit.events` sudah memuat `wa_linked`/`wa_unlinked`. Daftar lengkap butir minor: `docs/superpowers/handoff/wa.md` "Dibawa ke S10".

**Catatan S10 (2026-11-12, branch `ccr-779b3416-vsu3pa`):** anggaran subkategori, Review bulanan, ekspor CSV, retensi pesan WhatsApp. Migrasi `0124`–`0128`, semua expand-only dalam arti tanda tangan fungsi `api.*` yang dipakai web lama (down hanya lokal/CI, ditolak bila `app.settings env = 'prod'`). Plan dan ruling per task: `docs/superpowers/plans/2026-11-11-dompetku-v2-s10-anggaran-sub-review-csv.md`; desain: `docs/design/s10-bingkai.md`; serah-terima: `docs/superpowers/handoff/s10.md`.

- `0124` (utang WA): trigger `private.wa_messages_clock` memaksa `created_at = app.now()` untuk role web; `api.wa_finish_message` hanya menerima entri buatan pemanggil.
- `0125` (§6, §7, §9, §13 butir 27 diganti): `app.budgets` kehilangan kolom `category_is_root`; FK `(space_id, category_id, category_type)`. Trigger DEFINER `private.tg_budget_tree` (kunci advisory `dompetku.budget:<ruang>`, jalan sesudah `budgets_obligation_xor`): rincian (subkategori) beranggaran hanya bila induknya beranggaran di label yang sama (`DK422 parent_budget_required`), Σ rincian ≤ induk dari dua arah (`sub_exceeds_parent`), rincian tidak wajib (`sub_not_wajib`), kunci baris tak berubah (`budget_key_immutable`); `private.tg_budget_cascade` (AFTER DELETE) menghapus rincian label itu bersama induknya. `set_budget` tanpa `category_not_root`; `budget_progress` (aman dipakai, Laporan) hanya induk, jadi tidak dobel.
- `0126` (§8, §9): `budget_overview` + `parent_id`, `sub_allocated`, `max_amount` (uang dihitung di SQL) dan baris rincian; `copy_budgets(ruang, dari, ke, p_adjust_pct default 0)` (−90..100; ≠ 0 dibulatkan ke Rp1.000: induk ke atas, rincian ke bawah, rincian < Rp1.000 `skipped_conflict`; kolom hasil `skipped_parent`); DQ14 (rincian tanpa induk atau Σ > induk) di `dq_run`.
- `0127` (§8, §10): `api.export_entries(ruang, dari, sampai)` INVOKER VOLATILE: satu baris per KAKI entri hidup dari `report_lines` (Σ per kelas = Laporan), `assert_member` lebih dulu, rentang ≤ 3660 hari, batas baris `app.settings export_max_rows` (50.000, `DK422 export_too_large`), pencatat dari `space_roster`, audit event `export` meta `{count, via}` (kunci meta audit tertutup). `statement_timeout` dinaikkan lokal transaksi sampai 30 s oleh `server/ledger/ekspor.ts` (butir §15.7).
- `0128` (§10): `jobs.purge_wa_messages()` (DEFINER owner, EXECUTE hanya worker): `wa_messages` > 14 hari apa pun statusnya; job 01:27 WIB. Catatan keamanan replay: dedupe pesan hanya selama baris ada, jadi web mengabaikan pesan dengan `data.timestamp` > 7 hari dan sisanya ditahan idempotensi ledger 30 hari.
- Web: Review bulanan membaca fungsi yang sama dengan Laporan dan Rencana (tanpa angka sendiri); CSV memakai escape rumus (`= + - @`, TAB, CR, dan sesudah `;`), nominal integer polos.

**Catatan S11 (2026-11-13, branch `ccr-f260701e-61yx7j`):** utang/piutang di ruang Pribadi: kontak, utang, cicilan, utang berjalan tanpa efek kas. Migrasi `0129`–`0131`, expand-only (satu kolom baru berdefault, tabel dan fungsi baru, lima fungsi diganti utuh dengan tanda tangan sama; down hanya lokal/CI, ditolak bila `app.settings env = 'prod'`). Plan dan ruling per task: `docs/superpowers/plans/2026-11-12-dompetku-v2-s11-utang-piutang.md`; desain: `docs/design/s11-bingkai.md`; serah-terima: `docs/superpowers/handoff/s11.md`.

- `0129`: nilai enum `app.entry_kind` `debt_principal` dan `debt_payment` (file sendiri karena nilai enum baru tidak boleh dipakai di transaksi yang sama).
- `0130` (§6, §9): `app.contacts` (hanya Pribadi: CHECK `space_kind = 'personal'` + FK `(space_id, space_kind)`; nama 1..60 sesudah `btrim`, unik tanpa beda huruf di antara kontak aktif `contacts_name_unique`; arsip lewat `archived_at`, tidak pernah dihapus) dan `app.debts` (`direction` `borrowed`/`lent`, `title` opsional 1..80, `principal` 1..1e13, `mode` `baru`/`berjalan`, `opened_on`, `note` opsional 1..200, hapus lunak `voided_at`/`voided_by`; FK komposit `(space_id, contact_id)`). `private.tg_debt_guard` (INVOKER, bukan DEFINER, supaya kontak ruang lain tidak menjadi oracle `contact_archived`): `principal`, `direction`, `mode`, `space_id` tidak bisa diubah (`DK422 debt_immutable`), kontak baru harus terlihat dan aktif (`DK404 contact_not_found`, `DK422 contact_archived`). `app.entries.debt_id` (FK komposit ke `debts`; CHECK kind utang <=> `debt_id`; CHECK kind utang hanya Pribadi, B10; indeks unik `entries_debt_principal_live`: satu pokok hidup per utang). `private.assert_entry_shape` + cabang utang (satu line `main`, tanpa counter/fee, dompet bukan Kantor; pokok `borrowed` main > 0 dan `lent` main < 0, hanya mode `baru`, `|main| = principal`; cicilan `borrowed` main < 0 dan `lent` main > 0). `app.report_class` + kelas `x_pokok_utang` dan `x_pelunasan_utang` (bukan income/expense; `period_summary`, `excluded_summary`, dan `export_entries` membaca `report_lines`, jadi kelas baru ikut tanpa perubahan; Pemasukan/Pengeluaran, anggaran, laju belanja, dan Kontribusi menyaring kelas tertentu, jadi tidak berubah). View `app.debt_balances` (`security_invoker`): `paid` = Σ `|main|` cicilan hidup, `remaining` = `principal - paid`; sisa tidak pernah disimpan sebagai kolom. DQ03 mengenal kind utang. RLS ENABLE + FORCE pola ruang; tulis hanya `dompetku_api` (tanpa DELETE).
- `0131` (§8, §9, §10): kolom `app.entries.voided_with_debt` (CHECK: hanya pada entri batal bertipe utang) menandai entri yang ikut `void_debt`; `restore_debt` hanya memulihkan entri bertanda ini, jadi cicilan yang dibatalkan sendiri sebelumnya tetap batal. Urutan kunci seragam: utang (`private.lock_debt`, `FOR NO KEY UPDATE`) lalu entri (urut id) lalu akun; Σ cicilan dibaca dari `debt_balances` sesudah kunci utang, jadi dua pembayaran paralel tidak bisa melewati pokok (C3).
  - Fungsi `api.*`: `create_contact`, `rename_contact`, `archive_contact`, `create_debt`, `update_debt_info`, `pay_debt`, `void_debt`, `restore_debt` (tulis, DEFINER, idempoten `client_id` bila membuat baris), `list_contacts`, `list_debts`, `debt_detail` (baca, INVOKER, `assert_member` di awal). Cicilan dibatalkan dan dipulihkan lewat `void_entry`/`restore_entry` biasa.
  - `create_debt`: mode `baru` = utang + entri pokok atomik (`occurred_on = opened_on`; `borrowed` uang masuk, `lent` uang keluar; `saldo_negatif` bila `lent` membuat saldo negatif tanpa `p_allow_negative`); mode `berjalan` = baris utang saja, tanpa dompet, nol efek saldo dan Laporan (K2). Kontak lewat `p_contact_id` atau `p_contact_name` (kontak baru dibuat di transaksi yang sama dan ikut idempoten). Ruang Bersama = `DK422 debt_personal_only`.
  - `pay_debt`: hasil memuat `principal`, `paid`, `remaining`, `paid_pct` (dibulatkan ke bawah), `settled`, dan `quick {p25, p50, full}` (25% dan 50% dari SISA, rupiah penuh dibulatkan ke bawah; `p25`/`p50` null bila hasilnya 0). Semua angka dihitung di SQL (`private.debt_numbers`).
  - `void_debt`/`restore_debt`: atomik atas pokok + semua cicilan hidup + baris utang; hasil memuat `effects` = efek per dompet (`private.debt_effects`, tanpa nol); pulihkan dalam 90 hari (`restore_window_closed`), `saldo_negatif` per dompet.
  - Jalur generik yang ditutup: `private.set_void_state` menolak pokok (`debt_principal_locked`; hanya lewat Hapus utang), mengunci utang dulu untuk cicilan, `debt_deleted` bila utang terhapus, dan pulihkan cicilan yang membuat Σ melebihi pokok = `payment_exceeds`. `api.purge_entry` menolak entri `voided_with_debt` (`debt_deleted`). `api.trash_list` tidak memuat entri utang yang terhapus (signature tetap; pemulihan lewat segmen Utang). `update_entry` dan `move_entry_to_space` sudah menolak kind utang (`kind_not_editable`, `kind_not_movable`).
  - Kode galat baru: `DK422` `debt_personal_only`, `contact_name_taken`, `contact_archived`, `debt_immutable`, `debt_deleted`, `payment_exceeds`, `payment_before_opened`, `debt_account_kantor`, `debt_principal_locked`; `DK404` `debt_not_found`, `contact_not_found`; `DK400 invalid_argument` dengan `detail` nama kolom (`name`, `direction`, `mode`, `principal`, `title`, `contact`, `account_id`, `amount`, `occurred_on`, `note`). Pesan dan detail tanpa nominal dan nama. Tanpa event audit baru (mutasi ledger tercatat di `entry_history`).
  - Purge: `jobs.purge_voided` tidak menghapus entri `voided_with_debt` selama utangnya terhapus ≤ 90 hari (sama dengan jendela `restore_debt`). Sesudah lintasan entri, baris `app.debts` terhapus > 90 hari yang tidak lagi dirujuk entri ikut dihapus TANPA event audit sendiri (event `purge_voided` hanya menghitung entri); utang berjalan tanpa cicilan yang terhapus tidak meninggalkan jejak. Kontak tidak pernah dihapus.
  - DQ05 (error): utang dengan Σ `|main|` cicilan hidup > `principal` (sisa negatif); kueri independen dari `debt_balances`. `private.dq_run` kini 13 baris cek: DQ01, DQ03, DQ04, DQ04b, DQ05, DQ06, DQ07, DQ09 sampai DQ14 (`17_dq`, `09_sampah_purge`).
  - **`api.safe_to_spend` tidak diubah (tetap 0120, kas murni):** pinjaman yang masuk ke dompet operasional menaikkan "aman dipakai" sebesar kas nyata. Rumus yang memotong sisa utang pinjaman ditolak karena bergantung pada dompet tempat pokok berada (uang pinjaman yang dipindah ke Tabungan membuat operasional negatif palsu). Yang dijamin (I6): pokok dan cicilan tidak mengubah Σ pemasukan/pengeluaran, anggaran, laju belanja, dan Laporan. Kartu "Utang yang harus dibayar" terpisah menjadi keputusan terbuka pemilik (S12).
- Web: `server/ledger/utang.ts` (loader + tulis, Zod) dan `_actions/utang.ts` memakai `callApi`/`withLedger`; cek ruang (`assertRowInSpace`) lebih dulu untuk fungsi yang hanya menerima id; B10 ditolak di action sebelum DB. TS tidak menjumlah uang (pratinjau `sisa - jumlah` di sheet adalah satu pengurangan UI, hasil sesungguhnya dari SQL). `EntryVM.debt` dari join `app.debts` + `app.contacts` di `read.ts`. UI: segmen Utang di Rencana (`?bagian=utang`, hanya Pribadi), detail `/pribadi/rencana/utang/{id}`, `/pribadi/kontak`, Menu → Kontak (hanya mode nyata dan Pribadi). Transaksi memberi label `Pinjaman diterima`/`Pinjaman diberikan`/`Pembayaran utang`/`Penerimaan piutang`, tanpa Ubah dan Pindah; pokok tanpa Batalkan; Laporan "Tidak termasuk" memuat kelas baru.
- Batasan yang diterima (rincian di `docs/superpowers/handoff/s11.md`): CSV ekspor memuat baris pokok/cicilan dengan Kategori, Subkategori, dan Catatan kosong (`export_entries` tidak mengambil kontak/judul utang; Σ per kelas tetap benar; perbaikan butuh migrasi, S12); dompet yang dipakai utang lalu diarsipkan membuat `void_debt`/`restore_debt` ditolak `account_archived` (pola `void_entry`); `api.net_worth` hanya kas (piutang/utang masuk S12/S14); `voidEntry` untuk satu cicilan tidak punya `allowNegative`, jadi membatalkan penerimaan piutang saat saldo dompet kurang tidak punya jalur paksa (Hapus utang punya); `errors.ts` memetakan `already_voided`/`not_voided` ke `conflict` untuk semua jalur (tidak terjangkau dari UI lama karena versi dicek lebih dulu).
- Tes: pgTAP 2221 (32 berkas; `29_utang` skema, bentuk, B10, I6; `30_utang_api` API, T6 sampai T9, jendela dan purge 90 hari; `99_konkurensi` C3, C6, INT-12 dengan `tests.fail_after`; `17_dq` DQ05; DQ05 = 0 juga di `09_sampah_purge`); `test:int` 294 (`_actions/__int__/utang.int.test.ts`, `server/ledger/__int__/utang-integrasi.int.test.ts`); e2e `apps/web/tests/e2e-ledger/utang.spec.ts` 14 tes (mode nyata saja; prototipe tidak berubah); `REGISTRY.md` T6 sampai T9, S4, C3, C6, B10 aktif dengan lokasi tes, `MAX_MILESTONE` naik ke M3.

**Catatan S12 (2026-11-14, branch `ccr-6b15bf5f-1cnpb6`):** modal trading (hanya Pribadi), bagi tagihan Bersama (patungan), perbaikan utang S11. Migrasi `0132`–`0136`, expand-only (tabel, view, fungsi, dan nilai enum baru; fungsi lama diganti utuh dengan tanda tangan dan kolom hasil sama; down hanya lokal/CI, ditolak bila `app.settings env = 'prod'`). Plan dan ruling per task: `docs/superpowers/plans/2026-11-14-dompetku-v2-s12-modal-trading-bagi-tagihan.md`; desain dan S12-ADR1: `docs/design/s12-bingkai.md`; serah-terima: `docs/superpowers/handoff/s12.md`; keputusan agen dan persetujuan pemilik: `docs/m0a-keputusan.md`.

- `0132` (§8, §9): `api.export_entries` mengisi Catatan baris `debt_principal`/`debt_payment` dengan `coalesce(deskripsi, kontak · judul)` (tanpa judul = nama kontak; jumlah baris dan Σ per kelas tetap = Laporan; kolom Jenis tetap kunci mesin). `private.lock_debt` memeriksa baris masih ada sesudah `FOR NO KEY UPDATE` dan mengembalikan `DK404 debt_not_found` (purge di antara baca dan kunci; menutup temuan keamanan I1 S11). `api.debt_totals(ruang)` (INVOKER STABLE, `assert_member` lebih dulu, hanya Pribadi, Bersama = `DK422 debt_personal_only`): `borrowed_remaining`, `lent_remaining` (Σ sisa dari `debt_balances`, per utang dijepit >= 0), dan satu `active_count` (utang hidup bersisa, **bukan per arah**). Utang terhapus dan lunas tidak dihitung. Dipakai kartu "Utang yang harus dibayar"; `api.safe_to_spend` tidak diubah.
- `0133`: nilai enum `app.pocket` `trading` dan `patungan` (file sendiri).
- `0134` (§6, §8, §10): CHECK `accounts_trading_personal` (`trading` hanya Pribadi, B10). `api.create_account` diganti: `trading` di Bersama = `DK422 pocket_personal_only`, `patungan` = `DK400 invalid_argument/pocket` (dompet sistem dibuat fungsi patungan). Modal trading tanpa `entry_kind`, tanpa kolom tersimpan: setor = transfer satu ruang dari dompet non-trading ke dompet `trading`, tarik = sebaliknya (kelas `x_transfer`; Σ pemasukan/pengeluaran, Laporan, anggaran tidak berubah, I6; biaya transfer tetap pengeluaran). View `app.trading_capital` (`security_invoker`, per dompet trading): `capital_in`, `capital_out`, `capital_left = max(0, in - out)`, `realized = max(0, out - in)` dari transfer hidup non-trading ↔ trading, **ditambah kaki `space_transfer` hidup di dompet trading** (keluar = tarik, masuk = setor; temuan S2 review, tanpanya saldo turun tanpa modal turun dan `Kurang` muncul palsu); nominal tanpa biaya; transfer antar dua dompet trading, pemasukan/pengeluaran, tagihan, utang, dan Cocokkan saldo tidak dihitung; void/restore menggeser modal tepat sekali karena view membaca `voided_at`. `api.trading_overview(ruang)` (INVOKER STABLE, hanya Pribadi): satu baris per dompet trading aktif (`account_id`, `name`, `balance`, `capital_in`, `capital_out`, `capital_left`, `realized`, `shortfall = max(0, capital_left - balance)`, `has_deposit`) lalu satu baris total (`account_id` NULL, selalu ada, `shortfall` = max(0, Σ sisa modal - Σ saldo)); dompet terarsip tidak ikut. `api.net_worth` (kolom hasil sama, tidak dipakai web): `total` = operasional + tabungan + trading; **tidak ada kolom trading baru**, kas Kantor tetap di luar, patungan tidak pernah ikut. `api.wa_default_account`: bawaan hanya operasional/tabungan (bukan kantor, trading, atau patungan). DQ15 (error): `trading_capital` sama dengan hitung ulang dari Σ transfer dan kaki `space_transfer` (dihitung dari kaki pasangan Bersama). "Aman dipakai" dan saldo Beranda tetap hanya `pocket = 'operasional'`, jadi dompet trading otomatis di luar angka itu.
- `0135` (§6, §7, §11; S12-ADR1 opsi C): dompet sistem ber-pocket `patungan`, satu per ruang Bersama (CHECK `accounts_patungan_shared`, indeks unik parsial `accounts_patungan_one`; `accounts_name_unique` tidak menghitungnya), nama `Patungan`, dibuat malas oleh fungsi patungan. Tabel `app.splits` (satu baris per tagihan: `in_entry_id`, `expense_entry_id`, `payer_id`, `amount`, `voided_at`), `app.split_shares` (bagian per anggota, `amount >= 0`, Σ = `splits.amount` dijaga fungsi + DQ16), `app.settlements` (`from_user` → `to_user`, `amount > 0`, `occurred_on`, `in_entry_id`, `received_entry_id`/`received_at` null sampai diterima, `voided_at`); FK komposit `(space_id, …)`, RLS ENABLE + FORCE, tulis hanya `dompetku_api` (DELETE hanya purge milik owner). View `app.member_balances` (`security_invoker`): saldo per anggota = Σ bayar - Σ bagian + Σ pelunasan dibayar - Σ pelunasan diterima, baris hidup saja, tanpa pembulatan, nol-jumlah per ruang. `app.report_class` + cabang `x_patungan` (kaki `space_transfer` di dompet sistem; bukan `x_setoran_anggota`/`x_diambil_anggota`, jadi Kontribusi S8 tidak berubah; pengeluaran dari dompet sistem tetap `expense`). Penjaga jalur generik `private.tg_split_guard` (DEFINER, konteks `private.split_ctx` = baris `pg_current_xact_id()` yang hanya bisa ditulis fungsi patungan dan `jobs.purge_voided`): ubah/batal/pulihkan/pindah/purge entri patungan = `DK422 split_locked`; dompet sistem dipakai sebagai dompet biasa (catat, transfer, Cocokkan saldo, arsip, tagihan rutin) = `DK404 account_not_found`. `private.tg_member_leave_guard` (BEFORE DELETE `space_members`): keluar dari Bersama saat saldo patungan bukan nol atau ada pelunasan untuknya yang belum diterima = `DK422 split_unsettled` (belum ada fitur "keluar dari Bersama"; penjaga di trigger).
- `0136` (§8, §9, §10): bentuk tagihan = tiga entri yang sudah dikenal ledger dalam satu transaksi: `space_transfer out` dari dompet Pribadi pembayar → `in` ke dompet sistem, plus `expense` dari dompet sistem (dompet sistem bersaldo 0 sesudahnya; kaki Pribadi berkelas `x_setor_bersama`). Pelunasan = pasangan `space_transfer` dompet Pribadi pelunas → dompet sistem (satu sisi, uang menunggu di dompet sistem); terima = pasangan dompet sistem → dompet Pribadi **penerima sendiri**, ditulis penerima. Tidak ada fungsi yang menulis ruang Pribadi selain milik pemanggil. Urutan kunci: baris patungan → entri (urut id) → dompet (`lock_accounts`, selalu termasuk dompet sistem, yang menyerialkan semua mutasi patungan satu ruang); saldo dibaca sesudah kunci (C3-analog).
  - Fungsi tulis `api.*` (DEFINER, idempoten `client_id`): `create_split(p_client_id, p_space_id, p_account_id, p_amount, p_category_id, p_occurred_on, p_description, p_shares jsonb, p_allow_negative)` (pembayar = pemanggil; `p_shares` null = sama rata, sisa ganjil ke pembayar; selain itu `[{user_id, amount}]` dengan Σ = nominal, salah = `invalid_argument/shares`), `void_split`/`restore_split` (hanya pembayar; pulihkan <= 90 hari; `saldo_negatif`; pemilik bagian yang sudah keluar = `split_member_left`), `settle_split(…, p_to_user, p_allow_negative)` (nominal <= min(utang pemanggil, piutang penerima), lebih = `payment_exceeds`), `void_settlement` (hanya pelunas; sudah diterima = `settlement_received`), `receive_settlement(p_client_id, p_settlement_id, p_account_id, p_occurred_on)` (hanya penerima, ke dompetnya sendiri), `void_receipt` (hanya penerima; `settlement_not_received`). Baca (INVOKER): `api.shared_balances(ruang)` (jsonb: saldo per anggota, arah utang, jumlah, pelunasan menunggu diterima; ruang Pribadi = `split_shared_only`) dan `api.split_history(ruang, limit, kursor)` (tagihan dan pelunasan berbaur, terbaru di atas, kursor keyset; baris batal <= 90 hari hanya milik pemanggil; tanpa id atau nama dompet Pribadi).
  - Diganti utuh: `api.trash_list` (entri patungan tidak tampil; pemulihan dari halaman Patungan), `jobs.purge_voided` (baris pelunasan/tagihan batal > 90 hari lebih dulu, lalu entri; entri yang masih dirujuk tidak ikut), `private.dq_run` (kini 15 baris cek: DQ01, DQ03, DQ04, DQ04b, DQ05, DQ06, DQ07, DQ09 sampai DQ16). DQ16 (error): saldo dompet sistem = Σ pelunasan hidup belum diterima; per tagihan Σ bagian = nominal dan kaki masuk/pengeluaran senominal dengan status batal sama; per pelunasan kaki masuk (dan terima bila ada) cocok; entri hidup di dompet sistem wajib dirujuk baris hidup; Σ saldo anggota per ruang = 0. DQ07 tidak membaca dompet sistem.
  - Kode galat baru: `DK422` `pocket_personal_only` (0134), `split_locked`, `split_unsettled` (0135), `split_shared_only`, `split_needs_partner`, `split_account_invalid`, `settlement_received`, `settlement_voided`, `settlement_not_received`, `split_member_left`; `DK404` `split_not_found`, `settlement_not_found`; `DK400 invalid_argument` (detail `pocket`, `shares`, dan kolom lain). Pesan dan detail tanpa nominal dan nama. Tanpa event audit baru.
- Web: `server/ledger/trading.ts` dan `server/ledger/patungan.ts` (loader + tulis, angka dari SQL, TS tidak menjumlah uang selain pratinjau satu pengurangan) dengan `_actions/{trading,patungan}.ts`; `errors.ts` memetakan kode galat baru. Dompet: kelompok Trading, kartu Modal (peringatan `Kurang` hanya dari baris total), Setor/Tarik modal memakai sheet transfer dengan arah terkunci; loader menyaring `patungan` (dan pemilih dompet menyaring `trading`/`patungan`) sebelum UI menjumlah kekayaan bersih, yang kini ikut trading. WA `@nama` tidak mencocokkan dompet trading dan patungan (`@trading` = tidak ketemu, tidak ada di daftar penanda); catatan: komentar header `0134` menyebut `@nama` eksplisit boleh menunjuk trading, kodenya (`server/wa/handle.ts`) menolak. Beranda Pribadi: kartu "Utang yang harus dibayar" (Server Component). Beranda Bersama: kartu "Saldo patungan" (tautan `Lunasi`/`Terima`, bukan sheet); `/bersama/patungan` (riwayat, Lunasi, Terima, batal, `Patungan dihapus`); sakelar `Dibayar dari dompet pribadi` + sheet Pembagian di Catat Bersama; Transaksi memberi label `Bayar untuk Bersama`/`Lunasi patungan`/`Terima patungan` pada kaki Pribadi, kaki dompet sistem disembunyikan dari Transaksi dan feed Aktivitas (satu baris per tagihan), ringkasan Transaksi tidak menghitung kelas `x_patungan`; Laporan "Tidak termasuk" melabeli `x_patungan` = `Patungan`. Batal cicilan utang meneruskan `allowNegative` (dialog `Tetap batalkan`).
- Batasan yang diterima (rincian di `docs/superpowers/handoff/s12.md`): `api.month_summary.transfer` masih menghitung kaki `x_patungan` (web menutupnya lewat kueri ulang; perbaikan bersih = migrasi baru); modal trading langsung dari dompet trading di Catat, tagihan, dan utang hanya disaring di UI, tidak ditolak DB; `debt_totals` hanya satu `active_count`; ekspor CSV Bersama menampilkan nama dompet `Patungan` (kolom Akun); tidak ada Urungkan untuk batal pelunasan; tagihan yang memuat anggota yang sudah keluar tidak bisa dibatalkan/dipulihkan (`split_member_left`).
- Tes: pgTAP 2449 (36 berkas; `31_utang_perbaikan` 15 asersi, `32_modal_trading` 52 asersi (T10/B10/I6), `33_patungan` 41 asersi (B1/B2/B10/B21), `34_patungan_api` 91 asersi (B1/B2/B10/B21/T19); DQ15 dan DQ16 positif di `17_dq`; `99_konkurensi`: kunci utang hilang (K7), pelunasan paralel, hapus paralel pelunasan, purge memegang dan menghapus, `fail_after` di tengah `create_split`); `test:int` 321 (`trading.int`, `patungan.int`, `beranda-utang.int`); e2e `e2e:ledger` `trading.spec` dan `utang2.spec`, `e2e:bersama` `zz-patungan.spec`; `REGISTRY.md`: T10, T19, B21 aktif, I6 dan B10 diperluas, `MAX_MILESTONE` tetap M3.

**Catatan S13 (2026-11-15, branch `ccr-6b15bf5f-1cnpb6`):** tujuan tabungan, 1 dompet = 1 tujuan aktif, di Pribadi dan Bersama. Migrasi `0137`–`0138`, expand-only (satu tabel, satu view, fungsi baru; `private.dq_run` dan `api.archive_account` diganti utuh dengan tanda tangan dan kolom hasil sama; tiga fungsi periode hanya diberi `ROWS 1`; tanpa nilai enum baru; down hanya lokal/CI, ditolak bila `app.settings env = 'prod'`). Plan: `docs/superpowers/plans/2026-11-15-dompetku-v2-s13-tujuan-tabungan.md`; desain: `docs/design/s13-bingkai.md`; serah-terima: `docs/superpowers/handoff/s13.md`; keputusan agen dan persetujuan pemilik: `docs/m0a-keputusan.md`.

- `0137` (§6, §8, §11): tabel `app.goals` (`id`, `space_id`, `space_kind`, `account_id`, `name`, `target_amount`, `target_on`, `status`, `completed_at`, `archived_at`, `created_by`/`created_at`, `updated_by`/`updated_at`; `unique (space_id, id)`; FK `(space_id, space_kind)` ke `app.spaces` dan FK komposit `(space_id, account_id)` ke `app.accounts (space_id, id)`, jadi dompet selalu di ruang yang sama; `created_by`/`updated_by` ke `auth."user"` `on delete restrict`, aman karena hanya anggota ruang berprofil yang menulis, jadi `purge_unfinished_users` tidak terhalang). CHECK: `name` 1..60 sesudah `btrim`; `target_amount` > 0 dan <= 10^13; `target_on` antara **2000-01-01 dan 2100-12-31** (`app.pay_period` menghitung `date + interval`; tanggal di luar rentang timestamp merusak seluruh daftar, jadi batas atas ada di CHECK; "tidak boleh sebelum hari ini" sengaja **bukan** CHECK, dijaga API, supaya tujuan lama tidak menjadi tidak sah saat waktu berjalan); `status` = `text` + CHECK `active`/`completed`/`archived` (bukan enum, pola `debts.direction`); `goals_status_stamps`: `active` tanpa cap waktu, `completed` wajib `completed_at`, `archived` wajib `archived_at` (`completed_at` tetap bila tujuan pernah selesai). **Indeks unik parsial `goals_one_active_per_account on app.goals (account_id) where status = 'active'`** = constraint "1 dompet = 1 tujuan aktif" di DB (PRD:111), juga untuk permintaan paralel (yang kedua `23505`, dipetakan API ke `DK409 goal_exists`); indeks FK lain. Tanpa kolom progres tersimpan, tanpa hapus fisik, tanpa purge. Tanpa `entry_kind`, tanpa `goal_id` di `entries`, tanpa kelas laporan baru (K2).
  - Trigger `private.tg_goal_guard` (BEFORE INSERT OR UPDATE, **SECURITY INVOKER**, pola `tg_debt_guard`: versi DEFINER bisa menjawab pocket/arsip dompet ruang orang lain karena trigger BEFORE berjalan sebelum WITH CHECK RLS): `space_id`, `space_kind`, `account_id` tidak bisa diubah (`DK422 goal_immutable`; ganti dompet = arsipkan lalu buat baru). Pada baris baru atau saat `status` menjadi `active`: dompet harus terlihat di ruang tujuan (`DK404 account_not_found`, seragam untuk dompet ruang lain), `pocket = 'tabungan'` (K3; operasional, kantor, trading, patungan = `DK422 goal_pocket_invalid`), dan tidak terarsip (`DK422 account_archived`). Baris dompet dikunci `FOR SHARE`, bentrok dengan `FOR NO KEY UPDATE` `api.archive_account`, jadi arsip dompet dan tujuan aktif baru di dompet itu saling menunggu (READ COMMITTED membaca ulang).
  - View `app.goal_progress` (`security_invoker`; satu rumus untuk Rencana, Detail dompet, dan daftar Dompet; semua tujuan termasuk selesai/arsip, pemanggil menyaring status): `balance` = saldo dompet **saat ini** dari `app.account_balances` (K2: termasuk saldo sebelum tujuan dibuat), `saved = max(0, balance)`, `remaining = max(0, target_amount - balance)`, `pct = least(100, floor(saved * 100 / target_amount))` (bilangan bulat, dibulatkan ke bawah; < 1% = 0), `reached = balance >= target_amount` (dihitung live, **tidak mengubah status**, K4), `periods_left` (K5) = jumlah periode gajian dari periode yang memuat `app.today()` sampai periode yang memuat `target_on` (selisih label bulan `app.pay_period` + 1, minimal 1), NULL bila `target_on` kosong atau lebih awal dari `app.today()` (WIB, jam tiruan tes), `per_period = ceil(remaining / periods_left)` bila belum tercapai dan `periods_left` terisi. `target_on` terisi dengan `periods_left` NULL berarti tanggal target lewat. Label "per bulan" di UI = per periode gajian (`payday_rule`, mundur ke hari kerja sebelumnya; tanpa `payday_rule` = bulan kalender).
  - **`ROWS 1`** pada `app.pay_period`, `app.period_of_label`, dan `api.pay_period` (selalu satu baris): perkiraan bawaan 1000 baris per pemanggilan `LATERAL` membuat kueri `app.goal_progress` melewati `jit_above_cost` (~0,7 s kompilasi JIT per kueri, menjadi ~2 ms); sekaligus mempercepat pemanggil lama. Hanya metadata perencana; down mengembalikan 1000. `pay_period` dipanggil dengan tanggal yang selalu terisi (`coalesce`), karena fungsi menolak NULL dan filter di subkueri `LATERAL` tidak menjamin fungsi tidak dievaluasi lebih dulu.
  - RLS ENABLE + FORCE: `member_read` (`dompetku_web`, `dompetku_api`; anggota ruang) dan `member_write` (hanya `dompetku_api`, anggota ruang); `dompetku_web` hanya SELECT (tanpa INSERT/UPDATE/DELETE langsung); `dompetku_api` SELECT, INSERT, UPDATE (tanpa DELETE); `dompetku_auditor` SELECT atas tabel dan view (DQ17). Tujuan Pribadi pasangan tidak terbaca atau tertulis, Luar tidak melihat apa pun (B22).
  - **DQ17** (error): tujuan `active` pada dompet terarsip, dompet bukan `tabungan`, atau dompet di ruang lain (menangkap baris yang lolos jalan lain, mis. UPDATE massal). `private.dq_run` kini **16 baris cek**: DQ01, DQ03, DQ04, DQ04b, DQ05, DQ06, DQ07, DQ09 sampai DQ17 (`17_dq` positif; DQ17 = 0 juga di `35_tujuan`).
- `0138` (§8, §9, §10): fungsi tulis `api.*` (DEFINER milik `dompetku_api`, berjalan di bawah RLS `app.goals`; `app.assert_member` lebih dulu; pasangan/Luar = `DK404` seragam; di Bersama semua anggota menulis, K1):
  - `api.create_goal(p_client_id, p_space_id, p_account_id, p_name, p_target_amount, p_target_on default null)`: idempoten `client_id` (`private.idem_begin`/`idem_finish`, hash dari argumen bersih tanpa field turunan); nama 1..60 dan target lewat `private.check_goal` (`DK400 invalid_argument`, detail `name`/`target_amount`); `target_on` > 2100-12-31 = `DK400 invalid_argument/target_on` (= CHECK, sebelum menyentuh data); `target_on` < `app.today()` = `DK422 goal_target_past`; `p_account_id` NULL = `DK400 invalid_argument/account_id`; dompet dikunci (`private.lock_accounts`); `23505` dari indeks unik = `DK409 goal_exists`. Hasil `{goal_id, status: 'active'}`.
  - `api.update_goal(p_goal_id, p_name, p_target_amount, p_target_on)`: hanya tujuan `active` (selain itu `DK422 goal_not_active`); nama, target, tanggal (boleh NULL = hapus tanggal); dompet tidak bisa diganti (K7). **`goal_target_past` hanya bila `target_on` berubah** (`is distinct from` nilai lama) dan < hari ini, jadi tujuan `Lewat tanggal target` tetap bisa diganti nama/target tanpa menghapus tanggalnya (penajaman K7, bingkai Dampak 2).
  - `api.complete_goal(p_goal_id)`: dari `active` hanya bila `reached` (saldo dibaca **sesudah** kunci dompet; belum tercapai = `DK422 goal_not_reached`; menyerah = `archive_goal`); `completed` = sukses tanpa perubahan; `archived` = `goal_not_active`. Mengisi `completed_at`, membebaskan dompet untuk tujuan baru.
  - `api.archive_goal(p_goal_id)` (aktif/selesai menjadi `archived`; sudah diarsip = sukses tanpa perubahan) dan `api.restore_goal(p_goal_id)` (menjadi `active`, kosongkan cap waktu; dompet sudah punya tujuan aktif lain = `DK409 goal_exists`, dompet terarsip = `DK422 account_archived` dari trigger; sudah aktif = sukses tanpa perubahan). Selain `create_goal`, fungsi tulis idempoten secara alami.
  - Pembantu `private.lock_goal` (tujuan terlihat sesudah keanggotaan terbukti; dompet dikunci lebih dulu, lalu baris tujuan `FOR NO KEY UPDATE`; hilang sebelum kunci = `DK404 goal_not_found`) dan `private.check_goal`. Urutan kunci: dompet, lalu tujuan, lalu `FOR SHARE` dompet yang sama di trigger; `archive_account`: dompet, lalu baca tujuan aktif; jalur entri (entri, lalu dompet) tidak menyentuh tujuan, jadi tanpa siklus. Kunci dompet menyerialkan `create_goal`, `restore_goal`, `complete_goal`, dan `archive_account` pada dompet yang sama.
  - Baca (INVOKER STABLE milik owner): `api.list_goals(p_space_id)` memberi baris tujuan + angka `app.goal_progress` (`balance`, `saved`, `remaining`, `pct`, `reached`, `periods_left`, `per_period`) + `account_name`, `account_archived`, `created_by`, `account_has_other_active` (hanya baris selesai/arsip; dipakai `Pulihkan`); urutan: aktif dulu (tercapai lebih dulu, `target_on` terdekat, tanpa tanggal, lebih lama), lalu selesai/arsip terbaru. `api.goal_for_account(p_account_id)` = tujuan aktif dompet itu (0 atau 1 baris); dompet tidak terlihat = `DK404 space_not_found`.
  - **`api.archive_account` diganti utuh** (tanda tangan sama, 0103): dompet dengan tujuan **aktif** = `DK422 account_has_goal` **sebelum** cek saldo (K6); tujuan selesai/arsip tidak menghalangi; selebihnya sama dengan 0103 (`balance_not_zero`). Tidak ada tujuan aktif di dompet terarsip (dijaga trigger, API, dan DQ17).
  - Kode galat baru: `DK409` `goal_exists`; `DK422` `goal_pocket_invalid`, `goal_immutable`, `account_has_goal`, `goal_not_active`, `goal_not_reached`, `goal_target_past` (`account_archived` sudah ada, dipakai ulang oleh trigger); `DK404` `goal_not_found`; `DK400 invalid_argument` dengan `detail` `name`, `target_amount`, `target_on`, `account_id`. Pesan dan detail tanpa nominal dan nama. Tanpa event audit baru.
- **Aturan produk (K1 sampai K10, rincian di plan dan bingkai):** K1 Pribadi dan Bersama, semua anggota Bersama boleh menulis (pola anggaran). K2 progres = saldo dompet saat ini, tanpa penanda "goal" di transfer (menyimpang dari S-43 "transfer bertanda goal" karena 1 dompet = 1 tujuan); setor = transfer/`space_transfer` masuk ke dompet itu, cairkan = keluar; saldo negatif = progres 0. K3 hanya pocket `tabungan`. K4 `reached` live, `Selesaikan tujuan` oleh pengguna (tanpa job dan status basi). K5 laju per periode gajian, label "per bulan", tanggal lewat = `per_period` NULL. K6 arsip dompet bertujuan aktif ditolak. K7 ubah/arsip/pulihkan, tanpa hapus fisik dan purge. K8 segmen `Tujuan` di Rencana (urutan `Anggaran · Tagihan · Tujuan · Utang`), kartu di Detail dompet tabungan, teks tujuan di daftar Dompet, **tanpa kartu Beranda**. K9 definisi "bagian T11" (inferensi agen, **[konfirmasi pemilik]**). K10 tanpa emoji. **I6 terjaga:** setor/cairkan dan membuat/mengubah/menyelesaikan tujuan tidak mengubah Σ pemasukan/pengeluaran, Laporan, Ekspor, anggaran, "aman dipakai" (hanya operasional), maupun kekayaan bersih (tabungan sudah dihitung); `period_summary`, `budget_progress`, `safe_to_spend`, `net_worth` sama sebelum dan sesudah (`35_tujuan`, `36_tujuan_api`).
- Web: `server/ledger/tujuan.ts` (loader `list_goals`/`goal_for_account`, Zod, bigint sebagai string, angka dari SQL; TS tidak menjumlah, mengurangi, membagi, atau membulatkan uang) dan `_actions/tujuan.ts` (create/update/complete/archive/restore; `requireDataUser()`, `withLedger`, `clientId` stabil per sheet); `errors.ts` memetakan kode galat baru. UI: segmen `Tujuan` (`?bagian=tujuan`, loader sendiri supaya galat tujuan tidak merusak Anggaran/Tagihan; `segmentItemDense` untuk empat item di Pribadi pada 320 px), kartu progres (Server Component, bilah `role="progressbar"` satu warna ruang tanpa merah), sheet Tambah/Ubah dan dialog Selesaikan/Arsipkan sebagai pulau malas `tujuan-client`; Detail dompet tabungan: kartu tujuan atau ajakan `Buat tujuan` (dompet terkunci, galat `goal_exists`/`account_archived` tampil di sheet), `ArchiveBlockedCard` varian tujuan dan cabang `account_has_goal` di `archiveFailedText`; daftar Dompet: `{nama tujuan} · {pct}%` menggantikan baris tipe dompet (prop `walletSub`). `DateInput` dan `SaveButton` dipindah dari `features/utang/fields.tsx` ke `components/ui` (batas antarfitur). Prototipe tidak berubah (selain prop `walletSub` opsional).
- Batasan yang diterima (rincian di `docs/superpowers/handoff/s13.md`): tidak ada kartu atau ringkasan tujuan di Beranda dan tidak ada total lintas tujuan; tidak ada feed Aktivitas atau jejak "siapa mengubah" untuk tujuan Bersama (hanya `Dibuat {nama}` di Bersama dua anggota); pocket dan dompet tidak bisa diubah/dipulihkan dari arsip (tujuan yang dompetnya terarsip tidak bisa dipulihkan); setor ke tujuan Bersama dari Pribadi ikut Kontribusi S8 (kelas `x_setoran_anggota`, benar); "Perlu Rp …/bulan" per periode gajian bisa melompat menjelang gajian (UI memberi kalimat penjelas); tujuan selesai/arsip tanpa bilah dan persen (tidak ada snapshot); tanggal target maksimum 2100-12-31.
- Tes: pgTAP 2654 (38 berkas; `35_tujuan` 83 asersi, `36_tujuan_api` 96 asersi; DQ17 positif di `17_dq`; `99_konkurensi`: dua `create_goal` paralel = satu `goal_exists`, `restore_goal` paralel `create_goal`, `archive_account` paralel `create_goal` kedua urutan; `00_katalog` mencakup fungsi dan tabel baru; `09_sampah_purge` dan `16_pindah_ruang` disesuaikan untuk jumlah baris `dq_run`); `test:int` 344 (`tujuan.int`, `dompet-tujuan.int`); e2e `e2e:ledger` `tujuan.spec` dan `zz-dompet-tujuan.spec`, `e2e:bersama` `zz-tujuan.spec` (Bersama dua anggota, kanari tujuan Pribadi tidak ada di HTML/RSC pasangan); `REGISTRY.md`: T11 tetap `belum` (bagian tujuan tercatat, aset = S14), B22 baru aktif, B1 dan I6 diperluas, `MAX_MILESTONE` tetap M3. Kontras isi bilah progres: pasangan `pribadi`/`bersama` terhadap `surface-2` di `token-pairs.ts` (>= 3:1).

**Catatan S14 (2026-11-20, branch `ccr-6b15bf5f-1cnpb6`):** aset non-kas, saham dengan harga di server, kekayaan bersih per ruang sebagai satu fungsi SQL, snapshot harian. Migrasi `0139`–`0145`, expand-only (tabel, view, fungsi, dan nilai enum baru; fungsi lama diganti utuh dengan tanda tangan dan kolom hasil sama kecuali yang disebut drop + create di bawah; down hanya lokal/CI, ditolak bila `app.settings env = 'prod'`). Plan dan ruling per task: `docs/superpowers/plans/2026-11-15-dompetku-v2-s14-aset-saham-net-worth.md` (13 task, awalnya `0139`–`0144`; `0145` ditambah Task 11); desain: `docs/design/s14-bingkai.md`; serah-terima: `docs/superpowers/handoff/s14.md`; keputusan agen dan persetujuan pemilik: `docs/m0a-keputusan.md`. **Task 8 (adapter harga otomatis) belum dikerjakan**; harga masuk lewat input manual (K1).

- `0139`: nilai enum `app.pocket` `aset` dan `app.entry_kind` `valuation` (file sendiri, pola `0129`/`0133`).
- `0140` (§6, §8, §11): tabel `app.asset_details` (satu baris per dompet aset: `account_id` PK, `space_id`, `space_kind`, `asset_kind` text + CHECK `emas`/`properti`/`kendaraan`/`reksa_dana`/`deposito`/`saham`/`lainnya` (K4, tidak bisa diubah), `note` 1..200; FK komposit ke dompet ruang yang sama; CHECK `asset_details_saham_personal`: saham hanya Pribadi, K2). Aset = dompet ber-pocket `aset` di ledger (K3): isi/tarik = transfer (`x_transfer`), nilai awal = `opening_balance`, perubahan nilai = entri `valuation` satu line `main` (kelas laporan **`x_valuasi`**, bagian "Tidak termasuk"); tanpa nilai tersimpan, nilai aset = saldo buku dompet. Penjaga: `private.tg_asset_guard` (INVOKER; dompet harus pocket `aset`, saham hanya Pribadi, jenis tetap, tagihan tidak boleh menunjuk dompet aset); `private.tg_asset_ledger` (constraint trigger DEFERRABLE, DEFINER; entri hidup di dompet aset hanya `transfer`/`space_transfer`/`opening_balance`/`adjustment`/`valuation`, dan **saldo dompet aset tidak pernah negatif di semua jalur**, terlepas dari `p_allow_negative`; `private.assert_balance` melempar `asset_negative` langsung); `private.assert_entry_shape` + cabang `valuation`; `app.report_class` + `x_valuasi`; **DQ19**. Pemasukan, pengeluaran, talangan, tagihan, utang, patungan, dan WA bawaan tidak bisa memakai dompet aset (penjaga ledger lapisan kedua; API sudah menyaring pocket).
- `0141` (§9): `api.create_account` diganti (drop + create, `p_asset_kind` di akhir dengan default NULL: pocket `aset` wajib jenis K4, lainnya wajib NULL; `saham` hanya Pribadi dan tanpa saldo awal; `wallet_type` dompet aset selalu `cash`); `api.revalue_asset(p_client_id, p_account_id, p_value, p_on)` (idempoten; menerima **nilai sekarang** 0..10^13, DB menghitung selisih sesudah dompet dikunci; selisih 0 = tidak menulis; satu entri `valuation`; hanya dompet aset aktif non-saham; `p_on` tidak sebelum `opened_on` dan tidak sebelum entri hidup terakhir dompet = `DK422 before_latest_entry`, hasil review independen P1); `api.asset_overview(ruang)` (INVOKER STABLE: jenis, saldo buku, valuasi terakhir); `api.reconcile_balance` menolak pocket aset (`asset_account_invalid`: Cocokkan saldo diganti Perbarui nilai).
- `0142` (§6, §8): `app.stock_holdings` (dompet saham × kode, `ticker` `^[A-Z]{4}$`); `app.stock_trades` (`side` `buy`/`sell`/`opening`, `shares` lembar bigint, `price` 1..10^9, `fee`, `tax`, `cost_removed` wajib untuk jual, `seq` identity untuk urutan, `voided_at`; hak UPDATE `dompetku_api` hanya kolom batal); kolom `app.entries.stock_trade_id` (pola `debt_id`, indeks unik `(stock_trade_id, kind)`); **view `app.stock_positions`** (`shares`, `cost_total`, `avg_cost` = floor, `realized`); `private.stock_cost_removed` (floor(biaya · lembar jual / lembar dipegang), jual habis = seluruh sisa biaya; satu sumber untuk jual dan pratinjau); **`app.stock_prices` per ruang** (bukan global: tabel global membocorkan kode saham Pribadi pasangan; `source` `manual`/`provider`, `status` `ok`/`held`); **`private.price_verdict`** (validator di SQL, satu sumber untuk manual dan penyedia: `invalid` bila `close` NULL/<= 0/> 10^9, `held` bila lonjakan > 35% terhadap harga `ok` terakhir (35% tepat = `ok`), harga pertama tanpa pembanding = `ok`, `held` tidak pernah menjadi pembanding). **Penutupan jalur generik:** `private.tg_stock_guard` (DEFINER) menolak baris entri yang menyentuh dompet saham dan perubahan entri bertautan trade di luar transaksi fungsi trade (baris `pg_current_xact_id()` di `private.stock_ctx`, hanya `dompetku_api`): transfer, antar ruang, pindah ruang, ubah/batal/pulihkan/purge generik ke atau dari dompet saham = `DK422 stock_account_trade_only`. **Modal trading (K7):** `app.trading_capital` tidak menghitung transfer antara dompet trading dan dompet saham; `api.trading_overview` diganti (drop + create, + `stock_cost`; `shortfall` total = max(0, Σ sisa modal − Σ saldo trading − Σ biaya perolehan saham), per dompet tidak berubah). **DQ18**; **DQ15** mengecualikan transfer trading ↔ saham.
- `0143` (§9, §10): tulis (DEFINER, idempoten `client_id`): `api.buy_stock` (transfer sumber → dompet saham sebesar lembar · harga + biaya; biaya masuk harga pokok, K6), `api.sell_stock` (dua entri satu transaksi: `valuation` hasil − `cost_removed` di dompet saham bila ≠ 0, lalu transfer hasil = lembar · harga − biaya − pajak ke tujuan; jual > lembar = `insufficient_shares`), `api.open_stock_holding` (saham berjalan: `opening_balance` + trade `opening`, tanpa efek kas), `api.void_stock_trade`/`api.restore_stock_trade` (hanya trade hidup **terakhir** per holding menurut `seq`, selain itu `trade_not_latest`; pulihkan jual menuntut `cost_removed` sama dengan rumus pada posisi sekarang; pulihkan <= 90 hari), `api.set_stock_price` (harga manual per ruang Pribadi; lonjakan > 35% = `price_spike_unconfirmed` kecuali `p_confirm_spike`). Baca: `api.preview_sell` (DEFINER STABLE tanpa tulis, rumus sama dengan jual; DEFINER karena web tanpa USAGE skema `private`), `api.stock_overview` (posisi, harga `ok` terakhir + tanggal, `stale` > 3 hari bursa di luar `app.holidays`, `held_pending`, nilai pasar, belum/sudah terealisasi), `api.asset_overview` diganti (+ `market_value`, `missing_price_count`), `app.stock_last_close` (satu sumber harga `ok` terakhir, `ROWS 1`). Job (EXECUTE hanya `dompetku_worker`): `jobs.price_targets()` (kode unik saja, tanpa ruang/lembar/pemegang) dan `jobs.price_ingest(p_on, p_rows)` (validasi ulang di SQL, maks 100 elemen, kode ganda ditolak semua kemunculannya, menulis per ruang pemegang lewat `price_verdict`, tidak menimpa harga manual tanggal itu, hanya mengembalikan jumlah `ok`/`held`/`rejected`/`skipped`). `api.archive_account`: dompet saham berlembar > 0 = `account_has_holdings`. `jobs.purge_voided` (K11): trade batal > 90 hari ikut lintasan entri dan baris harga `held` > 90 hari dihapus. Jalur generik (`void_entry`, `restore_entry`, `update_entry`, `move_entry_to_space`, `purge_entry`) diganti utuh dengan cek `stock_trade_id` **sebelum** mengunci entri (hasil review 0143: tanpa itu `void_entry` paralel `void_stock_trade` bisa deadlock). Urutan kunci fungsi trade: dompet (`lock_accounts`, dompet saham selalu ikut) → baris trade → entri.
- `0144` (§8, §10): **`app.net_worth_at(ruang, tanggal)`** (INVOKER STABLE `ROWS 1`; satu-satunya hitungan kekayaan bersih): `kas` (operasional + tabungan + trading) + `aset` (saldo buku dompet aset non-saham) + `saham_pasar` (per kode Σ lembar dari trade hidup <= tanggal × harga `ok` terakhir <= tanggal; tanpa harga = biaya perolehan; dibatasi 10^13 per kode) + `piutang` − `utang` (sisa per tanggal dari utang hidup, Pribadi) = `total`; `saham_tanpa_harga`, `price_as_of` (tanggal harga tertua yang dipakai). Tidak ikut: Kas Kantor, dompet sistem patungan, saldo buku dompet saham (diganti nilai pasar), talangan menunggu reimburse. `api.net_worth` diganti (drop + create; kolom komponen + `month_ago_total`/`month_ago_on` = snapshot terbaru di [hari ini − 33, hari ini − 30]; kolom lama tidak dipakai web). **`app.net_worth_snapshots`** (PK ruang × tanggal; ditulis hanya `jobs.net_worth_snapshot()`), **`app.nw_dirty`** (satu baris per ruang: tanggal kotor tertua; tanpa hak web/api/worker) diisi `private.tg_nw_dirty` (DEFINER; AFTER INSERT/UPDATE di `app.entries`, `app.stock_prices`, `app.debts`, hanya untuk tanggal < `app.today()`). `jobs.net_worth_snapshot()` (00:10 WIB, H−1): per ruang menghitung ulang dari tanggal kotor (atau dari hari sesudah snapshot terakhir bila malam terlewat) sampai H−1, paling jauh 400 hari, upsert idempoten, menghapus tanda hanya bila `xmin`-nya masih yang dibaca. Backfill sekali: `nw_dirty` diisi tanggal entri/utang hidup tertua. **DQ08** (warn): snapshot H−1 berbeda dari `net_worth_at` dihitung ulang, kecuali ruang yang masih bertanda kotor <= H−1.
- `0145` (§8): `api.export_entries` diganti utuh (kolom hasil sama): kolom Catatan memuat trade saham (`Beli BBCA 200 lembar @ 9.150`, `Jual ...`, `Untung/Rugi jual ...` pada kaki valuasi, `... (sudah dimiliki)`) dan `Perubahan nilai` untuk aset non-saham; jumlah baris, urutan, Σ per kelas tetap (Σ CSV = Laporan, I6); kolom Jenis tetap kunci mesin (`valuation`, `transfer`, `opening_balance`).
- `private.dq_run` kini **19 baris cek** (DQ01, DQ03, DQ04, DQ04b, DQ05, DQ06, DQ07, DQ08 sampai DQ19). DQ19 (error): dompet aset negatif; entri hidup di dompet aset berjenis lain dari yang diizinkan (termasuk kaki antar ruang ke dompet patungan); tagihan menunjuk dompet aset; dompet aset tanpa rincian atau rincian di dompet bukan aset/ruang lain/saham di Bersama. DQ18 (error): saldo buku dompet saham = Σ biaya perolehan posisi terbuka; lembar dan biaya per kode tidak negatif (0 lembar = biaya 0); tiap trade punya tepat entri yang diharapkan (beli/jual = satu transfer, jual dengan untung/rugi ≠ 0 = + satu valuasi, saham berjalan = satu `opening_balance`) dengan status batal sama; entri hidup di dompet saham wajib tertaut trade dompet itu. DQ03 mengenal `valuation`. DQ15 dan DQ18 menjaga paritas K7.
- **Job (worker):** `net_worth_snapshot` `10 0 * * *` WIB (sesudah `materialize_bills` 00:05, sebelum `dq_reconcile` 01:00; `kind: 'count'`); `price_refresh` `30 16,19 * * 1-5` WIB (`kind: 'price'`; `price_targets` → `PriceSource` → `price_ingest` per 100 kode; dilewati bila hari ini Sabtu/Minggu atau di `app.holidays`, bila run hari itu sudah menulis harga (jadi 19:30 hanya ulangan), dan sebelum 16:15 WIB (`before_close`, supaya run terlewat atau pemicu manual pagi hari tidak menyimpan harga berjalan sebagai penutupan); **tanpa `PRICE_PROVIDER` di `worker.env` job dilewati tanpa `job_runs` dan tanpa ping**: fitur tidak menyala sendiri); galat penyedia = run `fail` dengan kode singkat `provider_timeout`/`provider_network`/`provider_http_4xx`/`provider_http_5xx`/`provider_too_large`/`provider_shape`/`provider_partial` (run parsial: sebagian kode tanpa jawaban atau ditolak, run tidak dihitung selesai sehingga 19:30 mengulang; tanpa URL, kunci, isi respons); pembungkus `httpJson` (`apps/worker/src/price-source.ts`: origin `https:` tetap per adapter, `redirect: 'error'`, timeout 10 s, badan maks 256 KiB, Zod, maks 100 kode per permintaan); `PriceSource` antarmuka + `StubPriceSource` untuk tes, daftar `PROVIDERS` masih kosong (Task 8). Suite worker tidak pernah memanggil jaringan: `fetch` global menolak semua host selain loopback (`test-setup.ts`). `purge_voided` (mingguan) diperluas. Egress worker: `worker_egress` memakai subnet dipatok `172.16.29.0/24`; `firewall.sh` rantai `DOMPETKU-WORKER-EGRESS` men-DROP koneksi baru ke IMDS, RFC1918, CGNAT, link-local, dan `INPUT` dari subnet itu; internet TCP 443 tetap (Healthchecks, penyedia). Langkah VM: `docs/ops/runbook-s7-worker.md` "Pasang S14".
- **Kode galat baru** (dipetakan di `apps/web/src/server/ledger/errors.ts`; pesan dan detail tanpa nominal, kode saham, harga, dan nama): `DK400` `asset_kind_invalid`, `ticker_invalid`, `price_invalid`; `DK422` `asset_account_invalid`, `asset_negative`, `asset_immutable`, `stock_account_trade_only`, `insufficient_shares`, `trade_not_latest`, `price_spike_unconfirmed`, `account_has_holdings`, `before_latest_entry` (`pocket_personal_only`, `before_opening`, `account_archived` dipakai ulang); `DK404` `holding_not_found`, `trade_not_found`. Tanpa event audit baru.
- **Keputusan (K1 sampai K14, rincian di plan dan `docs/m0a-keputusan.md`):** K1 harga **manual** = jalur utama; adapter otomatis = Yahoo Finance tidak resmi, best-effort, HTTP langsung dari worker Node (bukan pustaka `yfinance`), di balik `PriceSource`, validator, dan jalur manual; keputusan agen **[konfirmasi pemilik]**, belum ditulis dan host belum teruji (Task 8). K2 aset non-saham di Pribadi dan Bersama (semua anggota Bersama menulis), saham hanya Pribadi. K3 aset = dompet ledger + `valuation`. K4 jenis aset tetap. K5 kekayaan bersih = kas + aset + saham (nilai pasar) + piutang − utang (angka hero Dompet berubah bagi yang punya utang/piutang). K6 lembar (UI memasukkan lot = 100 lembar, atau lembar), biaya beli masuk harga pokok, biaya/pajak jual mengurangi hasil dan **bukan pengeluaran (I6)**, biaya rata-rata floor. K7 transfer trading ↔ saham internal; `Kurang` total memasukkan biaya perolehan saham. K8 validator `close` bulat 1..10^9, lonjakan > 35% = `held` (nilai terakhir tetap, label `Harga perlu dicek`), `usang` > 3 hari bursa (label UI `Harga lama`). K9 `price_refresh` 16:30 + ulangan 19:30. K10 snapshot 00:10 WIB. K11 retensi: harga dan snapshot selamanya, `held` 90 hari, trade batal dipurge 90 hari, arsip dompet saham butuh 0 lembar. K12 UI di tab Dompet, tanpa kartu Beranda dan tanpa halaman Kekayaan. K13 definisi bagian aset T11 (inferensi agen, **[konfirmasi pemilik]**; T11 dan S5 tetap `belum` di registry). K14 di luar lingkup: dividen, aksi korporasi, saham luar negeri/multi-mata-uang, harga otomatis reksa dana/emas, tujuan pada aset, grafik, "total keluarga".
- **Selisih jam snapshot:** spec §5.5 menulis `net_worth_snapshot` 23:55 WIB; spec §9.1 (mengalahkan §1–8), TRD §3.8, dan IPD S14 menulis **00:10 WIB untuk H−1 + hari kotor**. S14 memakai 00:10: entri 23:55–23:59 dan entri susulan (tanggal lampau) tidak hilang dari snapshot hari itu, karena job menghitung ulang H−1 sesudah hari berganti dan memperbaiki hari yang ditandai kotor oleh trigger. Akibat: snapshot hari H baru ada sesudah 00:10 hari H+1; `30 hari lalu` di hero memakai snapshot terbaru di [hari ini − 33, hari ini − 30].
- **Satu sumber kelas laporan (BSD §13 #9):** `app.report_class` kini memberi 16 nilai kelas (menambah `x_valuasi`; sebelumnya 15 sesudah S12). Tes #9 di `07_ledger_uang` memeriksa 89 kombinasi enum yang lolos cek bentuk (+18 kombinasi aset di S14) dan tepat 15 kelas berbeda (pocket `patungan` dikeluarkan dari himpunan tes itu, jadi `x_patungan` tidak terhitung di sana); semua kombinasi enum tetap dijaga `00_katalog` #9.
- **I6 terjaga:** `valuation`, beli/jual saham, biaya/pajak, dan harga tidak mengubah Σ pemasukan/pengeluaran, Laporan, anggaran, laju belanja, Kontribusi, "aman dipakai" (hanya operasional), tujuan (hanya `tabungan`), maupun Ekspor; kelas `x_valuasi` hanya muncul di "Tidak termasuk". Yang bergerak hanya kekayaan bersih.
- **Keterbatasan yang diterima** (ruling agen **[konfirmasi pemilik]**; rincian di `docs/m0a-keputusan.md` dan `docs/superpowers/handoff/s14.md`): (1) setoran/tarik aset bertanggal mundur lewat transfer hanya dijaga pada saldo sekarang, jadi saldo historis aset bisa sesaat negatif dan `net_worth_at` memakainya apa adanya (valuasi mundur ditolak; sejak 0158 diberi peringatan DQ21, bukan ditolak); (2) biaya transfer keluar dari dompet aset (kaki `fee`) tetap `expense_fee`; (3) `adjustment` di dompet aset diizinkan DQ19 dan ikut saldo berjalan DQ21 (0158); rollback 0140 lokal meninggalkan dompet aset tanpa rincian (DQ19 = 1, hanya lokal/CI); (4) **`Kurang` total K7 bisa tertutupi oleh saham berjalan atau saham dari dompet non-trading, dan bisa muncul palsu bila saham dijual ke dompet non-trading tanpa `Tarik modal`** (rumus K7 yang disetujui dipertahankan, opsi (b); opsi (a) = dompet saham ikut kolam trading menunggu keputusan pemilik); (5) `cost_removed` tidak dibatasi 10^13 per holding (tidak realistis, galat CHECK ditangkap API); (6) _diperbaiki 2026-12-21 (PR #76)_: run `price_refresh` parsial kini `failed` `provider_partial` dan 19:30 mengulang; (7) _diperbaiki 0158_: kaki valuasi jual disaring di SQL sebelum batas 100 baris Sampah; (8) setoran Pribadi ke aset Bersama (`space_transfer`) ikut Kontribusi S8 (`x_setoran_anggota`), seperti tujuan Bersama; (9) dompet aset hanya dikeluarkan dari daftar `@nama` WA (`apps/web/src/server/wa/handle.ts`); (10) loader (`read.ts`) mengenal trade untuk Transaksi, riwayat dompet, dan Sampah; label riwayat dompet trading `Beli {kode} · {n} lembar`.
- Web: `server/ledger/{kekayaan,aset,saham}.ts` (loader + tulis, Zod, bigint sebagai string; angka dari SQL, TS tidak menjumlah, mengurangi, membagi, atau membulatkan uang selain pratinjau satu perkalian di sheet Beli yang berlabel perkiraan) dengan `_actions/{aset,saham}.ts` (`requireDataUser()`, `withLedger`, `clientId` stabil per sheet); hero `Kekayaan bersih` memakai angka server (hitungan di `account-list-view.tsx` dihapus untuk mode nyata; prototipe tetap dari data demo); kelompok `Aset` di daftar Dompet, sheet `Tambah aset`, Detail aset (`Perbarui nilai`, riwayat `Perubahan nilai`), Detail dompet saham (daftar saham, sheet `Beli saham`, `Jual saham` dengan pratinjau `api.preview_sell`, `Isi harga` dengan konfirmasi lonjakan, `Saham yang sudah dimiliki`, dialog batal transaksi terakhir), kartu Modal trading memuat Saham (biaya beli) dan keterangan `Kurang` total, Transaksi/Laporan/Ekspor/Sampah mengenal `valuation` dan trade; salinan tanpa "Net worth"/"Portfolio", untung/rugi dengan tanda dan kata (bukan warna saja). Dompet saham keluar dari sheet Transfer (ruling Task 1).
- Tes: pgTAP 3336 (45 berkas; `37_aset` 106, `38_aset_api` 109, `39_saham` 89, `40_saham_api` 137, `41_harga` 82, `42_kekayaan` 103, `43_ekspor_saham` 11; `99_konkurensi`: dua `revalue_asset` paralel, transfer keluar paralel valuasi turun, jual paralel melebihi lembar, batal paralel beli baru, beli paralel dari sumber sama, `archive_account` paralel `buy_stock`, jalur generik tanpa deadlock); `test:int` 385; worker unit 63 + int 16 (`net_worth_snapshot`, `price_refresh` dengan `StubPriceSource`, DQ08/18/19 lewat `dq_reconcile`); e2e `e2e:ledger` `zz-aset.spec` dan `zz-saham.spec` (awalan `zz-` supaya sisa data Pribadi tidak mengganggu spec lain), `e2e:bersama` `zz-aset.spec`; `REGISTRY.md`: B16, I6, B23, B24 aktif atau diperluas, DQ08/DQ18/DQ19 di T18, **T11 dan S5 tetap `belum` sampai K13 dijawab pemilik** (`MAX_MILESTONE` tetap 3).

**Catatan S15 (2026-11-23, PR #40 + branch `feat/s15-trip-ui`):** trip (pengelompokan pengeluaran perjalanan per ruang, Pribadi dan Bersama) dan verifikasi tagihan rutin lanjutan (tanggal 31, batas hari WIB, idempotensi). Migrasi `0146`–`0148`, expand-only (tabel, kolom nullable, dan fungsi baru; fungsi entri diganti dengan parameter opsional `p_trip_id uuid default null` di akhir sehingga pemanggil lama tetap jalan; down hanya lokal/CI, ditolak bila `app.settings env = 'prod'`). Plan: `docs/superpowers/plans/2026-11-22-dompetku-v2-s15-trip.md`; desain & Delivery Gate: `docs/design/s15-bingkai.md`, `docs/design/s15-critique.md`; serah-terima: `docs/superpowers/handoff/s15.md`; keputusan agen: `docs/m0a-keputusan.md`.

- `0146_trip_tabel.sql` (§6, §9, §11): tabel `app.trips` (`id`, `space_id`, `space_kind`, `name` 1..60 sesudah trim, `starts_on`/`ends_on` wajib 2000-01-01..2100-12-31, `ends_on >= starts_on`, rentang ≤ 366 hari, `budget_amount` opsional 1..10^13, `archived_at`, `created_by`/`updated_by` `on delete restrict`; indeks unik parsial `trips_name_unique` pada `(space_id, lower(btrim(name))) where archived_at is null`; trigger `private.tg_trip_guard` INVOKER mengunci `space_id`/`space_kind` → `DK422 trip_immutable`; RLS ENABLE + FORCE, tulis hanya `dompetku_api` tanpa DELETE). Kolom nullable `app.entries.trip_id` dengan FK komposit `(space_id, trip_id)` ke `app.trips`, CHECK `entries_trip_check` (hanya `expense` biasa non-talangan), indeks non-parsial. `private.assert_entry_shape` menolak entri bertrip yang bukan `expense` biasa, talangan, atau dompet utama Kantor. **DQ20** (error) ditambah ke `private.dq_run` (kini 20 baris cek: DQ01..DQ20).
- `0147_trip_api.sql` (§8, §9): fungsi tulis DEFINER `api.create_trip` (idempoten `client_id`, batas 200 trip per ruang diserialkan advisory lock → `DK422 trip_limit`), `api.update_trip` (ganti-penuh, trip terarsip = `DK422 trip_archived`), `api.archive_trip`, `api.restore_trip` (idempoten alami); nama aktif bentrok = `23505` `trips_name_unique` dipetakan web ke `name_taken`. Baca INVOKER STABLE: `api.list_trips(ruang)` (maks 200, aktif urut mulai turun lalu arsip), `api.trip_overview(trip)` (`ROWS 1`, `phase` dari `app.today()` WIB, `elapsed_days`, `per_day = floor(spent / elapsed_days)`, `budget_left`, `pct`), `api.trip_breakdown(trip, dim)` (`category`|`day`|`member`), `api.trip_candidates(trip, limit)` (pengeluaran layak tanpa trip dalam rentang; trip terarsip = 0 baris). Total trip membaca `app.report_lines` (`report_class = 'expense'`) dengan `r.entry_id = any(array(...))` agar kualifikasi turun ke view `security_barrier`.
- `0148_trip_entri.sql` (§8, §9, §10): `create_entry`, `update_entry`, `create_split` menambah `p_trip_id uuid default null` di akhir (urutan kunci trip `FOR SHARE` → entri → dompet, bebas deadlock dengan `archive_trip`/`update_trip`); `update_entry` ganti-penuh (jangan rollback image web ke pra-S15 sesudah ada trip); `create_split` menandai `expense_entry_id` Bersama dan terkunci `split_locked` sesudahnya (K6). `api.set_entries_trip(client, trip, entri[])` menandai/melepas 1..100 entri atomik (pra-cek di luar dan di dalam kunci entri; hanya baris yang berubah naik versi + `write_history`; hasil `{changed}`). `api.export_entries` menambah kolom `trip` di akhir (11 kolom, Σ per kelas = Laporan, K11). `api.shared_activity` menyaring baris riwayat `update` yang hanya mengubah `trip_id` (K16). `move_entry_to_space` tetap membuat entri tujuan tanpa `trip_id` (K15).
- **Penyimpangan S-47 dan aturan produk (K1–K16):** keanggotaan = **tag eksplisit** `entries.trip_id` (K2 **[konfirmasi pemilik]**, tanpa `trip_exclusions`; rentang tanggal hanya untuk saran Catat K9, kartu `Masukkan`, dan hitungan hari); hanya pengeluaran biasa non-Kantor non-talangan (K4 **[konfirmasi pemilik]**); I6 terjaga penuh (Laporan, anggaran bulanan, "aman dipakai", kekayaan bersih, Kontribusi tidak berubah).
- **Tagihan lanjutan (Task 5):** `47_tagihan_lanjutan.sql` menguji tanggal 31 (31 Jan, 28/29 Feb, 31 Mar, 30 Apr), batas hari WIB, idempotensi job/bayar, dan isolasi tanpa perubahan kode produksi; Z4, Z5, B14 aktif di `REGISTRY.md` (T14/T15 tetap `belum` sampai S16 dan konfirmasi K12).
- **Web:** `server/ledger/trip.ts` + `_actions/trip.ts` (`requireDataUser()`, `withLedger`, `assertInSpace`, Zod, nol aritmetika uang di TS); `activeTripChoicesTx` di `read.ts` (semua trip aktif ruang untuk sheet Ubah); UI Server Component + pulau malas di `/[ruang]/trip` dan `/[ruang]/trip/[id]`, Menu → `Trip` (prototipe tetap `Segera` dan rute 404), pemilih Trip di Catat/Ubah (saran K9 + lazy `Pilih trip` + auto-detach Kantor di Ubah), baris tautan `Trip` di Detail transaksi, catatan `Trip tidak ikut` di `MoveSheet`, kolom `Trip` di CSV (`csv.ts`). Budget JS nyata `/pribadi/trip` 148,3 kB, `/pribadi/trip/[id]` 148,7 kB, Beranda 157,4 kB, Transaksi 157,4 kB, Detail transaksi 153,4 kB (batas 162 kB).
- **Tes:** pgTAP 3817 (49 berkas; `44_trip` 86, `45_trip_api` 150, `46_trip_tulis` 140, `47_tagihan_lanjutan` 31, `99_konkurensi` 230); unit web 3564 (173 berkas); `test:int` web 411 (`trip.int`); e2e `e2e-ledger/zz-trip.spec` (5) + `e2e-bersama/zz-trip.spec` (4, `@B25`) + prototipe `budget.spec` (9/9); `REGISTRY.md`: Z4, Z5, B14, B25 aktif, I6 diperluas.

**Catatan S16 (2026-11-24, branch `feat/s16-kalender-langganan-pdf`):** kalender arus kas, deteksi langganan, dan ekspor PDF (menutup M5: T14, T15, K9, B13). Migrasi `0149_kalender_langganan_pdf.sql`, expand-only (`down` ditolak saat `app.settings env = 'prod'`). Plan: `docs/superpowers/plans/2026-11-24-dompetku-v2-s16-kalender-langganan-pdf.md`; desain & Delivery Gate: `docs/design/s16-bingkai.md`, `docs/design/s16-critique.md`; serah-terima: `docs/superpowers/handoff/s16.md`; keputusan agen: `docs/m0a-keputusan.md`.

- `0149_kalender_langganan_pdf.sql` (§8, §15 butir 7): `app.subscription_key(text)` (normalisasi huruf kecil + spasi tunggal), tabel `app.subscription_dismissals (space_id, desc_key, amount)` (RLS ENABLE+FORCE, tulis hanya `dompetku_api` tanpa UPDATE/DELETE), fungsi baca INVOKER STABLE `api.cashflow_calendar(ruang, hari = 30, hari_ini = null)` (`p_days` 1..90, saldo operasional dompet aktif dikurangi tagihan terbuka + proyeksi tagihan aktif yang belum dimaterialisasi dengan clamp akhir bulan + rincian `bills jsonb`; lewat jatuh tempo dihitung hari ini) dan `api.detect_subscriptions(ruang, hari_ini = null)` (pengeluaran biasa 180 hari, >= 3 bulan berbeda, nominal sama, terakhir <= 45 hari, menyaring tagihan aktif/abaikan/kategori+dompet arsip, maks 20), fungsi tulis DEFINER idempoten `api.dismiss_subscription(ruang, nama, nominal)` (pakai `app.now()`), serta perluasan `api.export_entries(..., p_via text default 'csv')` (`csv`|`pdf` untuk audit `export` meta `{count, via}`).
- **Web & PDF:** `server/ledger/pdf.ts` (penyusun PDF 1.4 murni TS tanpa pustaka eksternal, WinAnsi, escape `\`, `(`, `)`, kontrol/NBSP -> spasi, tanpa anotasi/JS/tautan/lampiran, K9), `exportLaporanPdf` di `ekspor.ts` + `GET /[ruang]/laporan/ekspor-pdf` (satu transaksi membaca Laporan + `export_entries(..., 'pdf')`, berbagi `exportLimiter` 10/jam/user, `no-store`, `nosniff`, `attachment`, prototipe `404`), `server/ledger/kalender.ts` (semua agregat di SQL bigint), `server/ledger/langganan.ts` + `_actions/langganan.ts`, halaman Server Component `/[ruang]/rencana/kalender` (30/60/90 hari, status `Kurang` ikon+teks, catatan jujur pemasukan belum diproyeksikan), kartu `Saran langganan` + `BillPrefill` di `Rencana > Tagihan`, tombol `Ekspor PDF` di Laporan. Budget JS nyata: Tagihan 150,9 kB, Kalender 148,9 kB, Laporan 151,6 kB (batas 162 kB).
- **Tes:** pgTAP 50 berkas (`48_kalender_langganan` 38 + `00_katalog` + `28_ekspor`); unit web + `test:int` (`s16.int`: paritas PDF = Laporan, B13, K9, kalender, langganan); e2e `e2e-ledger/zz-s16.spec` (4) + `e2e-bersama/zz-s16.spec` (2, `@B13`, `@K9`) + prototipe `budget.spec` (9/9); `REGISTRY.md`: T14, T15, K9 naik `aktif`, B13 diperluas.

**Catatan S17 (2026-11-24, branch `feat/s17-catat-teks-bebas-ai`):** Catat teks bebas hibrida (parser aturan + `LlmProvider` multi-penyedia **Google Gemini** dan **Anthropic Claude** dengan failover otomatis), kuota harian AI di DB, dan Eval Set >= 90% (M6). Migrasi `0150_ai_kuota.sql`, expand-only (`down` ditolak saat `app.settings env = 'prod'`). Plan: `docs/superpowers/plans/2026-11-24-dompetku-v2-s17-catat-teks-bebas-ai.md`; desain & Delivery Gate: `docs/design/s17-bingkai.md`, `docs/design/s17-critique.md`; serah-terima: `docs/superpowers/handoff/s17.md`; keputusan agen: `docs/m0a-keputusan.md`.

- `0150_ai_kuota.sql`: tabel `app.ai_usage (user_id, day, feature, used, updated_at)` dengan PK `(user_id, day, feature)`, FK `user_id` ke `auth."user" (id) on delete restrict` (berindeks di kolom depan PK), RLS ENABLE+FORCE (`own_read`/`own_write`), tanpa DELETE; fungsi baca INVOKER STABLE `api.ai_quota(p_feature default null)` (reset harian WIB lewat `app.today()`) dan fungsi tulis DEFINER atomik `api.consume_ai_quota(p_feature)` (`parse` = 15/hari, `analysis` = 5/hari per user, anti balapan paralel, mengembalikan `{allowed, feature, used, limit, remaining, day}`).
- **Web & AI:** `server/ai/{provider,gemini,claude,config,quota,rules,parse-entry}.ts` tanpa SDK eksternal (REST `fetch`, header `x-goog-api-key`/`x-api-key`, timeout 8 dtk, Zod ketat, failover primer → cadangan via `LLM_PROVIDER`/`LLM_FALLBACK_PROVIDER`). Aturan dulu (`rules.ts`, 0 kuota AI) → fallback LLM hanya saat perlu; bila kuota habis, parser aturan tetap berjalan. Privasi B13: prompt hanya membawa `today` WIB, nama dompet spendable aktif ruang ini, nama kategori aktif ruang ini, dan teks input maks 300 huruf (tanpa saldo/riwayat/kontak/ruang lain). Server Action `parseFreeTextAction` (`_actions/catat-ai.ts`) 100% baca-saja pada `app.entries` (tanpa auto-simpan); UI `Ketik cepat` hanya di `CatatSheet` mode nyata (prototipe tidak berubah, 0 byte cold-load JS tambahan).
- **Tes:** pgTAP 51 berkas (`49_ai_kuota` 18 + `00_katalog` 57); Eval Set `eval.test.ts` (60 kasus Bahasa Indonesia, target >= 90%); unit `provider.test.ts`, `parse-entry.test.ts`, `_actions/catat-ai.test.ts`, `catat-free-text.test.tsx`; `test:int` (`s17.int.test.ts`: anti auto-simpan, B13 kanari Pribadi, kuota 15/hari + fallback aturan, failover Gemini → Claude); e2e `e2e-ledger/zz-s17.spec` (2) + `e2e-bersama/zz-s17.spec` (1, `@B13`) + prototipe `budget.spec` (9/9); `REGISTRY.md`: `B13` diperluas mencakup prompt AI S17.

**Catatan S18 (2026-11-25, branch `feat/s18-analisis-pwa-struk`):** Foto struk terenkripsi AES-256-GCM tanpa OCR, Analisis AI agregat-only (`/[ruang]/analisis`, multi-penyedia Gemini & Claude + kuota `analysis` 5/hari WIB), dan PWA offline-baca dengan pembersihan cache wajib saat logout (menutup M6). Migrasi `0151_foto_struk.sql`, expand-only (`down` ditolak saat `app.settings env = 'prod'`). Plan: `docs/superpowers/plans/2026-11-24-dompetku-v2-s18-analisis-pwa-struk.md`; desain & Delivery Gate: `docs/design/s18-bingkai.md`, `docs/design/s18-critique.md`; serah-terima: `docs/superpowers/handoff/s18.md`; keputusan agen: `docs/m0a-keputusan.md`.

**Catatan S20 (2026-11-27, branch `ccr-17d33af8-tn8fd6`):** Periode tagihan: mingguan, tiap N minggu, bulanan, atau tiap N bulan (N = 1..12; 12 bulan = tahunan). Migrasi `0152_tagihan_periode.sql`, expand-only (`down` ditolak saat `app.settings env = 'prod'`; tagihan lama otomatis bulanan tiap 1 bulan). `app.bills.repeat_unit` (`week` | `month`) dan `repeat_every` (1..12); keduanya **tidak bisa diubah** sesudah dibuat (`api.update_bill` tidak menyentuhnya, seperti `starts_on`; ganti periode = arsipkan lalu buat baru). `app.bill_dues(unit, every, day, anchor, from, to)` = satu sumber tanggal jatuh tempo untuk materialisasi, aturan satu kewajiban (`private.bill_due_in_label` 8 argumen, trigger XOR, DQ13) dan proyeksi `api.cashflow_calendar`. Mingguan: `starts_on + k × 7N` hari, `day_of_month` diisi hari `starts_on` dan tidak dipakai; bulanan tiap N bulan: bulan `starts_on + k × N`, tanggal terpotong ke hari terakhir bulan. Materialisasi bulanan tetap satu kemunculan per bulan kalender (ubah tanggal tidak menggandakan); mingguan per tanggal. `api.create_bill` + `p_repeat_unit`/`p_repeat_every` (bawaan `month`/1; pemanggil lama 9 argumen tetap jalan; galat DK400 `invalid_argument` detail `repeat_unit`/`repeat_every`); `api.bill_list` + dua kolom di belakang. Fungsi lain (aman dipakai, anggaran, Laporan, Ekspor) membaca baris kemunculan dan tidak berubah. UI: pilihan `Ulangi` di sheet Tambah tagihan (tiap bulan, 2/3/6 bulan, tahun, minggu, 2/4 minggu), kolom tanggal hanya untuk bulanan, sheet Ubah menampilkan periode baca-saja, baris menyebut ritme bila bukan bawaan. Serah-terima: `docs/superpowers/handoff/s20.md`; keputusan agen: `docs/m0a-keputusan.md`.

- `0151_foto_struk.sql`: tabel `app.entry_attachments` (`id`, `space_id` restrict, `entry_id` cascade, `uploaded_by` restrict, `mime_type` JPEG/PNG/WebP, `byte_size` 1..2.097.152, `ciphertext`, `iv` 12 byte, `auth_tag` 16 byte, `key_version`, `created_at`), 3 indeks FK, RLS ENABLE+FORCE (`space_id = any(app.my_space_ids())`); fungsi baca INVOKER STABLE `api.list_entry_attachments` (metadata saja) & `api.get_entry_attachment`; fungsi tulis DEFINER `api.add_entry_attachment` (`FOR UPDATE` pada `app.entries`, maks 3 per entri hidup, tolak batal/pindah) & `api.delete_entry_attachment` (hapus permanen).
- **Web, AI, & PWA:** `server/ledger/struk-crypto.ts` (AES-256-GCM + AAD `dompetku:receipt:v1:<spaceId>:<entryId>:<attachmentId>`, validasi magic-byte JPEG/PNG/WebP tolak SVG/HTML/PDF, kunci 32-byte `RECEIPT_ENCRYPTION_KEY`) + `server/ledger/struk.ts` + Route Handlers `POST /[ruang]/transaksi/[id]/struk` & `GET|DELETE /[ruang]/transaksi/[id]/struk/[attachmentId]` (cek same-origin, batas 20/jam/user, `nosniff`, `private, no-store`, `inline; filename="struk.<ext>"`) + pulau malas `DetailStrukIsland` di Detail transaksi mode nyata. Analisis AI: `analyzeSpending` di `server/ai/{provider,gemini,claude}.ts`, `server/ai/analyze.ts` (agregat SQL saja, B13, kuota `analysis` 5/hari, failover Gemini ↔ Claude), Server Action baca-saja `runAnalysisAction`, halaman `/[ruang]/analisis`, dan tautan `Analisis AI` di `MenuSheet` mode nyata. PWA: `public/sw.js` (network-first `dompetku-pages-v1` untuk navigasi HTML ruang, tidak pernah cache `/api/*`, `*/struk*`, `*/ekspor*`, redirect, atau RSC; cache-first `dompetku-static-v1` aset statis; `CLEAR_USER_CACHES`), `PwaBridge` Server Component bernonce CSP (0 byte JS klien), dan `clearClientCaches()` pada tombol `Keluar` + `/masuk?status=keluar`.
- **Tes:** pgTAP 52 berkas (`50_foto_struk` 17 + `00_katalog` 57, total 3891 asersi); unit web (`struk-crypto.test.ts`, `struk/route.test.ts`, `analyze.test.ts`, `provider.test.ts`, `_actions/analisis.test.ts`, `analisis-client.test.tsx`, `pwa-cache.test.ts`, `menu-sheet.test.tsx`, `proxy.test.ts`); `test:int` (`s18.int.test.ts`, `detail.int.test.ts`, `pool.int.test.ts`); e2e `e2e-ledger/zz-s18.spec` (3) + `e2e-bersama/zz-s18.spec` (1, `@B13`) + prototipe `budget.spec` (9/9 <= 162 kB); `REGISTRY.md`: `B13` diperluas mencakup Analisis AI & foto struk S18.

**Catatan Profil (2026-12-27, branch `claude/profil-nama-panggilan`):** Pengguna mengganti nama panggilannya sendiri di halaman Profil (`/[ruang]/profil`, Menu > Profil, mode nyata saja). Migrasi `0165_profil_nama.sql`, expand-only (satu fungsi baru, tanpa kolom atau tabel; `down` ditolak saat `app.settings env = 'prod'`; image web sebelum PR ini tetap jalan). `api.update_profile_name(p_display_name text) returns jsonb` (`{display_name, initial}`), DEFINER, `search_path` kosong: pengguna dari `private.require_user()` dan tidak ada parameter user (tidak ada jalan mengubah nama pasangan); `btrim`, 1..40 karakter (per karakter Unicode, sama dengan CHECK `app.profiles`), tanpa karakter kontrol; salah = DK400 `invalid_argument` detail `display_name_empty` | `display_name_too_long` | `display_name_invalid`; baris profil tidak ada = DK404. `initial = upper(left(nama, 1))` (sama dengan `private.provision_user`, satu karakter, emoji dan aksara non-ASCII utuh) ditimpa dalam satu pernyataan dengan nama. `payday_day` dan kolom lain tidak disentuh, berbeda dari rancangan awal `api.update_profile` (§ Profil di atas, tidak pernah dibuat). Tanpa event audit baru. Pembaca nama (`app.space_roster`, sapaan Beranda `getDisplayName`, riwayat) membaca `app.profiles` langsung, jadi nama baru tampil di layar pasangan begitu halamannya dimuat ulang. Nama pengundang di email undangan kini nama panggilan profil (bukan `user.name` Better Auth yang tersimpan saat daftar). Warna Meong pindah dari Pengaturan ke Profil (tidak ada di dua tempat). Avatar aktivitas prototipe masih mewarnai huruf `F` (data demo Novanda/Farida); jalur nyata memakai `MemberAvatar` menurut peran, jadi tidak terpengaruh nama. Tes: pgTAP `62_profil_nama` (25) + `00_katalog`, `test:int` `profil-nama.int`, unit `features/profil`, `_real/profil`, e2e `zz-profil` (bersama). Serah-terima: `docs/superpowers/handoff/profil.md`; desain: `docs/design/profil-bingkai.md`.

**Catatan Foto Struk (2026-12-28, branch `claude/catat-foto-struk`):** Catat otomatis dari foto struk, hanya web, tanpa migrasi, env, atau langkah VM. `LlmProvider.readReceipt` (Gemini `inlineData`, Claude blok `image` base64, batas waktu 20 detik per penyedia), `server/ai/parse-receipt.ts` (`readReceiptImage`: magic bytes, kuota `parse` dipotong tepat sebelum penyedia dipanggil, ID kategori dicocokkan ulang, tanggal lewat pemeriksaan yang sama dengan Ketik cepat), Route Handler baca-saja `POST /[ruang]/baca-struk` (sesi penuh + anggota, same-origin, <= 2 MiB, `no-store`, gambar tidak disimpan), bagian foto `features/catat/catat-foto.tsx` dimuat malas. Hanya prompt: gambar, tanggal hari ini, nama kategori pengeluaran (B13; nama dompet sengaja tidak dikirim). Keputusan dan angka: `docs/m0a-keputusan.md`; screenshot `docs/design/foto-struk-screens/`.
