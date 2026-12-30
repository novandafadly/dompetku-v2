-- migrate:up
-- Smart Import CSV (Issue #136): jejak kelompok impor, pencegahan duplikat berkas lintas sesi,
-- idempotensi stabil (tahan klik ganda & permintaan bersamaan), transaksi atomik satu kelompok
-- lewat jalur ledger existing (api.create_entry / api.create_transfer), dan pembatalan massal
-- lewat api.void_entry dengan deteksi konflik bila transaksi hasil impor sudah diedit.
--
-- Privasi & keamanan:
-- - Tidak menyimpan berkas CSV mentah maupun teks mutasi mentah di tabel impor.
-- - Hanya sidik SHA-256 berkas (file_hash), metadata kelompok, dan tautan ke app.entries.
-- - RLS ENABLE + FORCE pada kedua tabel, tunduk isolasi ruang Pribadi/Bersama (app.my_space_ids).
-- - Maju-saja (expand-only). Satu-satunya fungsi lama yang diganti: private.purge_space_rows (versi 0168 +
--   hapus dua tabel impor).
--
-- Riwayat sebelum tanggal buka dompet ikut masuk: tanggal buka dompet mundur ke baris tertua dan saldo awal
-- dihitung mundur (di SQL, satu transaksi) supaya saldo sekarang tidak berubah. Kondisi sebelumnya dicatat
-- di baris kelompok sehingga pembatalan mengembalikan keduanya.

-- ===== 1. Tabel kelompok impor & item per baris =====

create table app.import_batches (
  id            uuid primary key default gen_random_uuid(),
  space_id      uuid not null references app.spaces (id) on delete restrict,
  account_id    uuid not null references app.accounts (id) on delete restrict,
  created_by    uuid not null references auth."user" (id) on delete restrict,
  client_id     uuid not null,
  file_hash     text not null check (file_hash ~ '^[0-9a-f]{64}$'),
  source_format text not null check (source_format in ('synthetic', 'sakuvo_export')),
  row_count     int not null check (row_count between 1 and 1000),
  total_debit   bigint not null default 0 check (total_debit >= 0),
  total_credit  bigint not null default 0 check (total_credit >= 0),
  status        text not null default 'committed' check (status in ('committed', 'voided')),
  created_at    timestamptz not null default now(),
  voided_at     timestamptz,
  voided_by     uuid references auth."user" (id) on delete restrict,
  -- Dompet dibuka lebih awal oleh impor ini (null = tanggal buka tidak berubah).
  opened_on_before      date,
  opening_entry_id      uuid references app.entries (id) on delete restrict,
  opening_before        bigint check (opening_before is null or opening_before >= 0),
  opening_after         bigint check (opening_after is null or opening_after >= 0),
  opened_on_after       date,
  opening_created       boolean not null default false,
  unique (space_id, client_id),
  check ((status = 'committed' and voided_at is null and voided_by is null)
      or (status = 'voided' and voided_at is not null and voided_by is not null))
);

-- Mencegah impor ganda berkas identik yang masih aktif pada ruang & dompet yang sama;
-- setelah batch dibatalkan ('voided'), berkas identik boleh diimpor ulang dengan konfirmasi eksplisit.
create unique index import_batches_active_file_idx
  on app.import_batches (space_id, account_id, file_hash)
  where status = 'committed';
create index import_batches_space_created_idx
  on app.import_batches (space_id, created_at desc, id desc);
create index import_batches_account_idx
  on app.import_batches (account_id);
create index import_batches_created_by_idx
  on app.import_batches (created_by);
create index import_batches_voided_by_idx
  on app.import_batches (voided_by);
create index import_batches_opening_entry_idx
  on app.import_batches (opening_entry_id);

create table app.import_batch_items (
  id            uuid primary key default gen_random_uuid(),
  batch_id      uuid not null references app.import_batches (id) on delete cascade,
  space_id      uuid not null references app.spaces (id) on delete restrict,
  row_number    int not null check (row_number >= 1),
  entry_id      uuid not null references app.entries (id) on delete restrict,
  entry_version int not null default 1 check (entry_version >= 1),
  kind          text not null check (kind in ('expense', 'income', 'transfer')),
  amount        bigint not null check (amount > 0),
  occurred_on   date not null,
  unique (batch_id, row_number),
  unique (space_id, entry_id)
);

create index import_batch_items_space_batch_idx
  on app.import_batch_items (space_id, batch_id);
create index import_batch_items_entry_idx
  on app.import_batch_items (entry_id);

-- ===== 2. RLS & Hak Tabel =====

alter table app.import_batches enable row level security;
alter table app.import_batches force row level security;
alter table app.import_batch_items enable row level security;
alter table app.import_batch_items force row level security;

create policy member_read on app.import_batches for select to dompetku_web, dompetku_auditor
  using (space_id = any (app.my_space_ids()));
create policy member_write on app.import_batches for all to dompetku_api
  using (space_id = any (app.my_space_ids()))
  with check (space_id = any (app.my_space_ids()));

create policy member_read on app.import_batch_items for select to dompetku_web, dompetku_auditor
  using (space_id = any (app.my_space_ids()));
create policy member_write on app.import_batch_items for all to dompetku_api
  using (space_id = any (app.my_space_ids()))
  with check (space_id = any (app.my_space_ids()));

revoke all on app.import_batches, app.import_batch_items from public;
grant select on app.import_batches, app.import_batch_items to dompetku_web, dompetku_auditor;
grant select, insert, update on app.import_batches to dompetku_api;
grant select, insert on app.import_batch_items to dompetku_api;

-- ===== 3. API Baca Kelompok Impor (INVOKER, tunduk RLS) =====

create function api.list_csv_imports(p_space_id uuid, p_limit int default 20)
returns table (
  batch_id       uuid,
  account_id     uuid,
  account_name   text,
  file_hash      text,
  source_format  text,
  row_count      int,
  total_debit    bigint,
  total_credit   bigint,
  status         text,
  created_at     timestamptz,
  voided_at      timestamptz,
  modified_count int
)
language plpgsql stable set search_path = '' as $$
declare
  v_lim int := greatest(1, least(coalesce(p_limit, 20), 100));
begin
  perform app.assert_member(p_space_id);
  return query
  select b.id, b.account_id, a.name, b.file_hash, b.source_format,
         b.row_count, b.total_debit, b.total_credit, b.status,
         b.created_at, b.voided_at,
         (select count(*)::int
            from app.import_batch_items i
            join app.entries e on e.id = i.entry_id and e.space_id = b.space_id
           where i.batch_id = b.id
             and (e.version <> i.entry_version or e.voided_at is not null)) as modified_count
    from app.import_batches b
    join app.accounts a on a.id = b.account_id and a.space_id = b.space_id
   where b.space_id = p_space_id
   order by b.created_at desc, b.id desc
   limit v_lim;
end $$;
revoke all on function api.list_csv_imports(uuid, int) from public;
grant execute on function api.list_csv_imports(uuid, int) to dompetku_web;

create function api.find_csv_import_by_hash(
  p_space_id   uuid,
  p_account_id uuid,
  p_file_hash  text
)
returns table (
  batch_id   uuid,
  status     text,
  row_count  int,
  created_at timestamptz,
  voided_at  timestamptz
)
language plpgsql stable set search_path = '' as $$
begin
  perform app.assert_member(p_space_id);
  if p_account_id is null or p_file_hash is null or p_file_hash !~ '^[0-9a-f]{64}$' then
    return;
  end if;
  return query
  select b.id, b.status, b.row_count, b.created_at, b.voided_at
    from app.import_batches b
   where b.space_id = p_space_id
     and b.account_id = p_account_id
     and b.file_hash = p_file_hash
   order by case when b.status = 'committed' then 0 else 1 end, b.created_at desc
   limit 1;
end $$;
revoke all on function api.find_csv_import_by_hash(uuid, uuid, text) from public;
grant execute on function api.find_csv_import_by_hash(uuid, uuid, text) to dompetku_web;

-- ===== 3b. Rencana impor: saldo awal mundur, sisi lawan sudah tercatat, saldo minus per baris =====
-- Satu fungsi dipakai pratinjau (baca-saja) dan penyimpanan, jadi angka yang dilihat pengguna sebelum
-- Simpan sama dengan yang dijalankan. DEFINER hanya agar bisa memanggil private.balance; tidak menulis.
create function api.csv_import_plan(p_space_id uuid, p_account_id uuid, p_items jsonb)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid       uuid := private.require_user();
  v_acc       app.accounts;
  v_len       int;
  v_balance   bigint;
  v_min       date;
  v_s_old     bigint := 0;
  v_open_id   uuid;
  v_open_amt  bigint;
  v_open_ver  int;
  v_after     bigint;
  v_status    text := 'unchanged';
  v_start     bigint;
  v_bad       int;
  v_low       record;
  v_unopened  record;
  v_collapsed jsonb;
begin
  perform app.assert_member(p_space_id);
  if p_items is null or pg_catalog.jsonb_typeof(p_items) <> 'array' then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'items';
  end if;
  v_len := pg_catalog.jsonb_array_length(p_items);
  if v_len < 1 or v_len > 1000 then
    raise exception using errcode = 'DK422', message = 'invalid_row_count';
  end if;

  select * into v_acc from app.accounts a
   where a.id = p_account_id and a.space_id = p_space_id and a.archived_at is null
     and a.pocket in ('operasional', 'tabungan', 'kantor');
  if not found then
    raise exception using errcode = 'DK404', message = 'not_found';
  end if;
  v_balance := private.balance(p_account_id);

  -- Tanggal di luar rentang buku besar: sebut barisnya, bukan galat umum saat Simpan.
  select min((x ->> 'row_number')::int) into v_bad
    from pg_catalog.jsonb_array_elements(p_items) x
   where (x ->> 'occurred_on')::date < date '2000-01-01' or (x ->> 'occurred_on')::date > app.today();

  -- Riwayat sebelum tanggal buka dompet: tanggal buka mundur ke baris tertua dan saldo awal dihitung
  -- mundur supaya saldo sekarang tidak berubah (selisih baris lama = Σ baris sebelum tanggal buka lama).
  select min((x ->> 'occurred_on')::date),
         coalesce(sum(case when (x ->> 'occurred_on')::date < v_acc.opened_on then
                case when x ->> 'kind' = 'income' or (x ->> 'kind' = 'transfer' and x ->> 'direction' = 'in')
                     then (x ->> 'amount')::bigint else -(x ->> 'amount')::bigint end
              else 0 end), 0)::bigint
    into v_min, v_s_old
    from pg_catalog.jsonb_array_elements(p_items) x;

  select e.id, l.amount, e.version into v_open_id, v_open_amt, v_open_ver
    from app.entries e
    join app.entry_lines l on l.entry_id = e.id and l.role = 'main'
   where e.space_id = p_space_id and e.kind = 'opening_balance' and e.voided_at is null
     and l.account_id = p_account_id
   limit 1;

  v_after := coalesce(v_open_amt, 0);
  if v_bad is null and v_min < v_acc.opened_on then
    v_after := coalesce(v_open_amt, 0) - v_s_old;
    v_status := case when v_after < 0 then 'negative' else 'adjust' end;
  end if;
  v_start := v_balance + (case when v_status = 'adjust' then v_after - coalesce(v_open_amt, 0) else 0 end);

  with items as (
    select (x ->> 'row_number')::int as rn, x ->> 'kind' as k, (x ->> 'amount')::bigint as amt,
           (x ->> 'occurred_on')::date as d,
           nullif(x ->> 'counter_account_id', '')::uuid as ca, x ->> 'direction' as dir
      from pg_catalog.jsonb_array_elements(p_items) x
  ), ord as (
    select i.*, row_number() over (
             order by i.d, case when i.k = 'income' then 0 when i.k = 'transfer' and i.dir = 'in' then 1 else 2 end,
                      i.rn) as seq
      from items i
  ), cand as (
    -- Sisi lawan transfer sudah tercatat di dompet lawan (pemasukan/pengeluaran biasa, ±1 hari):
    -- jangan buat kaki kedua, hanya sisi dompet ini yang dicatat.
    select o.rn, e.id as eid,
           row_number() over (partition by o.rn order by abs(e.occurred_on - o.d), e.id) as pr
      from ord o
      join app.entry_lines l on l.account_id = o.ca and l.role = 'main'
      join app.entries e on e.id = l.entry_id and e.space_id = p_space_id
     where o.k = 'transfer' and e.voided_at is null
       and e.kind = (case when o.dir = 'out' then 'income' else 'expense' end)::app.entry_kind
       and l.amount = (case when o.dir = 'out' then o.amt else -o.amt end)
       and e.occurred_on between o.d - 1 and o.d + 1
  ), pick as (
    select c.rn, c.eid, row_number() over (partition by c.eid order by c.rn) as pe from cand c where c.pr = 1
  ), eff as (
    select o.*, coalesce(p.pe = 1, false) as collapsed
      from ord o left join pick p on p.rn = o.rn
  )
  select coalesce(jsonb_agg(jsonb_build_object('row_number', e.rn, 'account_id', e.ca,
                    'account_name', a.name) order by e.rn) filter (where e.collapsed), '[]'::jsonb)
    into v_collapsed
    from eff e left join app.accounts a on a.id = e.ca and a.space_id = p_space_id;

  with items as (
    select (x ->> 'row_number')::int as rn, x ->> 'kind' as k, (x ->> 'amount')::bigint as amt,
           (x ->> 'occurred_on')::date as d,
           nullif(x ->> 'counter_account_id', '')::uuid as ca, x ->> 'direction' as dir
      from pg_catalog.jsonb_array_elements(p_items) x
  ), ord as (
    select i.*, row_number() over (
             order by i.d, case when i.k = 'income' then 0 when i.k = 'transfer' and i.dir = 'in' then 1 else 2 end,
                      i.rn) as seq
      from items i
  ), coll as (
    select (c ->> 'row_number')::int as rn from pg_catalog.jsonb_array_elements(v_collapsed) c
  ), eff as (
    select o.*, (o.rn in (select rn from coll)) as collapsed from ord o
  ), legs as (
    select e.seq, e.rn, e.d, p_account_id as acc,
           case when e.k = 'income' or (e.k = 'transfer' and e.dir = 'in') then e.amt else -e.amt end as delta
      from eff e
    union all
    select e.seq, e.rn, e.d, e.ca, case when e.dir = 'out' then e.amt else -e.amt end
      from eff e where e.k = 'transfer' and not e.collapsed
  ), bal as (
    select x.acc, case when x.acc = p_account_id then v_start else private.balance(x.acc) end as b
      from (select distinct l.acc from legs l) x
  ), run as (
    select l.*, b.b + sum(l.delta) over (partition by l.acc order by l.seq) as running
      from legs l join bal b on b.acc = l.acc
  )
  select r.rn, r.running, r.acc, r.d, a.name as acc_name into v_low
    from run r left join app.accounts a on a.id = r.acc
   where r.delta < 0 and r.running < 0
   order by r.seq limit 1;

  select e.rn, e.ca, a.opened_on, a.name as acc_name into v_unopened
    from (select (x ->> 'row_number')::int as rn, (x ->> 'occurred_on')::date as d, x ->> 'kind' as k,
                 nullif(x ->> 'counter_account_id', '')::uuid as ca
            from pg_catalog.jsonb_array_elements(p_items) x) e
    join app.accounts a on a.id = e.ca and a.space_id = p_space_id
   where e.k = 'transfer' and e.d < a.opened_on
     and e.rn not in (select (c ->> 'row_number')::int from pg_catalog.jsonb_array_elements(v_collapsed) c)
   order by e.rn limit 1;

  return jsonb_build_object(
    'current_balance', v_balance,
    'start_balance', v_start,
    'opened_on_before', v_acc.opened_on,
    'opened_on_after', case when v_status = 'adjust' then v_min else v_acc.opened_on end,
    'opening_before', coalesce(v_open_amt, 0),
    'opening_after', v_after,
    'opening_status', v_status,
    'opening_entry_id', v_open_id,
    'opening_entry_version', v_open_ver,
    'old_history_net', v_s_old,
    'bad_date_row', v_bad,
    'low', case when v_low.rn is null then null else jsonb_build_object(
             'row_number', v_low.rn, 'balance', v_low.running, 'account_id', v_low.acc,
             'account_name', v_low.acc_name, 'occurred_on', v_low.d) end,
    'counter_unopened', case when v_unopened.rn is null then null else jsonb_build_object(
             'row_number', v_unopened.rn, 'account_id', v_unopened.ca, 'account_name', v_unopened.acc_name,
             'opened_on', v_unopened.opened_on) end,
    'collapsed', v_collapsed
  );
end $$;
revoke all on function api.csv_import_plan(uuid, uuid, jsonb) from public;
grant execute on function api.csv_import_plan(uuid, uuid, jsonb) to dompetku_web;

-- ===== 4. API Tulis Atomik Kelompok Impor & Pembatalan (DEFINER milik dompetku_api) =====

create function api.commit_csv_import(
  p_client_id             uuid,
  p_space_id              uuid,
  p_account_id            uuid,
  p_file_hash             text,
  p_source_format         text,
  p_items                 jsonb,
  p_allow_reimport_voided boolean default false
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid        uuid := private.require_user();
  v_now        timestamptz := app.now();
  v_len        int;
  v_existing   app.import_batches;
  v_batch_id   uuid;
  v_item       record;
  v_item_cid   uuid;
  v_res        jsonb;
  v_entry_id   uuid;
  v_from_acc   uuid;
  v_to_acc     uuid;
  v_debit      bigint := 0;
  v_credit     bigint := 0;
  v_created    int := 0;
  v_out_items  jsonb := '[]'::jsonb;
  v_plan       jsonb;
  v_coll       int[];
  v_kind       text;
  v_acc        app.accounts;
  v_new_open   bigint;
  v_open_id    uuid;
  v_open_made  boolean := false;
  v_old_on     date;
  v_new_on     date;
begin
  perform private.require_read_committed();
  perform app.assert_member(p_space_id);

  if p_client_id is null then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'client_id';
  end if;
  if p_account_id is null then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'account_id';
  end if;
  if p_file_hash is null or p_file_hash !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'file_hash';
  end if;
  if p_source_format is null or p_source_format not in ('synthetic', 'sakuvo_export') then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'source_format';
  end if;
  if p_items is null or pg_catalog.jsonb_typeof(p_items) <> 'array' then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'items';
  end if;
  v_len := pg_catalog.jsonb_array_length(p_items);
  if v_len < 1 or v_len > 1000 then
    raise exception using errcode = 'DK422', message = 'invalid_row_count';
  end if;

  -- Kunci transaksi per (ruang, dompet) agar dua permintaan simpan bersamaan untuk berkas atau
  -- client_id yang sama terurut rapi dan tidak pernah menggandakan entri.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext(p_space_id::text),
    pg_catalog.hashtext(p_account_id::text)
  );

  -- 1. Idempotensi stabil: client_id yang sama mengembalikan hasil kelompok yang sudah tersimpan.
  select * into v_existing
    from app.import_batches b
   where b.space_id = p_space_id and b.client_id = p_client_id;
  if found then
    return jsonb_build_object(
      'batch_id', v_existing.id,
      'status', v_existing.status,
      'created_count', v_existing.row_count,
      'total_debit', v_existing.total_debit,
      'total_credit', v_existing.total_credit,
      'replayed', true
    );
  end if;

  -- 2. Validasi dompet tujuan: aktif, milik ruang ini, dan dompet kas (bukan aset/saham/trading/patungan).
  if not exists (
    select 1 from app.accounts a
     where a.id = p_account_id
       and a.space_id = p_space_id
       and a.archived_at is null
       and a.pocket in ('operasional', 'tabungan', 'kantor')
  ) then
    raise exception using errcode = 'DK404', message = 'not_found';
  end if;

  -- 3. Pencegahan duplikat berkas identik (Lapisan 1) & konfirmasi impor ulang sesudah batal.
  if exists (
    select 1 from app.import_batches b
     where b.space_id = p_space_id
       and b.account_id = p_account_id
       and b.file_hash = p_file_hash
       and b.status = 'committed'
  ) then
    raise exception using errcode = 'DK409', message = 'import_file_duplicate';
  end if;
  if not coalesce(p_allow_reimport_voided, false)
     and exists (
       select 1 from app.import_batches b
        where b.space_id = p_space_id
          and b.account_id = p_account_id
          and b.file_hash = p_file_hash
          and b.status = 'voided'
     ) then
    raise exception using errcode = 'DK409', message = 'import_previously_voided';
  end if;

  -- 4. Rencana: tolak sebelum menulis apa pun bila ada baris yang pasti gagal (pratinjau menyebut barisnya).
  v_plan := api.csv_import_plan(p_space_id, p_account_id, p_items);
  if pg_catalog.jsonb_typeof(v_plan -> 'bad_date_row') = 'number' then
    raise exception using errcode = 'DK422', message = 'import_date_invalid';
  end if;
  if v_plan ->> 'opening_status' = 'negative' then
    raise exception using errcode = 'DK422', message = 'import_opening_negative';
  end if;
  if pg_catalog.jsonb_typeof(v_plan -> 'counter_unopened') = 'object' then
    raise exception using errcode = 'DK422', message = 'import_counter_not_open';
  end if;
  if pg_catalog.jsonb_typeof(v_plan -> 'low') = 'object' then
    raise exception using errcode = 'DK422', message = 'import_balance_negative';
  end if;
  v_coll := array(select (c ->> 'row_number')::int
                    from pg_catalog.jsonb_array_elements(v_plan -> 'collapsed') c);

  -- 5. Riwayat sebelum tanggal buka: mundurkan tanggal buka dan hitung ulang saldo awal (saldo sekarang tetap).
  if v_plan ->> 'opening_status' = 'adjust' then
    set constraints all deferred;
    perform private.lock_accounts(array[p_account_id]);
    select * into v_acc from app.accounts a where a.id = p_account_id;
    v_old_on   := (v_plan ->> 'opened_on_before')::date;
    v_new_on   := (v_plan ->> 'opened_on_after')::date;
    v_new_open := (v_plan ->> 'opening_after')::bigint;
    v_open_id  := nullif(v_plan ->> 'opening_entry_id', '')::uuid;
    update app.accounts set opened_on = v_new_on, updated_at = v_now where id = p_account_id;
    if v_open_id is not null then
      if v_new_open > 0 then
        update app.entries
           set occurred_on = v_new_on, version = version + 1, updated_by = v_uid, updated_at = v_now
         where id = v_open_id;
        delete from app.entry_lines where entry_id = v_open_id;
        insert into app.entry_lines (entry_id, space_id, role, account_id, amount)
        values (v_open_id, p_space_id, 'main', p_account_id, v_new_open);
        perform private.write_history(v_open_id, 'update', v_uid);
      else
        update app.entries
           set voided_at = v_now, voided_by = v_uid, version = version + 1, updated_by = v_uid, updated_at = v_now
         where id = v_open_id;
        perform private.write_history(v_open_id, 'void', v_uid);
      end if;
    elsif v_new_open > 0 then
      insert into app.entries (space_id, space_kind, kind, occurred_on, created_by, updated_by)
      values (p_space_id, v_acc.space_kind, 'opening_balance', v_new_on, v_uid, v_uid)
      returning id into v_open_id;
      insert into app.entry_lines (entry_id, space_id, role, account_id, amount)
      values (v_open_id, p_space_id, 'main', p_account_id, v_new_open);
      perform private.write_history(v_open_id, 'create', v_uid);
      v_open_made := true;
    end if;
  end if;

  insert into app.import_batches
    (space_id, account_id, created_by, client_id, file_hash, source_format, row_count, status, created_at,
     opened_on_before, opening_entry_id, opening_before, opening_after, opened_on_after, opening_created)
  values
    (p_space_id, p_account_id, v_uid, p_client_id, p_file_hash, p_source_format, v_len, 'committed', v_now,
     case when v_plan ->> 'opening_status' = 'adjust' then v_old_on end,
     v_open_id,
     case when v_plan ->> 'opening_status' = 'adjust' then (v_plan ->> 'opening_before')::bigint end,
     case when v_plan ->> 'opening_status' = 'adjust' then v_new_open end,
     case when v_plan ->> 'opening_status' = 'adjust' then v_new_on end, v_open_made)
  returning id into v_batch_id;

  -- Proses pemasukan dulu pada tanggal yang sama agar saldo sementara tidak gagal oleh urutan baris CSV.
  for v_item in
    select (x ->> 'row_number')::int       as row_number,
           x ->> 'kind'                    as kind,
           (x ->> 'amount')::bigint        as amount,
           (x ->> 'occurred_on')::date     as occurred_on,
           nullif(x ->> 'category_id', '')::uuid        as category_id,
           nullif(x ->> 'counter_account_id', '')::uuid as counter_account_id,
           x ->> 'direction'               as direction,
           x ->> 'description'             as description
      from pg_catalog.jsonb_array_elements(p_items) as x
     order by (x ->> 'occurred_on')::date asc,
              case when (x ->> 'kind') = 'income' then 0
                   when (x ->> 'kind') = 'transfer' and (x ->> 'direction') = 'in' then 1
                   else 2 end,
              (x ->> 'row_number')::int asc
  loop
    if v_item.row_number is null or v_item.row_number < 1
       or v_item.kind is null or v_item.kind not in ('expense', 'income', 'transfer')
       or v_item.amount is null or v_item.amount <= 0
       or v_item.occurred_on is null then
      raise exception using errcode = 'DK422', message = 'invalid_import_item';
    end if;

    v_item_cid := pg_catalog.md5(p_client_id::text || ':item:' || v_item.row_number::text)::uuid;

    v_kind := v_item.kind;
    if v_kind = 'transfer' then
      if v_item.counter_account_id is null or v_item.counter_account_id = p_account_id
         or coalesce(v_item.direction, '') not in ('out', 'in') then
        raise exception using errcode = 'DK422', message = 'invalid_transfer_item';
      end if;
      -- Sisi lawan sudah tercatat di dompet lawan: catat hanya sisi dompet ini (tanpa kaki kedua).
      if v_item.row_number = any (v_coll) then
        v_kind := case when v_item.direction = 'out' then 'expense' else 'income' end;
      end if;
    end if;

    if v_kind in ('expense', 'income') then
      v_res := api.create_entry(
        p_client_id      => v_item_cid,
        p_space_id       => p_space_id,
        p_account_id     => p_account_id,
        p_kind           => v_kind::app.entry_kind,
        p_amount         => v_item.amount,
        p_category_id    => v_item.category_id,
        p_occurred_on    => v_item.occurred_on,
        p_description    => v_item.description,
        p_allow_negative => false,
        p_reimbursable   => false,
        p_trip_id        => null
      );
      if v_item.kind = 'transfer' then
        if v_item.direction = 'out' then
          v_debit := v_debit + v_item.amount;
        else
          v_credit := v_credit + v_item.amount;
        end if;
      elsif v_kind = 'expense' then
        v_debit := v_debit + v_item.amount;
      else
        v_credit := v_credit + v_item.amount;
      end if;
    else
      if v_item.direction = 'out' then
        v_from_acc := p_account_id;
        v_to_acc   := v_item.counter_account_id;
        v_debit    := v_debit + v_item.amount;
      else
        v_from_acc := v_item.counter_account_id;
        v_to_acc   := p_account_id;
        v_credit   := v_credit + v_item.amount;
      end if;
      v_res := api.create_transfer(
        p_client_id      => v_item_cid,
        p_space_id       => p_space_id,
        p_from_account   => v_from_acc,
        p_to_account     => v_to_acc,
        p_amount         => v_item.amount,
        p_fee            => 0,
        p_occurred_on    => v_item.occurred_on,
        p_description    => v_item.description,
        p_shared_note    => null,
        p_allow_negative => false
      );
    end if;

    v_entry_id := (v_res ->> 'entry_id')::uuid;
    insert into app.import_batch_items
      (batch_id, space_id, row_number, entry_id, entry_version, kind, amount, occurred_on)
    values
      (v_batch_id, p_space_id, v_item.row_number, v_entry_id, 1, v_kind, v_item.amount, v_item.occurred_on);

    v_created := v_created + 1;
    v_out_items := v_out_items || jsonb_build_object(
      'row_number', v_item.row_number,
      'entry_id', v_entry_id,
      'kind', v_kind,
      'amount', v_item.amount
    );
  end loop;

  update app.import_batches
     set total_debit = v_debit,
         total_credit = v_credit
   where id = v_batch_id;

  return jsonb_build_object(
    'batch_id', v_batch_id,
    'status', 'committed',
    'created_count', v_created,
    'total_debit', v_debit,
    'total_credit', v_credit,
    'replayed', false,
    'opened_on_after', case when v_plan ->> 'opening_status' = 'adjust' then v_plan -> 'opened_on_after' end,
    'items', v_out_items
  );
end $$;
revoke all on function api.commit_csv_import(uuid, uuid, uuid, text, text, jsonb, boolean) from public;
grant execute on function api.commit_csv_import(uuid, uuid, uuid, text, text, jsonb, boolean) to dompetku_web;

create function api.void_csv_import(p_batch_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid     uuid := private.require_user();
  v_now     timestamptz := app.now();
  v_batch   app.import_batches;
  v_item    record;
  v_void_id uuid;
  v_n       int := 0;
  v_e       app.entries;
  v_cur_amt bigint;
begin
  perform private.require_read_committed();
  if p_batch_id is null then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'batch_id';
  end if;

  select * into v_batch from app.import_batches b where b.id = p_batch_id for update;
  if not found then
    raise exception using errcode = 'DK404', message = 'not_found';
  end if;
  perform app.assert_member(v_batch.space_id);

  if v_batch.status = 'voided' then
    return jsonb_build_object(
      'batch_id', v_batch.id,
      'status', 'voided',
      'voided_count', 0,
      'already_voided', true
    );
  end if;

  -- Keputusan #5: blokir pembatalan massal bila ada entri hasil impor yang sudah diedit atau
  -- dibatalkan secara terpisah agar tidak menimpa perubahan pengguna diam-diam.
  if exists (
    select 1
      from app.import_batch_items i
      join app.entries e on e.id = i.entry_id and e.space_id = v_batch.space_id
     where i.batch_id = v_batch.id
       and (e.version <> i.entry_version or e.voided_at is not null)
  ) then
    raise exception using errcode = 'DK409', message = 'import_batch_modified';
  end if;

  -- Impor ini memundurkan tanggal buka dompet: kembalikan tanggal buka dan saldo awal lebih dulu (saldo
  -- naik dulu, jadi pembatalan pemasukan lama tidak sempat membuat saldo minus). Ditolak bila ada catatan
  -- lain (di luar kelompok ini) yang bertanggal sebelum tanggal buka semula, atau saldo awalnya sudah diubah.
  if v_batch.opened_on_before is not null then
    set constraints all deferred;
    perform private.lock_accounts(array[v_batch.account_id]);
    if exists (
      select 1
        from app.entry_lines l
        join app.entries e on e.id = l.entry_id and e.space_id = v_batch.space_id
       where l.account_id = v_batch.account_id
         and e.voided_at is null
         and e.kind <> 'opening_balance'
         and e.occurred_on < v_batch.opened_on_before
         and not exists (select 1 from app.import_batch_items i
                          where i.batch_id = v_batch.id and i.entry_id = e.id)
    ) then
      raise exception using errcode = 'DK409', message = 'import_opening_in_use';
    end if;
    if (select ac.opened_on from app.accounts ac where ac.id = v_batch.account_id)
       is distinct from v_batch.opened_on_after then
      raise exception using errcode = 'DK409', message = 'import_opening_in_use';
    end if;
    if v_batch.opening_entry_id is not null then
      select * into v_e from app.entries e where e.id = v_batch.opening_entry_id for update;
      select l.amount into v_cur_amt from app.entry_lines l where l.entry_id = v_e.id and l.role = 'main';
      -- Bandingkan keadaan saldo awal (bukan nomor versi): batal impor yang lebih baru mengembalikan
      -- keadaan persis seperti sesudah impor ini, jadi urutan batal A-B tidak terkunci; perubahan manual
      -- (nominal, tanggal, batal) tetap ditolak.
      if v_batch.opening_after = 0 and not v_batch.opening_created then
        if v_e.voided_at is null then
          raise exception using errcode = 'DK409', message = 'import_opening_in_use';
        end if;
      elsif v_e.voided_at is not null
            or v_cur_amt is distinct from v_batch.opening_after
            or v_e.occurred_on <> v_batch.opened_on_after then
        raise exception using errcode = 'DK409', message = 'import_opening_in_use';
      end if;
      if v_batch.opening_created then
        -- Saldo awal dibuat oleh impor ini: batalkan (jejak tetap di riwayat).
        update app.entries
           set voided_at = v_now, voided_by = v_uid, version = version + 1, updated_by = v_uid, updated_at = v_now
         where id = v_e.id;
        perform private.write_history(v_e.id, 'void', v_uid);
      elsif v_batch.opening_after = 0 then
        -- Saldo awal dinolkan impor (entri dibatalkan): pulihkan nominal semula.
        update app.entries
           set voided_at = null, voided_by = null, occurred_on = v_batch.opened_on_before,
               version = version + 1, updated_by = v_uid, updated_at = v_now
         where id = v_e.id;
        perform private.write_history(v_e.id, 'restore', v_uid);
      else
        update app.entries
           set occurred_on = v_batch.opened_on_before, version = version + 1, updated_by = v_uid, updated_at = v_now
         where id = v_e.id;
        delete from app.entry_lines where entry_id = v_e.id;
        insert into app.entry_lines (entry_id, space_id, role, account_id, amount)
        values (v_e.id, v_batch.space_id, 'main', v_batch.account_id, v_batch.opening_before);
        perform private.write_history(v_e.id, 'update', v_uid);
      end if;
    end if;
    update app.accounts set opened_on = v_batch.opened_on_before, updated_at = v_now
     where id = v_batch.account_id;
  end if;

  -- Batalkan pengeluaran dulu baru pemasukan agar saldo tidak sempat turun negatif di tengah proses.
  for v_item in
    select i.entry_id, i.entry_version, i.row_number
      from app.import_batch_items i
     where i.batch_id = v_batch.id
     order by case when i.kind = 'expense' then 0
                   when i.kind = 'transfer' then 1
                   else 2 end,
              i.row_number desc
  loop
    v_void_id := pg_catalog.md5(v_batch.id::text || ':void:' || v_item.row_number::text)::uuid;
    perform api.void_entry(v_void_id, v_item.entry_id, v_item.entry_version, false);
    v_n := v_n + 1;
  end loop;

  update app.import_batches
     set status = 'voided',
         voided_at = v_now,
         voided_by = v_uid
   where id = v_batch.id;

  return jsonb_build_object(
    'batch_id', v_batch.id,
    'status', 'voided',
    'voided_count', v_n,
    'already_voided', false
  );
end $$;
revoke all on function api.void_csv_import(uuid) from public;
grant execute on function api.void_csv_import(uuid) to dompetku_web;

-- ===== 5. Pembersihan ruang saat hapus akun tuntas =====

create or replace function private.purge_space_rows(p_space_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform pg_catalog.set_config('dompetku.purge', 'on', true);
  insert into private.split_ctx values (pg_catalog.pg_current_xact_id()) on conflict do nothing;
  insert into private.stock_ctx values (pg_catalog.pg_current_xact_id()) on conflict do nothing;

  delete from app.split_shares  where space_id = p_space_id;
  delete from app.settlements   where space_id = p_space_id;
  delete from app.splits        where space_id = p_space_id;
  delete from app.reminder_deliveries where space_id = p_space_id;
  -- 0169: jejak kelompok impor dihapus sebelum app.entries (FK entry_id dan opening_entry_id restrict).
  delete from app.import_batch_items where space_id = p_space_id;
  delete from app.import_batches where space_id = p_space_id;
  delete from app.bill_occurrences where space_id = p_space_id;
  -- entry_lines, entry_history, entry_attachments ikut terhapus lewat ON DELETE CASCADE; trigger
  -- append-only mengizinkan DELETE selama dompetku.purge = on. Entri penggantian dihapus lebih dulu
  -- karena menunjuk entri talangan (reimburses_entry_id wajib terisi pada kind reimbursement).
  delete from app.entries       where space_id = p_space_id and reimburses_entry_id is not null;
  delete from app.entries       where space_id = p_space_id;
  delete from app.stock_trades  where space_id = p_space_id;
  delete from app.stock_holdings where space_id = p_space_id;
  delete from app.stock_prices  where space_id = p_space_id;
  delete from app.asset_details where space_id = p_space_id;
  delete from app.bills         where space_id = p_space_id;
  delete from app.budgets       where space_id = p_space_id;
  delete from app.goal_share_parts where space_id = p_space_id;
  delete from app.goal_share_plans where space_id = p_space_id;
  delete from app.goals         where space_id = p_space_id;
  delete from app.debts         where space_id = p_space_id;
  delete from app.contacts      where space_id = p_space_id;
  delete from app.trips         where space_id = p_space_id;
  delete from app.no_spend_days where space_id = p_space_id;
  delete from app.entry_tombstones where space_id = p_space_id;
  delete from app.net_worth_snapshots where space_id = p_space_id;
  delete from app.nw_dirty      where space_id = p_space_id;
  delete from app.subscription_dismissals where space_id = p_space_id;
  delete from app.price_refresh_requests where space_id = p_space_id;
  -- Subkategori dihapus lebih dulu: dua subkategori sama nama di bawah induk berbeda akan bertemu di
  -- tingkat atas bila parent_id dikosongkan.
  delete from app.categories    where space_id = p_space_id and parent_id is not null;
  delete from app.categories    where space_id = p_space_id;
  delete from app.accounts      where space_id = p_space_id;

  delete from private.split_ctx where xid = pg_catalog.pg_current_xact_id();
  delete from private.stock_ctx where xid = pg_catalog.pg_current_xact_id();
  perform pg_catalog.set_config('dompetku.purge', 'off', true);
end $$;

select private.own_api_functions();

-- migrate:down
-- Hanya lokal/CI (BSD §12: maju-saja di produksi). Ditolak bila app.settings env = 'prod'.
do $$
begin
  if (select s.value from app.settings s where s.key = 'env') = 'prod' then
    raise exception using errcode = 'DK500', message = 'migrate_down_blocked_prod';
  end if;
end $$;

create or replace function private.purge_space_rows(p_space_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform pg_catalog.set_config('dompetku.purge', 'on', true);
  insert into private.split_ctx values (pg_catalog.pg_current_xact_id()) on conflict do nothing;
  insert into private.stock_ctx values (pg_catalog.pg_current_xact_id()) on conflict do nothing;

  delete from app.split_shares  where space_id = p_space_id;
  delete from app.settlements   where space_id = p_space_id;
  delete from app.splits        where space_id = p_space_id;
  delete from app.reminder_deliveries where space_id = p_space_id;
  delete from app.bill_occurrences where space_id = p_space_id;
  -- entry_lines, entry_history, entry_attachments ikut terhapus lewat ON DELETE CASCADE; trigger
  -- append-only mengizinkan DELETE selama dompetku.purge = on. Entri penggantian dihapus lebih dulu
  -- karena menunjuk entri talangan (reimburses_entry_id wajib terisi pada kind reimbursement).
  delete from app.entries       where space_id = p_space_id and reimburses_entry_id is not null;
  delete from app.entries       where space_id = p_space_id;
  delete from app.stock_trades  where space_id = p_space_id;
  delete from app.stock_holdings where space_id = p_space_id;
  delete from app.stock_prices  where space_id = p_space_id;
  delete from app.asset_details where space_id = p_space_id;
  delete from app.bills         where space_id = p_space_id;
  delete from app.budgets       where space_id = p_space_id;
  delete from app.goal_share_parts where space_id = p_space_id;
  delete from app.goal_share_plans where space_id = p_space_id;
  delete from app.goals         where space_id = p_space_id;
  delete from app.debts         where space_id = p_space_id;
  delete from app.contacts      where space_id = p_space_id;
  delete from app.trips         where space_id = p_space_id;
  delete from app.no_spend_days where space_id = p_space_id;
  delete from app.entry_tombstones where space_id = p_space_id;
  delete from app.net_worth_snapshots where space_id = p_space_id;
  delete from app.nw_dirty      where space_id = p_space_id;
  delete from app.subscription_dismissals where space_id = p_space_id;
  delete from app.price_refresh_requests where space_id = p_space_id;
  -- Subkategori dihapus lebih dulu: dua subkategori sama nama di bawah induk berbeda akan bertemu di
  -- tingkat atas bila parent_id dikosongkan.
  delete from app.categories    where space_id = p_space_id and parent_id is not null;
  delete from app.categories    where space_id = p_space_id;
  delete from app.accounts      where space_id = p_space_id;

  delete from private.split_ctx where xid = pg_catalog.pg_current_xact_id();
  delete from private.stock_ctx where xid = pg_catalog.pg_current_xact_id();
  perform pg_catalog.set_config('dompetku.purge', 'off', true);
end $$;

drop function api.csv_import_plan(uuid, uuid, jsonb);
drop function api.void_csv_import(uuid);
drop function api.commit_csv_import(uuid, uuid, uuid, text, text, jsonb, boolean);
drop function api.find_csv_import_by_hash(uuid, uuid, text);
drop function api.list_csv_imports(uuid, int);
drop table app.import_batch_items;
drop table app.import_batches;
