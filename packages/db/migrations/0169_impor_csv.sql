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
-- - Maju-saja (expand-only); tidak menyentuh migrasi 0168, auth, hapus akun, atau pengingat.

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

  insert into app.import_batches
    (space_id, account_id, created_by, client_id, file_hash, source_format, row_count, status, created_at)
  values
    (p_space_id, p_account_id, v_uid, p_client_id, p_file_hash, p_source_format, v_len, 'committed', v_now)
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

    if v_item.kind in ('expense', 'income') then
      v_res := api.create_entry(
        p_client_id      => v_item_cid,
        p_space_id       => p_space_id,
        p_account_id     => p_account_id,
        p_kind           => v_item.kind::app.entry_kind,
        p_amount         => v_item.amount,
        p_category_id    => v_item.category_id,
        p_occurred_on    => v_item.occurred_on,
        p_description    => v_item.description,
        p_allow_negative => false,
        p_reimbursable   => false,
        p_trip_id        => null
      );
      if v_item.kind = 'expense' then
        v_debit := v_debit + v_item.amount;
      else
        v_credit := v_credit + v_item.amount;
      end if;
    else
      if v_item.counter_account_id is null or v_item.counter_account_id = p_account_id
         or coalesce(v_item.direction, '') not in ('out', 'in') then
        raise exception using errcode = 'DK422', message = 'invalid_transfer_item';
      end if;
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
      (v_batch_id, p_space_id, v_item.row_number, v_entry_id, 1, v_item.kind, v_item.amount, v_item.occurred_on);

    v_created := v_created + 1;
    v_out_items := v_out_items || jsonb_build_object(
      'row_number', v_item.row_number,
      'entry_id', v_entry_id,
      'kind', v_item.kind,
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

-- ===== 5. Pembersihan ruang saat hapus akun tuntas (kompatibel baik sebelum maupun sesudah 0168) =====

create or replace function private.purge_space_rows(p_space_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform pg_catalog.set_config('dompetku.purge', 'on', true);
  insert into private.split_ctx values (pg_catalog.pg_current_xact_id()) on conflict do nothing;
  insert into private.stock_ctx values (pg_catalog.pg_current_xact_id()) on conflict do nothing;

  delete from app.split_shares  where space_id = p_space_id;
  delete from app.settlements   where space_id = p_space_id;
  delete from app.splits        where space_id = p_space_id;
  -- 0169: hapus jejak kelompok impor sebelum app.entries (FK entry_id on delete restrict).
  delete from app.import_batch_items where space_id = p_space_id;
  delete from app.import_batches where space_id = p_space_id;
  -- Kompatibel jika 0168 (pengingat pintar) sudah terpasang di DB.
  if pg_catalog.to_regclass('app.reminder_deliveries') is not null then
    execute 'delete from app.reminder_deliveries where space_id = $1' using p_space_id;
  end if;
  delete from app.bill_occurrences where space_id = p_space_id;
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

drop function api.void_csv_import(uuid);
drop function api.commit_csv_import(uuid, uuid, uuid, text, text, jsonb, boolean);
drop function api.find_csv_import_by_hash(uuid, uuid, text);
drop function api.list_csv_imports(uuid, int);
drop table app.import_batch_items;
drop table app.import_batches;
