-- migrate:up
-- Harga sementara (intraday) + permintaan "Perbarui harga" per ruang (S14 Task 8 lanjutan; keputusan pemilik 2026-12-23).
-- Expand-only: satu kolom, satu tabel, tiga fungsi job baru, dua fungsi api baru, satu fungsi job diperluas.
--
-- - app.stock_prices.provisional (default false): harga berjalan saat bursa buka, bukan penutupan. Satu baris per
--   (ruang, kode, tanggal) tetap berlaku: harga sementara hari ini ditimpa run penutupan (provisional = false) dan
--   tidak pernah menimpa harga penutupan penyedia yang sudah masuk. Harga manual tidak pernah sementara (CHECK) dan
--   tidak ditimpa penyedia (aturan 0143 tetap). Tanggal harga tetap tanggal bursa, jadi usang/held/kekayaan bersih
--   tidak berubah bentuk; yang baru hanya label "harga per jam" di UI untuk baris sementara hari ini.
-- - api.set_stock_price (0143) diganti: baris manual selalu provisional = false (menimpa harga penyedia sementara).
-- - jobs.price_ingest(p_on, p_rows, p_provisional, p_scope): badan 0143 + dua argumen. p_scope 'all' = semua ruang
--   pemegang kode (jadwal), 'claimed' = hanya ruang dengan permintaan yang sedang diklaim. Versi 2 argumen 0143
--   tetap ada dan memanggil badan baru (penutupan, semua ruang), jadi worker lama tidak patah.
-- - app.price_refresh_requests: satu baris per ruang (PK space_id): requested_by/requested_at, claimed_at,
--   processed_at. RLS ENABLE + FORCE pola ruang (anggota membaca, dompetku_api menulis).
-- - api.request_price_refresh(ruang): assert_member; ruang tanpa lembar di dompet aktif = 'no_holdings'; hari bursa
--   tutup (Sabtu/Minggu atau app.holidays) = 'market_closed'; sudah meminta < 15 menit lalu = 'rate_limited' + detik
--   tersisa; selain itu 'queued' (upsert, claimed_at/processed_at dikosongkan). Hasil jsonb, bukan galat, jadi tanpa
--   kode galat baru. Batas 15 menit per ruang dijaga SQL (satu sumber), bukan memori proses.
-- - api.price_refresh_status(ruang): INVOKER baca: pending, next_allowed_at, last_provider_at (created_at harga
--   penyedia terbaru di ruang itu), provisional_on (tanggal harga sementara terbaru yang masih terbaca, atau null).
-- - Job (DEFINER milik owner, EXECUTE hanya dompetku_worker): jobs.price_request_claim() menandai permintaan
--   tertunda (atau yang diklaim > 10 menit tanpa selesai) dan mengembalikan kode unik di ruang-ruang itu;
--   jobs.price_request_finish() menutup yang diklaim; jobs.price_request_pending() = ada yang tertunda (poll murah
--   tiap menit). Tanpa ruang atau pemohon di keluaran.
-- Kode galat baru: tidak ada. Maju-saja di produksi.

alter table app.stock_prices
  add column provisional boolean not null default false,
  add constraint stock_prices_provisional_provider check (not provisional or source = 'provider');

create table app.price_refresh_requests (
  space_id     uuid primary key references app.spaces (id) on delete restrict,
  requested_by uuid not null references auth."user" (id) on delete restrict,
  requested_at timestamptz not null default now(),
  claimed_at   timestamptz,
  processed_at timestamptz
);
create index on app.price_refresh_requests (requested_by);

alter table app.price_refresh_requests enable row level security;
alter table app.price_refresh_requests force row level security;
create policy member_read on app.price_refresh_requests for select to dompetku_web, dompetku_api
  using (space_id = any ((select app.my_space_ids())::uuid[]));
create policy member_write on app.price_refresh_requests for insert to dompetku_api
  with check (space_id = any ((select app.my_space_ids())::uuid[]));
create policy member_update on app.price_refresh_requests for update to dompetku_api
  using (space_id = any ((select app.my_space_ids())::uuid[]))
  with check (space_id = any ((select app.my_space_ids())::uuid[]));
grant select on app.price_refresh_requests to dompetku_web, dompetku_api, dompetku_auditor;
grant insert, update on app.price_refresh_requests to dompetku_api;

-- ===== Job: ingest (badan 0143 + sementara + cakupan) =====
create function jobs.price_ingest(p_on date, p_rows jsonb, p_provisional boolean, p_scope text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_ok   int := 0;
  v_held int := 0;
  v_skip int := 0;
  v_acc  int := 0;
  v_last text;
  v_st   text;
  r      record;
begin
  if p_on is null or p_on < date '2000-01-01' or p_on > app.today() then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'on';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 100 then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'rows';
  end if;
  if p_provisional is null or p_scope is null or p_scope not in ('all', 'claimed') then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'scope';
  end if;
  for r in
    with parsed as (
      select case when jsonb_typeof(x.v -> 'ticker') = 'string'
                   and ((x.v ->> 'ticker') collate "C") ~ '^[A-Z]{4}$' then x.v ->> 'ticker' end as ticker,
             case when jsonb_typeof(x.v -> 'close') = 'number' then (x.v ->> 'close')::numeric end as close
        from jsonb_array_elements(p_rows) x (v)
       where jsonb_typeof(x.v) = 'object'
    ), uniq as (
      -- Kode ganda dalam satu run ambigu: semua kemunculannya ditolak, apa pun harganya (0143 K3).
      select p.ticker, min(p.close)::bigint as close
        from parsed p
       where p.ticker is not null
       group by p.ticker
      having count(*) = 1 and bool_and(p.close = trunc(p.close) and p.close between 1 and 1000000000)
    )
    select u.ticker, u.close, s.space_id
      from uniq u
      join lateral (
        select distinct p.space_id from app.stock_positions p join app.accounts a on a.id = p.account_id
         where p.ticker = u.ticker and p.shares > 0 and a.archived_at is null
           and (p_scope = 'all' or exists (
                 select 1 from app.price_refresh_requests q
                  where q.space_id = p.space_id and q.claimed_at is not null and q.processed_at is null))
      ) s on true
     order by u.ticker collate "C", s.space_id
  loop
    if v_last is distinct from r.ticker then
      v_acc := v_acc + 1;
      v_last := r.ticker;
    end if;
    v_st := private.price_verdict(r.space_id, r.ticker, p_on, r.close);
    -- Harga manual tanggal itu tidak ditimpa; harga sementara tidak menimpa penutupan penyedia yang sudah masuk.
    insert into app.stock_prices (space_id, ticker, on_date, close, source, status, reason, provisional)
    values (r.space_id, r.ticker, p_on, r.close, 'provider', v_st, case when v_st = 'held' then 'spike' end,
            p_provisional)
    on conflict (space_id, ticker, on_date) do update
      set close = excluded.close, status = excluded.status, reason = excluded.reason,
          provisional = excluded.provisional, created_at = now()
      where app.stock_prices.source = 'provider' and (app.stock_prices.provisional or not excluded.provisional);
    if not found then
      v_skip := v_skip + 1;
    elsif v_st = 'held' then
      v_held := v_held + 1;
    else
      v_ok := v_ok + 1;
    end if;
  end loop;
  return jsonb_build_object('ok', v_ok, 'held', v_held, 'rejected', jsonb_array_length(p_rows) - v_acc,
                            'skipped', v_skip);
end $$;

-- Versi 2 argumen 0143: penutupan untuk semua ruang (worker lama).
create or replace function jobs.price_ingest(p_on date, p_rows jsonb) returns jsonb
language sql security definer set search_path = '' as $$
  select jobs.price_ingest(p_on, p_rows, false, 'all')
$$;

-- ===== Job: permintaan "Perbarui harga" =====
create function jobs.price_request_claim() returns table (ticker text)
language plpgsql security definer set search_path = '' as $$
begin
  update app.price_refresh_requests q
     set claimed_at = now()
   where q.processed_at is null
     and (q.claimed_at is null or q.claimed_at < now() - interval '10 minutes');
  return query
  select x.t from (
    select distinct p.ticker as t
      from app.stock_positions p
      join app.accounts a on a.id = p.account_id
      join app.price_refresh_requests q on q.space_id = p.space_id
     where p.shares > 0 and a.archived_at is null
       and q.claimed_at is not null and q.processed_at is null
  ) x
  order by x.t collate "C";
end $$;

create function jobs.price_request_pending() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from app.price_refresh_requests q
                  where q.processed_at is null and (q.claimed_at is null or q.claimed_at < now() - interval '10 minutes'))
$$;

create function jobs.price_request_finish() returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_n int;
begin
  update app.price_refresh_requests q
     set processed_at = now()
   where q.claimed_at is not null and q.processed_at is null;
  get diagnostics v_n = row_count;
  return v_n;
end $$;

-- ===== API =====
create function api.request_price_refresh(p_space_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid  uuid := private.require_user();
  v_last timestamptz;
  v_wait int;
begin
  perform app.assert_member(p_space_id);
  if not exists (select 1 from app.stock_positions p join app.accounts a on a.id = p.account_id
                  where p.space_id = p_space_id and p.shares > 0 and a.archived_at is null) then
    return jsonb_build_object('status', 'no_holdings');
  end if;
  if extract(isodow from app.today()) > 5
     or exists (select 1 from app.holidays h where h.on_date = app.today()) then
    return jsonb_build_object('status', 'market_closed');
  end if;
  -- Kunci baris ruang bila ada: dua permintaan serentak tidak lolos berdua.
  select q.requested_at into v_last from app.price_refresh_requests q where q.space_id = p_space_id for update;
  if v_last is not null and v_last > app.now() - interval '15 minutes' then
    v_wait := ceil(extract(epoch from (v_last + interval '15 minutes' - app.now())))::int;
    return jsonb_build_object('status', 'rate_limited', 'retry_after', v_wait);
  end if;
  insert into app.price_refresh_requests (space_id, requested_by, requested_at, claimed_at, processed_at)
  values (p_space_id, v_uid, app.now(), null, null)
  on conflict (space_id) do update
    set requested_by = excluded.requested_by, requested_at = excluded.requested_at,
        claimed_at = null, processed_at = null;
  return jsonb_build_object('status', 'queued');
end $$;

create function api.price_refresh_status(p_space_id uuid)
returns table (pending boolean, next_allowed_at timestamptz, last_provider_at timestamptz, provisional_on date)
language plpgsql stable set search_path = '' as $$
begin
  perform app.assert_member(p_space_id);
  return query
  select coalesce((select q.processed_at is null from app.price_refresh_requests q where q.space_id = p_space_id), false),
         (select q.requested_at + interval '15 minutes' from app.price_refresh_requests q where q.space_id = p_space_id),
         (select max(p.created_at) from app.stock_prices p where p.space_id = p_space_id and p.source = 'provider'),
         (select max(p.on_date) from app.stock_prices p
           where p.space_id = p_space_id and p.provisional and p.status = 'ok');
end $$;

-- Harga manual menimpa harga penyedia (termasuk yang sementara): baris menjadi manual dan bukan sementara.
create or replace function api.set_stock_price(
  p_client_id     uuid,
  p_space_id      uuid,
  p_ticker        text,
  p_on            date,
  p_close         bigint,
  p_confirm_spike boolean default false
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid      uuid := private.require_user();
  v_on       date;
  v_replaced boolean;
  v_r        jsonb;
begin
  v_r := private.idem_begin(v_uid, p_client_id, 'set_stock_price', private.req_hash(jsonb_build_object(
           'space', p_space_id, 'ticker', p_ticker, 'on', p_on, 'close', p_close)));
  if v_r is not null then
    return v_r;
  end if;
  perform app.assert_member(p_space_id);
  if (select s.kind from app.spaces s where s.id = p_space_id) <> 'personal' then
    raise exception using errcode = 'DK422', message = 'pocket_personal_only';
  end if;
  if p_ticker is null or not ((p_ticker collate "C") ~ '^[A-Z]{4}$') then
    raise exception using errcode = 'DK400', message = 'ticker_invalid', detail = 'ticker';
  end if;
  v_on := private.check_date(p_on);
  if private.price_verdict(p_space_id, p_ticker, v_on, p_close) = 'invalid' then
    raise exception using errcode = 'DK400', message = 'price_invalid', detail = 'close';
  end if;
  if private.price_verdict(p_space_id, p_ticker, v_on, p_close) = 'held' and not coalesce(p_confirm_spike, false) then
    raise exception using errcode = 'DK422', message = 'price_spike_unconfirmed';
  end if;
  insert into app.stock_prices (space_id, ticker, on_date, close, source, status, created_by)
  values (p_space_id, p_ticker, v_on, p_close, 'manual', 'ok', v_uid)
  on conflict (space_id, ticker, on_date) do update
    set close = excluded.close, source = 'manual', status = 'ok', reason = null, provisional = false,
        created_by = excluded.created_by, created_at = excluded.created_at
  returning xmax <> 0 into v_replaced;
  return private.idem_finish(v_uid, p_client_id, jsonb_build_object(
    'on_date', v_on, 'status', 'ok', 'replaced', v_replaced, 'warnings', '[]'::jsonb));
end $$;

grant execute on function jobs.price_ingest(date, jsonb, boolean, text), jobs.price_request_claim(),
  jobs.price_request_pending(), jobs.price_request_finish() to dompetku_worker;

select private.own_api_functions();

-- migrate:down
-- Hanya lokal/CI (BSD §12: maju-saja di produksi). Ditolak bila app.settings env = 'prod'.
do $$
begin
  if (select s.value from app.settings s where s.key = 'env') = 'prod' then
    raise exception using errcode = 'DK500', message = 'migrate_down_blocked_prod';
  end if;
end $$;
-- Badan 0143.
create or replace function api.set_stock_price(
  p_client_id     uuid,
  p_space_id      uuid,
  p_ticker        text,
  p_on            date,
  p_close         bigint,
  p_confirm_spike boolean default false
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid      uuid := private.require_user();
  v_on       date;
  v_replaced boolean;
  v_r        jsonb;
begin
  v_r := private.idem_begin(v_uid, p_client_id, 'set_stock_price', private.req_hash(jsonb_build_object(
           'space', p_space_id, 'ticker', p_ticker, 'on', p_on, 'close', p_close)));
  if v_r is not null then
    return v_r;
  end if;
  perform app.assert_member(p_space_id);
  if (select s.kind from app.spaces s where s.id = p_space_id) <> 'personal' then
    raise exception using errcode = 'DK422', message = 'pocket_personal_only';
  end if;
  if p_ticker is null or not ((p_ticker collate "C") ~ '^[A-Z]{4}$') then
    raise exception using errcode = 'DK400', message = 'ticker_invalid', detail = 'ticker';
  end if;
  v_on := private.check_date(p_on);
  if private.price_verdict(p_space_id, p_ticker, v_on, p_close) = 'invalid' then
    raise exception using errcode = 'DK400', message = 'price_invalid', detail = 'close';
  end if;
  if private.price_verdict(p_space_id, p_ticker, v_on, p_close) = 'held' and not coalesce(p_confirm_spike, false) then
    raise exception using errcode = 'DK422', message = 'price_spike_unconfirmed';
  end if;
  insert into app.stock_prices (space_id, ticker, on_date, close, source, status, created_by)
  values (p_space_id, p_ticker, v_on, p_close, 'manual', 'ok', v_uid)
  on conflict (space_id, ticker, on_date) do update
    set close = excluded.close, source = 'manual', status = 'ok', reason = null,
        created_by = excluded.created_by, created_at = excluded.created_at
  returning xmax <> 0 into v_replaced;
  return private.idem_finish(v_uid, p_client_id, jsonb_build_object(
    'on_date', v_on, 'status', 'ok', 'replaced', v_replaced, 'warnings', '[]'::jsonb));
end $$;
drop function api.price_refresh_status(uuid);
drop function api.request_price_refresh(uuid);
-- Badan 0143 (dengan kolom provisional hilang, penutupan = default).
create or replace function jobs.price_ingest(p_on date, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_ok   int := 0;
  v_held int := 0;
  v_skip int := 0;
  v_acc  int := 0;
  v_last text;
  v_st   text;
  r      record;
begin
  if p_on is null or p_on < date '2000-01-01' or p_on > app.today() then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'on';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 100 then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'rows';
  end if;
  for r in
    with parsed as (
      select case when jsonb_typeof(x.v -> 'ticker') = 'string'
                   and ((x.v ->> 'ticker') collate "C") ~ '^[A-Z]{4}$' then x.v ->> 'ticker' end as ticker,
             case when jsonb_typeof(x.v -> 'close') = 'number' then (x.v ->> 'close')::numeric end as close
        from jsonb_array_elements(p_rows) x (v)
       where jsonb_typeof(x.v) = 'object'
    ), uniq as (
      -- Kode ganda dalam satu run ambigu: semua kemunculannya ditolak, apa pun harganya (dihitung sebelum validasi
      -- harga, review 0143 K3).
      select p.ticker, min(p.close)::bigint as close
        from parsed p
       where p.ticker is not null
       group by p.ticker
      having count(*) = 1 and bool_and(p.close = trunc(p.close) and p.close between 1 and 1000000000)
    )
    select u.ticker, u.close, s.space_id
      from uniq u
      join lateral (
        select distinct p.space_id from app.stock_positions p join app.accounts a on a.id = p.account_id
         where p.ticker = u.ticker and p.shares > 0 and a.archived_at is null
      ) s on true
     order by u.ticker collate "C", s.space_id
  loop
    if v_last is distinct from r.ticker then
      v_acc := v_acc + 1;
      v_last := r.ticker;
    end if;
    v_st := private.price_verdict(r.space_id, r.ticker, p_on, r.close);
    -- Harga manual tanggal itu tidak ditimpa (pengguna yang terakhir memutuskan).
    insert into app.stock_prices (space_id, ticker, on_date, close, source, status, reason)
    values (r.space_id, r.ticker, p_on, r.close, 'provider', v_st, case when v_st = 'held' then 'spike' end)
    on conflict (space_id, ticker, on_date) do update
      set close = excluded.close, status = excluded.status, reason = excluded.reason, created_at = excluded.created_at
      where app.stock_prices.source = 'provider';
    if not found then
      v_skip := v_skip + 1;
    elsif v_st = 'held' then
      v_held := v_held + 1;
    else
      v_ok := v_ok + 1;
    end if;
  end loop;
  return jsonb_build_object('ok', v_ok, 'held', v_held, 'rejected', jsonb_array_length(p_rows) - v_acc,
                            'skipped', v_skip);
end $$;
drop function jobs.price_request_finish();
drop function jobs.price_request_pending();
drop function jobs.price_request_claim();
drop function jobs.price_ingest(date, jsonb, boolean, text);
drop table app.price_refresh_requests;
alter table app.stock_prices drop constraint stock_prices_provisional_provider, drop column provisional;
