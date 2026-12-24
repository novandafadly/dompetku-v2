-- migrate:up
-- Pengingat lewat WhatsApp, bagian DB (PR 2 dari 3). Expand-only: dua tabel baru, fungsi baru, dan
-- lima fungsi lama diganti dengan tanda tangan yang sama. Tidak ada data yang diubah atau dihapus,
-- image web lama tetap jalan, dan tanpa pengiriman: tidak ada yang mengisi antrean sampai worker
-- (PR 3) memanggil jobs.wa_enqueue_reminders dan web memanggil api.wa_outbox_claim. Pengguna belum
-- melihat perubahan apa pun, dan semua saklar mulai mati.
--
-- Tabel (RLS ENABLE + FORCE; web hanya membaca baris sendiri, tulis lewat fungsi):
-- - app.wa_reminder_prefs: satu baris per pengguna. bills_enabled dan nudge_enabled bawaan mati,
--   show_amounts bawaan nyala.
-- - app.wa_outbox: antrean pengiriman. Tanpa teks pesan, nama tagihan, nominal, atau nomor telepon:
--   hanya (user_id, kind, for_date) dan status. Kunci unik (user_id, kind, for_date) membatasi paling
--   banyak dua pesan per orang per hari. Dihapus 30 hari sesudah for_date (jobs.purge_wa_messages).
--
-- Fungsi baru:
-- - api.get_wa_reminder_prefs (web, INVOKER), api.update_wa_reminder_prefs (web, DEFINER; menyalakan
--   saklar ditolak bila nomor belum terhubung).
-- - api.wa_reminder_bills (web, INVOKER): tagihan yang layak diingatkan untuk pengguna pemanggil.
--   Satu-satunya sumber aturan tagihan, dipakai enqueue dan (PR 3) penyusun pesan: jatuh tempo besok,
--   hari ini, kemarin, atau 7 hari lalu, belum dibayar dan tidak dilewati, lewat api.bills_due.
--   Tagihan Pribadi hanya terlihat pemilik ruang (assert_member); Bersama untuk kedua anggota
--   kecuali pengguna memilih mode Sendiri. Tanggal tidak digeser karena hari libur. Nominal NULL
--   bila show_amounts mati.
-- - jobs.wa_enqueue_reminders(kind) (worker): isi antrean; 0 di luar jam kirim.
--   bills: jam kirim 08:00, batal sesudah 20:00 WIB. nudge: 19:30, batal sesudah 20:45 WIB.
--   Waktu kirim digeser acak 0 sampai 10 menit. Nudge: kemarin dan hari ini tanpa entri buatan
--   orang itu di ruang mana pun dan tanpa tanda "tidak ada pengeluaran", sekali per rentang kosong
--   (tidak lagi sesudah satu nudge sejak entri terakhir).
-- - api.wa_outbox_claim() (web tanpa konteks user): satu baris yang waktunya tiba, for update skip
--   locked; hanya mengembalikan id, user_id, kind, for_date.
-- - api.wa_outbox_finish(id, status, code) (web sebagai user): tutup atau jadwal ulang. Gagal jelas
--   diulang sesudah 5, 15, 60 menit selama masih dalam jam kirim. `sending` lebih dari 2 menit
--   menjadi `unknown` dan tidak diulang.
-- - jobs.wa_outbox_check() (worker): galat bila ada baris macet.
-- - app.settings kunci wa_reminders = 'off' menghentikan pengisian dan pengambilan antrean.
--
-- Diganti, tanda tangan sama: api.wa_unlink, api.wa_confirm_link (nomor berganti), api.request_account_deletion,
-- jobs.purge_closed_accounts, jobs.purge_wa_messages. Nomor diputus atau diganti = pengingat mati.

-- ===== Tabel =====
create table app.wa_reminder_prefs (
  user_id       uuid primary key references auth."user" (id) on delete restrict,
  bills_enabled boolean not null default false,
  nudge_enabled boolean not null default false,
  show_amounts  boolean not null default true,
  updated_at    timestamptz not null default now()
);

create table app.wa_outbox (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth."user" (id) on delete restrict,
  kind       text not null check (kind in ('bills', 'nudge')),
  for_date   date not null,
  send_after timestamptz not null,
  expires_at timestamptz not null,
  status     text not null default 'queued'
             check (status in ('queued', 'sending', 'sent', 'skipped', 'failed', 'expired', 'unknown')),
  attempts   int not null default 0 check (attempts between 0 and 10),
  last_code  text check (last_code ~ '^[a-z0-9_]{1,40}$'),
  claimed_at timestamptz,
  unique (user_id, kind, for_date),
  check (expires_at > send_after)
);
create index on app.wa_outbox (status, send_after);
create index on app.wa_outbox (for_date);

alter table app.wa_reminder_prefs enable row level security;
alter table app.wa_reminder_prefs force row level security;
alter table app.wa_outbox enable row level security;
alter table app.wa_outbox force row level security;

-- Web: hanya baris sendiri, baca saja. Api: baris sendiri, atau baris user yang sedang dikerjakan
-- api.wa_confirm_link (GUC app.wa_user_id, pola 0123; fungsi itu mengosongkannya lagi sebelum kembali).
create policy own_read on app.wa_reminder_prefs for select to dompetku_web
  using (user_id = (select app.current_user_id()));
create policy own_or_link on app.wa_reminder_prefs for all to dompetku_api
  using (user_id = (select app.current_user_id())
         or user_id = (select nullif(current_setting('app.wa_user_id', true), '')::uuid))
  with check (user_id = (select app.current_user_id())
         or user_id = (select nullif(current_setting('app.wa_user_id', true), '')::uuid));
create policy own_read on app.wa_outbox for select to dompetku_web
  using (user_id = (select app.current_user_id()));
create policy own_or_link on app.wa_outbox for all to dompetku_api
  using (user_id = (select app.current_user_id())
         or user_id = (select nullif(current_setting('app.wa_user_id', true), '')::uuid))
  with check (user_id = (select app.current_user_id())
         or user_id = (select nullif(current_setting('app.wa_user_id', true), '')::uuid));
-- Pengambilan antrean tanpa konteks user: hanya selama api.wa_outbox_claim berjalan (GUC lokal
-- transaksi yang diisi dan dikosongkan fungsi itu sendiri). Api tanpa hak insert/delete di tabel ini.
create policy claim on app.wa_outbox for all to dompetku_api
  using ((select current_setting('app.wa_outbox', true)) = 'on')
  with check ((select current_setting('app.wa_outbox', true)) = 'on');

-- Selama api.wa_outbox_claim berjalan, api membaca saklar dan nomor semua pengguna (hanya baca) untuk
-- membatalkan pesan yang saklarnya mati atau nomornya sudah putus. Tidak ada tulis lewat jalur ini.
create policy claim_read on app.wa_reminder_prefs for select to dompetku_api
  using ((select current_setting('app.wa_outbox', true)) = 'on');
create policy claim_read on app.wa_links for select to dompetku_api
  using ((select current_setting('app.wa_outbox', true)) = 'on');

grant select on app.wa_reminder_prefs, app.wa_outbox to dompetku_web;
grant select, insert, update on app.wa_reminder_prefs to dompetku_api;
grant select, update on app.wa_outbox to dompetku_api;

-- ===== Saklar pengguna =====
create function api.get_wa_reminder_prefs()
returns table (bills_enabled boolean, nudge_enabled boolean, show_amounts boolean, linked boolean)
language plpgsql stable set search_path = '' as $$
declare
  v_uid uuid := app.current_user_id();
begin
  if v_uid is null then
    raise exception using errcode = 'DK401', message = 'unauthenticated';
  end if;
  return query
  select coalesce(p.bills_enabled, false), coalesce(p.nudge_enabled, false),
         coalesce(p.show_amounts, true),
         exists (select 1 from app.wa_links l where l.user_id = v_uid)
    from (select 1) one
    left join app.wa_reminder_prefs p on p.user_id = v_uid;
end $$;

create function api.update_wa_reminder_prefs(
  p_bills_enabled boolean default null,
  p_nudge_enabled boolean default null,
  p_show_amounts  boolean default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_user();
  v_row app.wa_reminder_prefs;
begin
  perform private.require_read_committed();
  if (p_bills_enabled is true or p_nudge_enabled is true)
     and not exists (select 1 from app.wa_links l where l.user_id = v_uid) then
    raise exception using errcode = 'DK422', message = 'wa_not_linked';
  end if;
  insert into app.wa_reminder_prefs as p (user_id, bills_enabled, nudge_enabled, show_amounts, updated_at)
  values (v_uid, coalesce(p_bills_enabled, false), coalesce(p_nudge_enabled, false),
          coalesce(p_show_amounts, true), app.now())
  on conflict (user_id) do update
    set bills_enabled = coalesce(p_bills_enabled, p.bills_enabled),
        nudge_enabled = coalesce(p_nudge_enabled, p.nudge_enabled),
        show_amounts  = coalesce(p_show_amounts, p.show_amounts),
        updated_at    = app.now()
  returning * into v_row;
  -- Saklar dimatikan: pesan yang masih menunggu jenis itu dibatalkan.
  update app.wa_outbox o set status = 'skipped', last_code = 'disabled'
   where o.user_id = v_uid and o.status = 'queued'
     and ((o.kind = 'bills' and not v_row.bills_enabled) or (o.kind = 'nudge' and not v_row.nudge_enabled));
  return jsonb_build_object('bills_enabled', v_row.bills_enabled, 'nudge_enabled', v_row.nudge_enabled,
                            'show_amounts', v_row.show_amounts);
end $$;

-- ===== Tagihan yang layak diingatkan =====
create function api.wa_reminder_bills()
returns table (space_kind text, name text, amount bigint, due_on date, days_until int)
language plpgsql stable set search_path = '' as $$
declare
  v_uid   uuid := app.current_user_id();
  v_today date := app.today();
  v_show  boolean;
  v_mode  text;
  v_sp    record;
begin
  if v_uid is null then
    raise exception using errcode = 'DK401', message = 'unauthenticated';
  end if;
  select coalesce((select p.show_amounts from app.wa_reminder_prefs p where p.user_id = v_uid), true)
    into v_show;
  select s.space_mode into v_mode from app.user_settings_for(v_uid) s;
  for v_sp in
    select sp.id, sp.kind::text as kind from app.spaces sp
     where sp.id = any (app.my_space_ids())
       and (sp.kind = 'personal' or v_mode <> 'sendiri')
     order by (sp.kind <> 'personal'), sp.id
  loop
    return query
    select v_sp.kind, b.name, case when v_show then b.amount end, b.due_on, b.days_until
      from api.bills_due(v_sp.id, v_today + 1) b
     where not b.posted and not b.skipped
       and b.due_on in (v_today + 1, v_today, v_today - 1, v_today - 7)
     order by b.due_on, b.name;
  end loop;
end $$;

-- ===== Mengisi antrean (worker) =====
create function jobs.wa_enqueue_reminders(p_kind text) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_now     timestamptz := app.now();
  v_today   date := app.today();
  v_local   time := (app.now() at time zone 'Asia/Jakarta')::time;
  v_start   time;
  v_stop    time;
  v_expires timestamptz;
  v_after   timestamptz;
  v_prev    text := pg_catalog.current_setting('app.user_id', true);
  v_u       record;
  v_last    date;
  v_ok      boolean;
  v_n       int := 0;
  v_got     int;
begin
  perform private.require_read_committed();
  if p_kind is null or p_kind not in ('bills', 'nudge') then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'kind';
  end if;
  if coalesce((select s.value from app.settings s where s.key = 'wa_reminders'), 'on') = 'off' then
    return 0;
  end if;
  if p_kind = 'bills' then
    v_start := time '08:00';
    v_stop := time '20:00';
  else
    v_start := time '19:30';
    v_stop := time '20:45';
  end if;
  if v_local < v_start or v_local >= v_stop then
    return 0;
  end if;
  v_expires := (v_today + v_stop) at time zone 'Asia/Jakarta';
  if v_expires - v_now < interval '1 minute' then
    return 0;
  end if;

  for v_u in
    select p.user_id from app.wa_reminder_prefs p
      join app.wa_links l on l.user_id = p.user_id
     where (p_kind = 'bills' and p.bills_enabled) or (p_kind = 'nudge' and p.nudge_enabled)
     order by p.user_id
  loop
    begin
      v_ok := false;
      if p_kind = 'bills' then
        perform pg_catalog.set_config('app.user_id', v_u.user_id::text, true);
        v_ok := exists (select 1 from api.wa_reminder_bills());
      else
        select max((e.created_at at time zone 'Asia/Jakarta')::date) into v_last
          from app.entries e where e.created_by = v_u.user_id and e.voided_at is null;
        v_ok := (v_last is null or v_last < v_today - 1)
          and not exists (select 1 from app.no_spend_days d
                           where d.marked_by = v_u.user_id and d.on_date >= v_today - 1)
          and not exists (select 1 from app.wa_outbox o
                           where o.user_id = v_u.user_id and o.kind = 'nudge'
                             and o.status in ('queued', 'sending', 'sent', 'unknown')
                             and (v_last is null or o.for_date > v_last));
      end if;
      if v_ok then
        v_after := least(v_now + pg_catalog.random() * interval '10 minutes',
                         v_expires - interval '1 minute');
        insert into app.wa_outbox (user_id, kind, for_date, send_after, expires_at)
        values (v_u.user_id, p_kind, v_today, v_after, v_expires)
        on conflict (user_id, kind, for_date) do nothing;
        get diagnostics v_got = row_count;
        v_n := v_n + v_got;
      end if;
    exception when others then
      -- Satu pengguna bermasalah tidak boleh menghentikan pengisian untuk yang lain.
      raise warning 'wa_enqueue_user_failed sqlstate=%', sqlstate;
    end;
  end loop;
  perform pg_catalog.set_config('app.user_id', coalesce(v_prev, ''), true);
  return v_n;
end $$;

-- ===== Mengambil dan menutup antrean (web) =====
create function api.wa_outbox_claim()
returns table (id uuid, user_id uuid, kind text, for_date date)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_now timestamptz := app.now();
  v_id  uuid;
begin
  perform private.require_read_committed();
  if coalesce((select s.value from app.settings s where s.key = 'wa_reminders'), 'on') = 'off' then
    return;
  end if;
  perform pg_catalog.set_config('app.wa_outbox', 'on', true);
  -- Rapikan dulu: macet saat mengirim = tidak diketahui (tidak diulang); lewat batas = kedaluwarsa;
  -- saklar mati atau nomor putus = dilewati.
  update app.wa_outbox o set status = 'unknown', last_code = 'stuck'
   where o.id in (select x.id from app.wa_outbox x
                   where x.status = 'sending' and x.claimed_at < v_now - interval '2 minutes'
                     for update skip locked);
  update app.wa_outbox o set status = 'expired'
   where o.id in (select x.id from app.wa_outbox x
                   where x.status = 'queued' and x.expires_at <= v_now for update skip locked);
  update app.wa_outbox o set status = 'skipped', last_code = 'disabled'
   where o.id in (select x.id from app.wa_outbox x
                   where x.status = 'queued'
                     and not exists (select 1 from app.wa_reminder_prefs p
                                      join app.wa_links l on l.user_id = p.user_id
                                     where p.user_id = x.user_id
                                       and ((x.kind = 'bills' and p.bills_enabled)
                                         or (x.kind = 'nudge' and p.nudge_enabled)))
                     for update skip locked);
  select o.id into v_id from app.wa_outbox o
   where o.status = 'queued' and o.send_after <= v_now and o.expires_at > v_now
   order by o.send_after, o.id
   limit 1
     for update skip locked;
  if v_id is not null then
    return query
    update app.wa_outbox o set status = 'sending', attempts = o.attempts + 1, claimed_at = v_now
     where o.id = v_id
    returning o.id, o.user_id, o.kind, o.for_date;
  end if;
  perform pg_catalog.set_config('app.wa_outbox', '', true);
end $$;

create function api.wa_outbox_finish(p_id uuid, p_status text, p_code text default null) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_uid   uuid := private.require_user();
  v_now   timestamptz := app.now();
  v_row   app.wa_outbox;
  v_next  timestamptz;
  v_state text := p_status;
begin
  perform private.require_read_committed();
  if p_id is null or p_status is null or p_status not in ('sent', 'skipped', 'failed', 'unknown') then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'status';
  end if;
  if p_code is not null and p_code !~ '^[a-z0-9_]{1,40}$' then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'code';
  end if;
  select * into v_row from app.wa_outbox o where o.id = p_id and o.user_id = v_uid for update;
  if v_row.id is null then
    raise exception using errcode = 'DK404', message = 'not_found';
  end if;
  if v_row.status <> 'sending' then
    raise exception using errcode = 'DK422', message = 'not_sending';
  end if;
  if p_status = 'failed' then
    v_next := v_now + case v_row.attempts when 1 then interval '5 minutes'
                                          when 2 then interval '15 minutes'
                                          when 3 then interval '60 minutes' end;
    if v_next is not null and v_next < v_row.expires_at then
      v_state := 'queued';
      update app.wa_outbox o set status = 'queued', send_after = v_next, last_code = p_code,
             claimed_at = null where o.id = v_row.id;
      return v_state;
    end if;
  end if;
  update app.wa_outbox o set status = v_state, last_code = p_code where o.id = v_row.id;
  return v_state;
end $$;

-- Galat bila ada baris macet: sedang dikirim lebih dari 2 menit, atau menunggu lebih dari 15 menit
-- sesudah waktunya padahal belum kedaluwarsa (pengirim tidak jalan).
create function jobs.wa_outbox_check() returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_now timestamptz := app.now();
  v_n   int;
begin
  if coalesce((select s.value from app.settings s where s.key = 'wa_reminders'), 'on') = 'off' then
    return 0;
  end if;
  select count(*) into v_n from app.wa_outbox o
   where (o.status = 'sending' and o.claimed_at < v_now - interval '2 minutes')
      or (o.status = 'queued' and o.expires_at > v_now and o.send_after < v_now - interval '15 minutes');
  if v_n > 0 then
    raise exception using errcode = 'DK500', message = 'wa_outbox_stuck', detail = v_n::text;
  end if;
  return 0;
end $$;

grant execute on function jobs.wa_enqueue_reminders(text), jobs.wa_outbox_check() to dompetku_worker;

-- ===== Fungsi lama, tanda tangan sama =====
-- Putuskan nomor: pengingat mati dan pesan yang menunggu dibatalkan.
create or replace function api.wa_unlink(p_via text default 'app') returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_user();
  v_n   int;
begin
  if p_via is null or p_via not in ('app', 'password_reset', 'session_revoked') then
    raise exception using errcode = 'DK422', message = 'invalid_via';
  end if;
  delete from app.wa_link_codes c where c.user_id = v_uid;
  delete from app.wa_links l where l.user_id = v_uid;
  get diagnostics v_n = row_count;
  update app.wa_reminder_prefs p set bills_enabled = false, nudge_enabled = false, updated_at = app.now()
   where p.user_id = v_uid and (p.bills_enabled or p.nudge_enabled);
  update app.wa_outbox o set status = 'skipped', last_code = 'unlinked'
   where o.user_id = v_uid and o.status = 'queued';
  if v_n > 0 then
    perform private.wa_audit(v_uid, 'wa_unlinked', p_via);
  end if;
end $$;

-- Konfirmasi kode: nomor yang berganti mematikan pengingat (nomor sama, tetap).
create or replace function api.wa_confirm_link(p_code text, p_phone text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_code text := pg_catalog.upper(pg_catalog.btrim(p_code));
  v_hash text;
  v_uid  uuid;
  v_old  text;
begin
  perform private.require_read_committed();
  if v_code is null or v_code !~ '^[0-9A-Z]{6}$'
     or p_phone is null or p_phone !~ '^\+[1-9][0-9]{7,14}$' then
    return null;
  end if;
  v_hash := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(v_code, 'UTF8')), 'hex');
  perform pg_catalog.set_config('app.wa_code_hash', v_hash, true);
  perform pg_catalog.set_config('app.wa_phone', p_phone, true);
  perform pg_catalog.set_config('app.wa_user_id', '', true);
  select c.user_id into v_uid from app.wa_link_codes c
   where c.code_hash = v_hash and c.expires_at > app.now() for update;
  if v_uid is not null
     and not exists (select 1 from app.wa_links l where l.phone_e164 = p_phone and l.user_id <> v_uid) then
    perform pg_catalog.set_config('app.wa_user_id', v_uid::text, true);
    begin
      select l.phone_e164 into v_old from app.wa_links l where l.user_id = v_uid;
      insert into app.wa_links (user_id, phone_e164, verified_at)
      values (v_uid, p_phone, app.now())
      on conflict (user_id) do update set phone_e164 = excluded.phone_e164, verified_at = excluded.verified_at;
      delete from app.wa_link_codes c where c.user_id = v_uid;
      if v_old is not null and v_old <> p_phone then
        update app.wa_reminder_prefs p set bills_enabled = false, nudge_enabled = false, updated_at = app.now()
         where p.user_id = v_uid and (p.bills_enabled or p.nudge_enabled);
        update app.wa_outbox o set status = 'skipped', last_code = 'unlinked'
         where o.user_id = v_uid and o.status = 'queued';
      end if;
      perform private.wa_audit(v_uid, 'wa_linked', 'whatsapp');
    exception when unique_violation then
      v_uid := null;  -- nomor diambil user lain secara bersamaan
    end;
  else
    v_uid := null;
  end if;
  perform pg_catalog.set_config('app.wa_code_hash', '', true);
  perform pg_catalog.set_config('app.wa_phone', '', true);
  perform pg_catalog.set_config('app.wa_user_id', '', true);
  return v_uid;
end $$;

create or replace function api.request_account_deletion() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid   uuid := private.require_user();
  v_row   app.account_closures;
begin
  if private.is_owner_account(v_uid) then
    raise exception using errcode = 'DK422', message = 'owner_cannot_delete';
  end if;
  select * into v_row from app.account_closures c where c.user_id = v_uid for update;
  if found and v_row.cancelled_at is null then
    if v_row.anonymized_at is not null then
      raise exception using errcode = 'DK404', message = 'not_found';
    end if;
    return jsonb_build_object('status', 'pending', 'purge_after', v_row.purge_after);
  end if;
  delete from app.account_closures c where c.user_id = v_uid;
  insert into app.account_closures (user_id, requested_at, purge_after)
  values (v_uid, app.now(), app.now() + interval '30 days')
  returning * into v_row;
  delete from app.wa_link_codes c where c.user_id = v_uid;
  delete from app.wa_links l where l.user_id = v_uid;
  update app.wa_reminder_prefs p set bills_enabled = false, nudge_enabled = false, updated_at = app.now()
   where p.user_id = v_uid and (p.bills_enabled or p.nudge_enabled);
  update app.wa_outbox o set status = 'skipped', last_code = 'unlinked'
   where o.user_id = v_uid and o.status = 'queued';
  perform private.closure_audit(v_uid, 'account_deletion_requested');
  return jsonb_build_object('status', 'pending', 'purge_after', v_row.purge_after);
end $$;

create or replace function jobs.purge_closed_accounts() returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_c   record;
  v_n   int := 0;
  v_sp  uuid;
begin
  perform private.require_read_committed();
  for v_c in
    select c.user_id from app.account_closures c
     where c.cancelled_at is null and c.anonymized_at is null and c.purge_after <= app.now()
     order by c.user_id
       for update
  loop
    select s.id into v_sp from app.spaces s where s.kind = 'personal' and s.owner_user_id = v_c.user_id;
    if v_sp is not null then
      perform private.purge_personal_space(v_sp);
    end if;
    delete from app.wa_link_codes where user_id = v_c.user_id;
    delete from app.wa_links where user_id = v_c.user_id;
    delete from app.wa_messages where user_id = v_c.user_id;
    delete from app.wa_outbox where user_id = v_c.user_id;
    delete from app.wa_reminder_prefs where user_id = v_c.user_id;
    delete from app.user_settings where user_id = v_c.user_id;
    delete from app.product_events where user_id = v_c.user_id;
    delete from app.idempotency_keys where user_id = v_c.user_id;
    delete from auth.session where "userId" = v_c.user_id;
    delete from auth.account where "userId" = v_c.user_id;
    delete from auth.passkey where "userId" = v_c.user_id;
    delete from auth."twoFactor" where "userId" = v_c.user_id;
    delete from auth.recovery_codes where user_id = v_c.user_id;
    update app.profiles set display_name = 'Pengguna terhapus', initial = '?', payday_day = null,
           updated_at = app.now()
     where user_id = v_c.user_id;
    perform pg_catalog.set_config('dompetku.purge', 'on', true);
    update auth."user"
       set name = 'Pengguna terhapus',
           email = 'hapus-' || v_c.user_id::text || '@dompetku.invalid',
           image = null, "emailVerified" = false, "updatedAt" = app.now()
     where id = v_c.user_id;
    perform pg_catalog.set_config('dompetku.purge', 'off', true);
    update app.account_closures set anonymized_at = app.now() where user_id = v_c.user_id;
    perform private.closure_audit(v_c.user_id, 'account_closed');
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

-- Pesan WA 14 hari (0128); antrean pengingat 30 hari sesudah tanggalnya. Hasil = jumlah pesan WA.
create or replace function jobs.purge_wa_messages() returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_n int;
begin
  delete from app.wa_messages m where m.created_at < app.now() - interval '14 days';
  get diagnostics v_n = row_count;
  delete from app.wa_outbox o where o.for_date < app.today() - 30;
  return v_n;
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

-- Kembalikan lima fungsi lama (isi 0123, 0128, 0155).
create or replace function api.wa_unlink(p_via text default 'app') returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_user();
  v_n   int;
begin
  if p_via is null or p_via not in ('app', 'password_reset', 'session_revoked') then
    raise exception using errcode = 'DK422', message = 'invalid_via';
  end if;
  delete from app.wa_link_codes c where c.user_id = v_uid;
  delete from app.wa_links l where l.user_id = v_uid;
  get diagnostics v_n = row_count;
  if v_n > 0 then
    perform private.wa_audit(v_uid, 'wa_unlinked', p_via);
  end if;
end $$;

create or replace function api.wa_confirm_link(p_code text, p_phone text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_code text := pg_catalog.upper(pg_catalog.btrim(p_code));
  v_hash text;
  v_uid  uuid;
begin
  perform private.require_read_committed();
  if v_code is null or v_code !~ '^[0-9A-Z]{6}$'
     or p_phone is null or p_phone !~ '^\+[1-9][0-9]{7,14}$' then
    return null;
  end if;
  v_hash := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(v_code, 'UTF8')), 'hex');
  perform pg_catalog.set_config('app.wa_code_hash', v_hash, true);
  perform pg_catalog.set_config('app.wa_phone', p_phone, true);
  perform pg_catalog.set_config('app.wa_user_id', '', true);
  select c.user_id into v_uid from app.wa_link_codes c
   where c.code_hash = v_hash and c.expires_at > app.now() for update;
  if v_uid is not null
     and not exists (select 1 from app.wa_links l where l.phone_e164 = p_phone and l.user_id <> v_uid) then
    perform pg_catalog.set_config('app.wa_user_id', v_uid::text, true);
    begin
      insert into app.wa_links (user_id, phone_e164, verified_at)
      values (v_uid, p_phone, app.now())
      on conflict (user_id) do update set phone_e164 = excluded.phone_e164, verified_at = excluded.verified_at;
      delete from app.wa_link_codes c where c.user_id = v_uid;
      perform private.wa_audit(v_uid, 'wa_linked', 'whatsapp');
    exception when unique_violation then
      v_uid := null;  -- nomor diambil user lain secara bersamaan
    end;
  else
    v_uid := null;
  end if;
  perform pg_catalog.set_config('app.wa_code_hash', '', true);
  perform pg_catalog.set_config('app.wa_phone', '', true);
  perform pg_catalog.set_config('app.wa_user_id', '', true);
  return v_uid;
end $$;

create or replace function api.request_account_deletion() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid   uuid := private.require_user();
  v_row   app.account_closures;
begin
  if private.is_owner_account(v_uid) then
    raise exception using errcode = 'DK422', message = 'owner_cannot_delete';
  end if;
  select * into v_row from app.account_closures c where c.user_id = v_uid for update;
  if found and v_row.cancelled_at is null then
    if v_row.anonymized_at is not null then
      raise exception using errcode = 'DK404', message = 'not_found';
    end if;
    return jsonb_build_object('status', 'pending', 'purge_after', v_row.purge_after);
  end if;
  delete from app.account_closures c where c.user_id = v_uid;
  insert into app.account_closures (user_id, requested_at, purge_after)
  values (v_uid, app.now(), app.now() + interval '30 days')
  returning * into v_row;
  delete from app.wa_link_codes c where c.user_id = v_uid;
  delete from app.wa_links l where l.user_id = v_uid;
  perform private.closure_audit(v_uid, 'account_deletion_requested');
  return jsonb_build_object('status', 'pending', 'purge_after', v_row.purge_after);
end $$;

create or replace function jobs.purge_closed_accounts() returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_c   record;
  v_n   int := 0;
  v_sp  uuid;
begin
  perform private.require_read_committed();
  for v_c in
    select c.user_id from app.account_closures c
     where c.cancelled_at is null and c.anonymized_at is null and c.purge_after <= app.now()
     order by c.user_id
       for update
  loop
    select s.id into v_sp from app.spaces s where s.kind = 'personal' and s.owner_user_id = v_c.user_id;
    if v_sp is not null then
      perform private.purge_personal_space(v_sp);
    end if;
    delete from app.wa_link_codes where user_id = v_c.user_id;
    delete from app.wa_links where user_id = v_c.user_id;
    delete from app.wa_messages where user_id = v_c.user_id;
    delete from app.user_settings where user_id = v_c.user_id;
    delete from app.product_events where user_id = v_c.user_id;
    delete from app.idempotency_keys where user_id = v_c.user_id;
    delete from auth.session where "userId" = v_c.user_id;
    delete from auth.account where "userId" = v_c.user_id;
    delete from auth.passkey where "userId" = v_c.user_id;
    delete from auth."twoFactor" where "userId" = v_c.user_id;
    delete from auth.recovery_codes where user_id = v_c.user_id;
    update app.profiles set display_name = 'Pengguna terhapus', initial = '?', payday_day = null,
           updated_at = app.now()
     where user_id = v_c.user_id;
    perform pg_catalog.set_config('dompetku.purge', 'on', true);
    update auth."user"
       set name = 'Pengguna terhapus',
           email = 'hapus-' || v_c.user_id::text || '@dompetku.invalid',
           image = null, "emailVerified" = false, "updatedAt" = app.now()
     where id = v_c.user_id;
    perform pg_catalog.set_config('dompetku.purge', 'off', true);
    update app.account_closures set anonymized_at = app.now() where user_id = v_c.user_id;
    perform private.closure_audit(v_c.user_id, 'account_closed');
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

create or replace function jobs.purge_wa_messages() returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_n int;
begin
  delete from app.wa_messages m where m.created_at < app.now() - interval '14 days';
  get diagnostics v_n = row_count;
  return v_n;
end $$;

drop function jobs.wa_outbox_check();
drop function jobs.wa_enqueue_reminders(text);
drop function api.wa_outbox_finish(uuid, text, text);
drop function api.wa_outbox_claim();
drop function api.wa_reminder_bills();
drop function api.update_wa_reminder_prefs(boolean, boolean, boolean);
drop function api.get_wa_reminder_prefs();
drop policy claim_read on app.wa_links;
drop table app.wa_outbox;
drop table app.wa_reminder_prefs;
