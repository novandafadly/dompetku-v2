-- migrate:up
-- Pengingat pintar (Issue #138): pengingat tagihan H-1 di aplikasi, aturan kanal & privasi lintas
-- kanal, pemisahan penjadwalan (worker) dari pengiriman/tampilan, idempotensi per (penerima, kejadian,
-- kanal), pengecualian anggota keluar & tutup akun, serta metrik non-PII tanpa isi pesan atau nominal.
--
-- Kompatibilitas mundur:
-- - Seluruh tabel dan fungsi pengingat WhatsApp lama (0163: app.wa_reminder_prefs, app.wa_outbox,
--   api.get_wa_reminder_prefs, api.update_wa_reminder_prefs, api.wa_reminder_bills,
--   jobs.wa_enqueue_reminders, api.wa_outbox_claim, api.wa_outbox_finish) dibiarkan utuh sehingga
--   pengguna WA lama berperilaku 100% sama.
-- - Kanal luar baru (email, web_push) terpisah, nonaktif secara bawaan, wajib persetujuan eksplisit
--   per kanal, dan menyembunyikan detail sensitif secara bawaan. OpenWA ('wa') ditolak di jalur ini.
-- - Tidak ada teks pesan, nama tagihan, catatan, atau nominal disimpan di antrean maupun metrik.

-- ===== 1. Tabel preferensi, persetujuan kanal, antrean pengiriman, dan metrik harian =====

create table app.reminder_prefs (
  user_id         uuid primary key references auth."user" (id) on delete restrict,
  timezone        text not null default 'Asia/Jakarta'
                    check (timezone in ('Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura')),
  quiet_start     time not null default time '21:00',
  quiet_end       time not null default time '08:00',
  max_per_day     smallint not null default 10 check (max_per_day between 1 and 20),
  show_amounts    boolean not null default true,
  in_app_bills_h1 boolean not null default true,
  updated_at      timestamptz not null default now(),
  check (quiet_start <> quiet_end)
);

create table app.reminder_channel_prefs (
  user_id                uuid not null references auth."user" (id) on delete restrict,
  channel                text not null check (channel in ('email', 'web_push')),
  enabled                boolean not null default false,
  show_sensitive_details boolean not null default false,
  consented_at           timestamptz,
  revoked_at             timestamptz,
  updated_at             timestamptz not null default now(),
  primary key (user_id, channel),
  check (not enabled or consented_at is not null)
);

create table app.reminder_deliveries (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth."user" (id) on delete restrict,
  space_id      uuid not null references app.spaces (id) on delete restrict,
  channel       text not null check (channel in ('in_app', 'email', 'web_push')),
  kind          text not null check (kind in ('bill_h1')),
  bill_id       uuid not null,
  occurrence_id uuid not null,
  due_on        date not null,
  local_date    date not null,
  deliver_after timestamptz not null,
  expires_at    timestamptz not null,
  status        text not null default 'queued'
                  check (status in ('queued', 'sending', 'delivered', 'skipped', 'failed', 'expired', 'unknown')),
  attempts      smallint not null default 0 check (attempts >= 0),
  last_code     text check (last_code is null or last_code ~ '^[a-z0-9_]{1,40}$'),
  claimed_at    timestamptz,
  delivered_at  timestamptz,
  dismissed_at  timestamptz,
  created_at    timestamptz not null default now(),
  -- Satu pengingat per (penerima, kanal, jenis, tagihan, tanggal): update_bill membuat ulang kemunculan
  -- (occurrence_id berganti), jadi kunci kejadian memakai bill_id + due_on; occurrence_id hanya penunjuk terbaru.
  unique (user_id, channel, kind, bill_id, due_on)
);

create index reminder_deliveries_due_idx
  on app.reminder_deliveries (channel, deliver_after, id)
  where status = 'queued';
create index reminder_deliveries_user_active_idx
  on app.reminder_deliveries (user_id, channel, local_date)
  where status in ('queued', 'sending', 'delivered');
create index reminder_deliveries_space_idx
  on app.reminder_deliveries (space_id);

-- Metrik agregat harian tanpa user_id, tanpa isi pesan, tanpa nominal.
create table app.reminder_metrics_daily (
  metric_date date not null,
  channel     text not null check (channel in ('in_app', 'wa', 'email', 'web_push')),
  kind        text not null check (kind in ('bill_h1', 'channel_pref')),
  outcome     text not null
                check (outcome in ('sent', 'failed', 'disabled', 'skipped_quiet_hours', 'skipped_freq_cap', 'skipped_stale')),
  total       bigint not null default 0 check (total >= 0),
  primary key (metric_date, channel, kind, outcome)
);

-- ===== 2. RLS & Hak Tabel =====

alter table app.reminder_prefs enable row level security;
alter table app.reminder_prefs force row level security;
alter table app.reminder_channel_prefs enable row level security;
alter table app.reminder_channel_prefs force row level security;
alter table app.reminder_deliveries enable row level security;
alter table app.reminder_deliveries force row level security;
alter table app.reminder_metrics_daily enable row level security;
alter table app.reminder_metrics_daily force row level security;

create policy own_read on app.reminder_prefs for select to dompetku_web
  using (user_id = app.current_user_id());
create policy own_write on app.reminder_prefs for all to dompetku_api
  using (user_id = app.current_user_id())
  with check (user_id = app.current_user_id());

create policy own_read on app.reminder_channel_prefs for select to dompetku_web
  using (user_id = app.current_user_id());
create policy own_write on app.reminder_channel_prefs for all to dompetku_api
  using (user_id = app.current_user_id())
  with check (user_id = app.current_user_id());
create policy claim_read on app.reminder_channel_prefs for select to dompetku_api
  using (pg_catalog.current_setting('app.reminder_claim', true) = 'on');

create policy own_read on app.reminder_deliveries for select to dompetku_web
  using (user_id = app.current_user_id());
create policy own_write on app.reminder_deliveries for all to dompetku_api
  using (user_id = app.current_user_id())
  with check (user_id = app.current_user_id());
create policy claim_read on app.reminder_deliveries for select to dompetku_api
  using (pg_catalog.current_setting('app.reminder_claim', true) = 'on');
create policy claim_update on app.reminder_deliveries for update to dompetku_api
  using (pg_catalog.current_setting('app.reminder_claim', true) = 'on')
  with check (pg_catalog.current_setting('app.reminder_claim', true) = 'on');

create policy auditor_read on app.reminder_metrics_daily for select to dompetku_auditor
  using (true);

revoke all on app.reminder_prefs, app.reminder_channel_prefs,
              app.reminder_deliveries, app.reminder_metrics_daily from public;
grant select on app.reminder_prefs, app.reminder_channel_prefs, app.reminder_deliveries to dompetku_web;
grant select, insert, update on app.reminder_prefs, app.reminder_channel_prefs to dompetku_api;
grant select, update on app.reminder_deliveries to dompetku_api;
grant select on app.reminder_metrics_daily to dompetku_auditor;

-- ===== 3. Helper internal =====

-- Menghitung waktu kirim aktif berikutnya di luar jam tenang berdasarkan zona waktu pengguna.
-- Mendukung jam tenang melewati tengah malam (mis. 21:00..08:00) maupun di hari sama (mis. 12:00..14:00).
create function private.next_active_window(
  p_now         timestamptz,
  p_tz          text,
  p_quiet_start time,
  p_quiet_end   time
) returns timestamptz
language plpgsql stable set search_path = '' as $$
declare
  v_local timestamp := p_now at time zone p_tz;
  v_date  date      := v_local::date;
  v_time  time      := v_local::time;
begin
  if p_quiet_start > p_quiet_end then
    if v_time >= p_quiet_start then
      return ((v_date + 1) + p_quiet_end) at time zone p_tz;
    elsif v_time < p_quiet_end then
      return (v_date + p_quiet_end) at time zone p_tz;
    end if;
    return p_now;
  else
    if v_time >= p_quiet_start and v_time < p_quiet_end then
      return (v_date + p_quiet_end) at time zone p_tz;
    end if;
    return p_now;
  end if;
end $$;
revoke all on function private.next_active_window(timestamptz, text, time, time) from public;
grant execute on function private.next_active_window(timestamptz, text, time, time) to dompetku_api;

-- Menambah counter metrik harian tanpa PII; dipanggil oleh fungsi api.* (dompetku_api) dan jobs.* (owner).
create function private.bump_reminder_metric(
  p_date    date,
  p_channel text,
  p_kind    text,
  p_outcome text,
  p_delta   bigint default 1
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_delta is null or p_delta <= 0 then
    return;
  end if;
  insert into app.reminder_metrics_daily (metric_date, channel, kind, outcome, total)
  values (p_date, p_channel, p_kind, p_outcome, p_delta)
  on conflict (metric_date, channel, kind, outcome)
  do update set total = app.reminder_metrics_daily.total + excluded.total;
end $$;
revoke all on function private.bump_reminder_metric(date, text, text, text, bigint) from public;
grant execute on function private.bump_reminder_metric(date, text, text, text, bigint) to dompetku_api;

-- ===== 4. API Preferensi, Kanal, dan Kotak Pengingat Aplikasi =====

create function api.get_reminder_prefs()
returns table (
  timezone        text,
  quiet_start     time,
  quiet_end       time,
  max_per_day     smallint,
  show_amounts    boolean,
  in_app_bills_h1 boolean,
  channels        jsonb
)
language plpgsql stable set search_path = '' as $$
declare
  v_uid uuid := app.current_user_id();
begin
  if v_uid is null then
    raise exception using errcode = 'DK401', message = 'unauthenticated';
  end if;
  return query
  select coalesce(p.timezone, 'Asia/Jakarta'),
         coalesce(p.quiet_start, time '21:00'),
         coalesce(p.quiet_end, time '08:00'),
         coalesce(p.max_per_day, 10::smallint),
         coalesce(p.show_amounts, true),
         coalesce(p.in_app_bills_h1, true),
         jsonb_build_object(
           'email', coalesce(
             (select jsonb_build_object(
                       'enabled', c.enabled,
                       'show_sensitive_details', c.show_sensitive_details,
                       'consented_at', c.consented_at,
                       'revoked_at', c.revoked_at)
                from app.reminder_channel_prefs c
               where c.user_id = v_uid and c.channel = 'email'),
             jsonb_build_object('enabled', false, 'show_sensitive_details', false, 'consented_at', null, 'revoked_at', null)),
           'web_push', coalesce(
             (select jsonb_build_object(
                       'enabled', c.enabled,
                       'show_sensitive_details', c.show_sensitive_details,
                       'consented_at', c.consented_at,
                       'revoked_at', c.revoked_at)
                from app.reminder_channel_prefs c
               where c.user_id = v_uid and c.channel = 'web_push'),
             jsonb_build_object('enabled', false, 'show_sensitive_details', false, 'consented_at', null, 'revoked_at', null))
         )
    from (select 1) x
    left join app.reminder_prefs p on p.user_id = v_uid;
end $$;
revoke all on function api.get_reminder_prefs() from public;
grant execute on function api.get_reminder_prefs() to dompetku_web;

create function api.update_reminder_prefs(
  p_timezone        text    default null,
  p_quiet_start     time    default null,
  p_quiet_end       time    default null,
  p_max_per_day     int     default null,
  p_show_amounts    boolean default null,
  p_in_app_bills_h1 boolean default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid        uuid := private.require_user();
  v_now        timestamptz := app.now();
  v_cur        app.reminder_prefs;
  v_prev_inapp boolean := true;
  v_tz         text;
  v_qs         time;
  v_qe         time;
  v_max        smallint;
  v_amt        boolean;
  v_inapp      boolean;
  v_row        app.reminder_prefs;
begin
  if p_timezone is not null and p_timezone not in ('Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura') then
    raise exception using errcode = 'DK422', message = 'invalid_timezone';
  end if;
  if p_max_per_day is not null and (p_max_per_day < 1 or p_max_per_day > 20) then
    raise exception using errcode = 'DK422', message = 'invalid_max_per_day';
  end if;

  select * into v_cur from app.reminder_prefs p where p.user_id = v_uid for update;
  if found then
    v_prev_inapp := v_cur.in_app_bills_h1;
  end if;

  v_tz    := coalesce(p_timezone, v_cur.timezone, 'Asia/Jakarta');
  v_qs    := coalesce(p_quiet_start, v_cur.quiet_start, time '21:00');
  v_qe    := coalesce(p_quiet_end, v_cur.quiet_end, time '08:00');
  v_max   := coalesce(p_max_per_day::smallint, v_cur.max_per_day, 10::smallint);
  v_amt   := coalesce(p_show_amounts, v_cur.show_amounts, true);
  v_inapp := coalesce(p_in_app_bills_h1, v_cur.in_app_bills_h1, true);

  if v_qs = v_qe then
    raise exception using errcode = 'DK422', message = 'invalid_quiet_hours';
  end if;

  insert into app.reminder_prefs as p
    (user_id, timezone, quiet_start, quiet_end, max_per_day, show_amounts, in_app_bills_h1, updated_at)
  values
    (v_uid, v_tz, v_qs, v_qe, v_max, v_amt, v_inapp, v_now)
  on conflict (user_id) do update
     set timezone        = excluded.timezone,
         quiet_start     = excluded.quiet_start,
         quiet_end       = excluded.quiet_end,
         max_per_day     = excluded.max_per_day,
         show_amounts    = excluded.show_amounts,
         in_app_bills_h1 = excluded.in_app_bills_h1,
         updated_at      = v_now
  returning * into v_row;

  if v_prev_inapp and not v_row.in_app_bills_h1 then
    update app.reminder_deliveries d
       set status = 'skipped', last_code = 'disabled'
     where d.user_id = v_uid and d.channel = 'in_app' and d.status = 'queued';
    perform private.bump_reminder_metric((v_now at time zone v_row.timezone)::date, 'in_app', 'channel_pref', 'disabled', 1);
  end if;

  return jsonb_build_object(
    'timezone', v_row.timezone,
    'quiet_start', pg_catalog.to_char(v_row.quiet_start, 'HH24:MI'),
    'quiet_end', pg_catalog.to_char(v_row.quiet_end, 'HH24:MI'),
    'max_per_day', v_row.max_per_day,
    'show_amounts', v_row.show_amounts,
    'in_app_bills_h1', v_row.in_app_bills_h1
  );
end $$;
revoke all on function api.update_reminder_prefs(text, time, time, int, boolean, boolean) from public;
grant execute on function api.update_reminder_prefs(text, time, time, int, boolean, boolean) to dompetku_web;

create function api.update_reminder_channel_pref(
  p_channel                text,
  p_enabled                boolean default null,
  p_show_sensitive_details boolean default null,
  p_consent                boolean default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid     uuid := private.require_user();
  v_now     timestamptz := app.now();
  v_cur     app.reminder_channel_prefs;
  v_prev_en boolean := false;
  v_en      boolean;
  v_sens    boolean;
  v_cons    timestamptz;
  v_rev     timestamptz;
  v_tz      text;
  v_row     app.reminder_channel_prefs;
begin
  -- OpenWA ('wa') sengaja tidak masuk daftar ini dan tidak dijual sebagai kanal resmi.
  if p_channel is null or p_channel not in ('email', 'web_push') then
    raise exception using errcode = 'DK422', message = 'invalid_channel';
  end if;

  select * into v_cur from app.reminder_channel_prefs c
   where c.user_id = v_uid and c.channel = p_channel for update;
  if found then
    v_prev_en := v_cur.enabled;
  end if;

  v_en   := coalesce(p_enabled, v_cur.enabled, false);
  -- Bawaan di luar aplikasi selalu menyembunyikan detail sensitif.
  v_sens := coalesce(p_show_sensitive_details, v_cur.show_sensitive_details, false);
  v_cons := v_cur.consented_at;
  v_rev  := v_cur.revoked_at;

  if v_en then
    if coalesce(p_consent, false) then
      v_cons := v_now;
      v_rev  := null;
    elsif v_cons is null or v_rev is not null then
      raise exception using errcode = 'DK422', message = 'consent_required';
    end if;
  elsif v_prev_en and not v_en then
    v_rev := v_now;
  end if;

  insert into app.reminder_channel_prefs as c
    (user_id, channel, enabled, show_sensitive_details, consented_at, revoked_at, updated_at)
  values
    (v_uid, p_channel, v_en, v_sens, v_cons, v_rev, v_now)
  on conflict (user_id, channel) do update
     set enabled                = excluded.enabled,
         show_sensitive_details = excluded.show_sensitive_details,
         consented_at           = excluded.consented_at,
         revoked_at             = excluded.revoked_at,
         updated_at             = v_now
  returning * into v_row;

  if v_prev_en and not v_row.enabled then
    update app.reminder_deliveries d
       set status = 'skipped', last_code = 'disabled'
     where d.user_id = v_uid and d.channel = p_channel and d.status = 'queued';
    select coalesce((select p.timezone from app.reminder_prefs p where p.user_id = v_uid), 'Asia/Jakarta') into v_tz;
    perform private.bump_reminder_metric((v_now at time zone v_tz)::date, p_channel, 'channel_pref', 'disabled', 1);
  end if;

  return jsonb_build_object(
    'channel', v_row.channel,
    'enabled', v_row.enabled,
    'show_sensitive_details', v_row.show_sensitive_details,
    'consented_at', v_row.consented_at,
    'revoked_at', v_row.revoked_at
  );
end $$;
revoke all on function api.update_reminder_channel_pref(text, boolean, boolean, boolean) from public;
grant execute on function api.update_reminder_channel_pref(text, boolean, boolean, boolean) to dompetku_web;

-- Membaca pengingat H-1 dalam aplikasi: join hidup ke app.bill_schedule dan app.my_space_ids()
-- sehingga tagihan yang baru lunas, dilewati, diarsipkan, atau dipindah tanggal langsung hilang.
create function api.list_in_app_reminders(p_space_id uuid default null)
returns table (
  delivery_id   uuid,
  space_id      uuid,
  space_kind    text,
  bill_id       uuid,
  occurrence_id uuid,
  name          text,
  amount        bigint,
  due_on        date,
  delivered_at  timestamptz,
  days_until    int
)
language plpgsql stable set search_path = '' as $$
declare
  v_uid   uuid := app.current_user_id();
  v_now   timestamptz := app.now();
  v_inapp boolean := true;
  v_amt   boolean := true;
  v_tz    text := 'Asia/Jakarta';
  v_mode  text := 'berdua';
begin
  if v_uid is null then
    raise exception using errcode = 'DK401', message = 'unauthenticated';
  end if;
  if p_space_id is not null then
    perform app.assert_member(p_space_id);
  end if;
  -- Akun dalam masa tenggang hapus atau sudah ditutup tidak menerima pengingat.
  if exists (select 1 from app.account_closures c where c.user_id = v_uid and c.cancelled_at is null) then
    return;
  end if;
  select coalesce(p.in_app_bills_h1, true), coalesce(p.show_amounts, true),
         coalesce(p.timezone, 'Asia/Jakarta')
    into v_inapp, v_amt, v_tz
    from (select 1) x
    left join app.reminder_prefs p on p.user_id = v_uid;
  if not v_inapp then
    return;
  end if;
  select coalesce((select u.space_mode from app.user_settings u where u.user_id = v_uid), 'berdua')
    into v_mode;

  -- Tagihan dicocokkan lewat bill_id + due_on (kunci kejadian), bukan occurrence_id: update_bill membuat
  -- ulang kemunculan terbuka. days_until = selisih hari kalender terhadap hari lokal pengguna.
  return query
  select d.id, d.space_id, sp.kind::text, d.bill_id, s.id,
         s.name,
         case when v_amt then s.amount else null::bigint end,
         s.due_on,
         d.delivered_at,
         (s.due_on - (v_now at time zone v_tz)::date)::int
    from app.reminder_deliveries d
    join app.spaces sp on sp.id = d.space_id and sp.id = any (app.my_space_ids())
    join app.bill_schedule s
      on s.bill_id = d.bill_id
     and s.space_id = d.space_id
     and s.due_on = d.due_on
   where d.user_id = v_uid
     and d.channel = 'in_app'
     and d.kind = 'bill_h1'
     and d.status = 'delivered'
     and d.dismissed_at is null
     and d.expires_at > v_now
     and not s.bill_archived
     and not s.posted
     and s.skipped_at is null
     and (v_mode <> 'sendiri' or sp.kind <> 'shared')
     and (p_space_id is null or d.space_id = p_space_id)
   order by s.due_on, s.name, d.id;
end $$;
revoke all on function api.list_in_app_reminders(uuid) from public;
grant execute on function api.list_in_app_reminders(uuid) to dompetku_web;

-- Jumlah pengingat yang tidak tampil karena batas harian (freq_cap) tetapi tagihannya masih terbuka
-- dan belum lewat jatuh tempo, supaya kartu Beranda tidak menyembunyikan tagihan tanpa tanda.
create function api.hidden_in_app_reminders(p_space_id uuid default null)
returns int
language plpgsql stable set search_path = '' as $$
declare
  v_uid   uuid := app.current_user_id();
  v_now   timestamptz := app.now();
  v_inapp boolean := true;
  v_tz    text := 'Asia/Jakarta';
  v_mode  text := 'berdua';
  v_n     int;
begin
  if v_uid is null then
    raise exception using errcode = 'DK401', message = 'unauthenticated';
  end if;
  if p_space_id is not null then
    perform app.assert_member(p_space_id);
  end if;
  if exists (select 1 from app.account_closures c where c.user_id = v_uid and c.cancelled_at is null) then
    return 0;
  end if;
  select coalesce(p.in_app_bills_h1, true), coalesce(p.timezone, 'Asia/Jakarta')
    into v_inapp, v_tz
    from (select 1) x
    left join app.reminder_prefs p on p.user_id = v_uid;
  if not v_inapp then
    return 0;
  end if;
  select coalesce((select u.space_mode from app.user_settings u where u.user_id = v_uid), 'berdua')
    into v_mode;
  select count(*)::int into v_n
    from app.reminder_deliveries d
    join app.spaces sp on sp.id = d.space_id and sp.id = any (app.my_space_ids())
    join app.bill_schedule s
      on s.bill_id = d.bill_id and s.space_id = d.space_id and s.due_on = d.due_on
   where d.user_id = v_uid
     and d.channel = 'in_app'
     and d.kind = 'bill_h1'
     and d.status = 'skipped'
     and d.last_code = 'freq_cap'
     and d.dismissed_at is null
     and d.due_on >= (v_now at time zone v_tz)::date
     and not s.bill_archived
     and not s.posted
     and s.skipped_at is null
     and (v_mode <> 'sendiri' or sp.kind <> 'shared')
     and (p_space_id is null or d.space_id = p_space_id);
  return v_n;
end $$;
revoke all on function api.hidden_in_app_reminders(uuid) from public;
grant execute on function api.hidden_in_app_reminders(uuid) to dompetku_web;

create function api.dismiss_in_app_reminder(p_delivery_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_user();
  v_now timestamptz := app.now();
  v_n   int;
begin
  if p_delivery_id is null then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'delivery_id';
  end if;
  update app.reminder_deliveries d
     set dismissed_at = v_now
   where d.id = p_delivery_id
     and d.user_id = v_uid
     and d.channel = 'in_app'
     and d.status = 'delivered'
     and d.dismissed_at is null;
  get diagnostics v_n = row_count;
  if v_n = 0 then
    raise exception using errcode = 'DK404', message = 'not_found';
  end if;
  return jsonb_build_object('delivery_id', p_delivery_id, 'dismissed_at', v_now);
end $$;
revoke all on function api.dismiss_in_app_reminder(uuid) from public;
grant execute on function api.dismiss_in_app_reminder(uuid) to dompetku_web;

-- ===== 5. Klaim & penutupan kanal luar (email / web_push; siap untuk pengirim kanal resmi) =====

create function api.reminder_claim(p_channel text, p_limit int default 50)
returns table (
  id            uuid,
  user_id       uuid,
  space_id      uuid,
  channel       text,
  kind          text,
  bill_id       uuid,
  occurrence_id uuid,
  due_on        date,
  attempts      smallint
)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_now timestamptz := app.now();
  v_lim int := greatest(1, least(coalesce(p_limit, 50), 100));
begin
  perform private.require_read_committed();
  if p_channel is null or p_channel not in ('email', 'web_push') then
    raise exception using errcode = 'DK422', message = 'invalid_channel';
  end if;
  if coalesce((select s.value from app.settings s where s.key = 'app_reminders'), 'on') = 'off' then
    return;
  end if;
  perform pg_catalog.set_config('app.reminder_claim', 'on', true);

  -- Baris sending macet > 2 menit ditandai unknown (tidak dikirim ulang agar tidak ganda).
  update app.reminder_deliveries d
     set status = 'unknown', last_code = 'stuck'
   where d.id in (select x.id from app.reminder_deliveries x
                   where x.channel = p_channel and x.status = 'sending'
                     and x.claimed_at < v_now - interval '2 minutes'
                     for update skip locked);
  -- Baris melewati batas kedaluwarsa.
  update app.reminder_deliveries d
     set status = 'expired', last_code = 'expired'
   where d.id in (select x.id from app.reminder_deliveries x
                   where x.channel = p_channel and x.status = 'queued' and x.expires_at <= v_now
                     for update skip locked);
  -- Baris milik pengguna yang sudah mematikan atau mencabut persetujuan kanal.
  update app.reminder_deliveries d
     set status = 'skipped', last_code = 'disabled'
   where d.id in (select x.id from app.reminder_deliveries x
                   where x.channel = p_channel and x.status = 'queued'
                     and not exists (select 1 from app.reminder_channel_prefs c
                                      where c.user_id = x.user_id and c.channel = p_channel
                                        and c.enabled and c.consented_at is not null)
                     for update skip locked);

  return query
  with picked as (
    select d.id from app.reminder_deliveries d
     where d.channel = p_channel and d.status = 'queued'
       and d.deliver_after <= v_now and d.expires_at > v_now
     order by d.deliver_after, d.id
     limit v_lim
       for update skip locked
  )
  update app.reminder_deliveries d
     set status = 'sending', attempts = d.attempts + 1, claimed_at = v_now
    from picked p
   where d.id = p.id
  returning d.id, d.user_id, d.space_id, d.channel, d.kind, d.bill_id, d.occurrence_id, d.due_on, d.attempts;

  perform pg_catalog.set_config('app.reminder_claim', '', true);
end $$;
revoke all on function api.reminder_claim(text, int) from public;
grant execute on function api.reminder_claim(text, int) to dompetku_web;

create function api.reminder_finish(p_id uuid, p_status text, p_code text default null) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_uid   uuid := private.require_user();
  v_now   timestamptz := app.now();
  v_row   app.reminder_deliveries;
  v_tz    text := 'Asia/Jakarta';
  v_qs    time := time '21:00';
  v_qe    time := time '08:00';
  v_next  timestamptz;
  v_state text := p_status;
begin
  perform private.require_read_committed();
  if p_id is null or p_status is null or p_status not in ('delivered', 'skipped', 'failed', 'unknown') then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'status';
  end if;
  if p_code is not null and p_code !~ '^[a-z0-9_]{1,40}$' then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'code';
  end if;

  select * into v_row from app.reminder_deliveries d
   where d.id = p_id and d.user_id = v_uid and d.status = 'sending' for update;
  if not found then
    raise exception using errcode = 'DK404', message = 'not_found';
  end if;

  select coalesce(p.timezone, 'Asia/Jakarta'),
         coalesce(p.quiet_start, time '21:00'),
         coalesce(p.quiet_end, time '08:00')
    into v_tz, v_qs, v_qe
    from (select 1) x
    left join app.reminder_prefs p on p.user_id = v_uid;

  if p_status = 'failed' and v_row.attempts < 3 then
    v_next := v_now + case v_row.attempts when 1 then interval '5 minutes' else interval '15 minutes' end;
    v_next := private.next_active_window(v_next, v_tz, v_qs, v_qe);
    if v_next < v_row.expires_at then
      update app.reminder_deliveries d
         set status = 'queued', deliver_after = v_next, last_code = p_code, claimed_at = null
       where d.id = p_id;
      return 'queued';
    end if;
    v_state := 'failed';
  end if;

  update app.reminder_deliveries d
     set status = v_state,
         last_code = p_code,
         delivered_at = case when v_state = 'delivered' then v_now else d.delivered_at end
   where d.id = p_id;

  if v_state = 'delivered' then
    perform private.bump_reminder_metric(v_row.local_date, v_row.channel, v_row.kind, 'sent', 1);
  elsif v_state = 'failed' then
    perform private.bump_reminder_metric(v_row.local_date, v_row.channel, v_row.kind, 'failed', 1);
  elsif v_state = 'skipped' then
    if p_code = 'quiet_hours' then
      perform private.bump_reminder_metric(v_row.local_date, v_row.channel, v_row.kind, 'skipped_quiet_hours', 1);
    elsif p_code = 'freq_cap' then
      perform private.bump_reminder_metric(v_row.local_date, v_row.channel, v_row.kind, 'skipped_freq_cap', 1);
    elsif coalesce(p_code, '') <> 'disabled' then
      perform private.bump_reminder_metric(v_row.local_date, v_row.channel, v_row.kind, 'skipped_stale', 1);
    end if;
  end if;

  return v_state;
end $$;
revoke all on function api.reminder_finish(uuid, text, text) from public;
grant execute on function api.reminder_finish(uuid, text, text) to dompetku_web;

-- ===== 6. Worker: penjadwalan terpisah dari pengiriman (terisolasi per pengguna/baris) =====

-- Tahap 1 (Penjadwalan): membuat kandidat pengingat tagihan H-1 di zona waktu lokal pengguna.
-- Tidak mengubah status menjadi delivered; pengiriman ditangani tahap 2 agar ada cek ulang sebelum kirim.
create function jobs.enqueue_bill_h1_reminders() returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_now         timestamptz := app.now();
  v_prev        text := pg_catalog.current_setting('app.user_id', true);
  v_u           record;
  v_sp          record;
  v_ch          text;
  v_tz          text;
  v_qs          time;
  v_qe          time;
  v_inapp       boolean;
  v_mode        text;
  v_local_today date;
  v_target_due  date;
  v_deliver     timestamptz;
  v_expires     timestamptz;
  v_channels    text[];
  v_n           int := 0;
  v_ins         int := 0;
begin
  perform private.require_read_committed();
  if coalesce((select s.value from app.settings s where s.key = 'app_reminders'), 'on') = 'off' then
    return 0;
  end if;

  for v_u in
    select pr.user_id
      from app.profiles pr
     where not exists (select 1 from app.account_closures c
                        where c.user_id = pr.user_id and c.cancelled_at is null)
     order by pr.user_id
  loop
    begin
      select coalesce(p.timezone, 'Asia/Jakarta'),
             coalesce(p.quiet_start, time '21:00'),
             coalesce(p.quiet_end, time '08:00'),
             coalesce(p.in_app_bills_h1, true)
        into v_tz, v_qs, v_qe, v_inapp
        from (select 1) x
        left join app.reminder_prefs p on p.user_id = v_u.user_id;

      v_channels := '{}';
      if v_inapp then
        v_channels := array_append(v_channels, 'in_app');
      end if;
      select v_channels || coalesce(array_agg(c.channel order by c.channel), '{}')
        into v_channels
        from app.reminder_channel_prefs c
       where c.user_id = v_u.user_id and c.enabled and c.consented_at is not null;

      if cardinality(v_channels) = 0 then
        continue;
      end if;

      v_local_today := (v_now at time zone v_tz)::date;
      v_target_due  := v_local_today + 1;
      v_deliver     := private.next_active_window(v_now, v_tz, v_qs, v_qe);
      -- Batas berlaku sampai akhir hari jatuh tempo di zona waktu lokal pengguna.
      v_expires     := ((v_target_due + 1)::timestamp) at time zone v_tz;

      if v_deliver >= v_expires then
        continue;
      end if;

      select coalesce((select u.space_mode from app.user_settings u where u.user_id = v_u.user_id), 'berdua')
        into v_mode;

      perform pg_catalog.set_config('app.user_id', v_u.user_id::text, true);

      for v_sp in
        select s.id, s.kind
          from app.spaces s
         where s.id = any (app.my_space_ids())
           and (v_mode <> 'sendiri' or s.kind <> 'shared')
         order by s.kind, s.id
      loop
        foreach v_ch in array v_channels loop
          insert into app.reminder_deliveries as d
            (user_id, space_id, channel, kind, bill_id, occurrence_id, due_on,
             local_date, deliver_after, expires_at, status, created_at)
          select v_u.user_id, v_sp.id, v_ch, 'bill_h1', b.bill_id, b.occurrence_id, b.due_on,
                 v_local_today, v_deliver, v_expires, 'queued', v_now
            from api.bills_due(v_sp.id, v_target_due) b
           where not b.posted
             and not b.skipped
             and b.due_on = v_target_due
           order by b.due_on, b.name, b.occurrence_id
          on conflict (user_id, channel, kind, bill_id, due_on) do update
             set occurrence_id = excluded.occurrence_id,
                 status        = case when d.status = 'skipped' and d.delivered_at is null
                                       and d.last_code is distinct from 'freq_cap'
                                      then 'queued' else d.status end,
                 last_code     = case when d.status = 'skipped' and d.delivered_at is null
                                       and d.last_code is distinct from 'freq_cap'
                                      then null else d.last_code end,
                 local_date    = case when d.status = 'skipped' and d.delivered_at is null
                                       and d.last_code is distinct from 'freq_cap'
                                      then excluded.local_date else d.local_date end,
                 deliver_after = case when d.status = 'skipped' and d.delivered_at is null
                                       and d.last_code is distinct from 'freq_cap'
                                      then excluded.deliver_after else d.deliver_after end,
                 expires_at    = case when d.status = 'skipped' and d.delivered_at is null
                                       and d.last_code is distinct from 'freq_cap'
                                      then excluded.expires_at else d.expires_at end
           where d.occurrence_id is distinct from excluded.occurrence_id
              or (d.status = 'skipped' and d.delivered_at is null
                  and d.last_code is distinct from 'freq_cap');
          get diagnostics v_ins = row_count;
          v_n := v_n + v_ins;
        end loop;
      end loop;
    exception when others then
      raise warning 'enqueue_bill_h1_failed sqlstate=%', sqlstate;
    end;
  end loop;

  perform pg_catalog.set_config('app.user_id', coalesce(v_prev, ''), true);
  return v_n;
end $$;
revoke all on function jobs.enqueue_bill_h1_reminders() from public;
grant execute on function jobs.enqueue_bill_h1_reminders() to dompetku_worker;

-- Tahap 2 (Pengiriman in_app): memeriksa ulang tagihan, keanggotaan ruang, penutupan akun,
-- jam tenang, preferensi berhenti, dan batas frekuensi tepat sebelum menandai delivered.
create function jobs.dispatch_in_app_reminders() returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_now         timestamptz := app.now();
  v_ids         uuid[];
  v_id          uuid;
  v_r           app.reminder_deliveries;
  v_tz          text;
  v_qs          time;
  v_qe          time;
  v_max         smallint;
  v_inapp       boolean;
  v_mode        text;
  v_local_today date;
  v_next        timestamptz;
  v_sent_today  int;
  v_bill        record;
  v_n           int := 0;
begin
  perform private.require_read_committed();
  if coalesce((select s.value from app.settings s where s.key = 'app_reminders'), 'on') = 'off' then
    return 0;
  end if;

  -- Bersihkan baris in_app yang melewati batas waktu.
  update app.reminder_deliveries d
     set status = 'expired', last_code = 'expired'
   where d.id in (select x.id from app.reminder_deliveries x
                   where x.channel = 'in_app' and x.status = 'queued' and x.expires_at <= v_now
                     for update skip locked);

  select coalesce(array_agg(d.id order by d.user_id, d.created_at, d.id), '{}')
    into v_ids
    from app.reminder_deliveries d
   where d.channel = 'in_app'
     and d.status = 'queued'
     and d.deliver_after <= v_now
     and d.expires_at > v_now;

  foreach v_id in array v_ids loop
    begin
      select * into v_r from app.reminder_deliveries d
       where d.id = v_id and d.status = 'queued' for update skip locked;
      if not found then
        continue;
      end if;

      -- 1. Penutupan akun
      if exists (select 1 from app.account_closures c where c.user_id = v_r.user_id and c.cancelled_at is null) then
        update app.reminder_deliveries set status = 'skipped', last_code = 'account_closing' where id = v_r.id;
        perform private.bump_reminder_metric(v_r.local_date, 'in_app', v_r.kind, 'skipped_stale', 1);
        continue;
      end if;

      select coalesce(p.timezone, 'Asia/Jakarta'),
             coalesce(p.quiet_start, time '21:00'),
             coalesce(p.quiet_end, time '08:00'),
             coalesce(p.max_per_day, 10::smallint),
             coalesce(p.in_app_bills_h1, true)
        into v_tz, v_qs, v_qe, v_max, v_inapp
        from (select 1) x
        left join app.reminder_prefs p on p.user_id = v_r.user_id;

      v_local_today := (v_now at time zone v_tz)::date;

      -- 2. Pilihan berhenti
      if not v_inapp then
        update app.reminder_deliveries set status = 'skipped', last_code = 'disabled' where id = v_r.id;
        continue;
      end if;

      -- 3. Jam tenang (periksa ulang bila pengguna baru mengubah jam tenang/zona waktu)
      v_next := private.next_active_window(v_now, v_tz, v_qs, v_qe);
      if v_next > v_now then
        if v_next >= v_r.expires_at then
          update app.reminder_deliveries set status = 'expired', last_code = 'quiet_hours' where id = v_r.id;
          perform private.bump_reminder_metric(v_local_today, 'in_app', v_r.kind, 'skipped_quiet_hours', 1);
        else
          update app.reminder_deliveries set deliver_after = v_next, last_code = 'quiet_hours' where id = v_r.id;
        end if;
        continue;
      end if;

      -- 4. Frekuensi maksimal per hari lokal
      select count(*) into v_sent_today
        from app.reminder_deliveries d
       where d.user_id = v_r.user_id
         and d.channel = 'in_app'
         and d.status = 'delivered'
         and d.local_date = v_local_today;
      if v_sent_today >= v_max then
        update app.reminder_deliveries set status = 'skipped', last_code = 'freq_cap' where id = v_r.id;
        perform private.bump_reminder_metric(v_local_today, 'in_app', v_r.kind, 'skipped_freq_cap', 1);
        continue;
      end if;

      -- 5. Hak keanggotaan ruang & mode ruang
      select coalesce((select u.space_mode from app.user_settings u where u.user_id = v_r.user_id), 'berdua')
        into v_mode;
      if not exists (
        select 1 from app.space_members m
        join app.spaces sp on sp.id = m.space_id
         where m.space_id = v_r.space_id
           and m.user_id = v_r.user_id
           and (sp.kind = 'personal' or v_mode <> 'sendiri')
      ) then
        update app.reminder_deliveries set status = 'skipped', last_code = 'not_member' where id = v_r.id;
        perform private.bump_reminder_metric(v_local_today, 'in_app', v_r.kind, 'skipped_stale', 1);
        continue;
      end if;

      -- 6. Cek ulang status tagihan: lunas, dilewati, dibatalkan/arsip, atau dipindah tanggal
      select s.id, s.bill_archived, s.posted, s.skipped_at, s.due_on
        into v_bill
        from app.bill_schedule s
       where s.bill_id = v_r.bill_id
         and s.due_on = v_r.due_on
         and s.space_id = v_r.space_id;

      if not found or v_bill.bill_archived or v_bill.due_on <> v_r.due_on then
        update app.reminder_deliveries set status = 'skipped', last_code = 'bill_cancelled_or_moved' where id = v_r.id;
        perform private.bump_reminder_metric(v_local_today, 'in_app', v_r.kind, 'skipped_stale', 1);
        continue;
      elsif v_bill.posted then
        update app.reminder_deliveries set status = 'skipped', last_code = 'bill_paid' where id = v_r.id;
        perform private.bump_reminder_metric(v_local_today, 'in_app', v_r.kind, 'skipped_stale', 1);
        continue;
      elsif v_bill.skipped_at is not null then
        update app.reminder_deliveries set status = 'skipped', last_code = 'bill_skipped' where id = v_r.id;
        perform private.bump_reminder_metric(v_local_today, 'in_app', v_r.kind, 'skipped_stale', 1);
        continue;
      end if;

      -- 7. Semua syarat sah: kirim ke kotak dalam aplikasi
      update app.reminder_deliveries
         set status = 'delivered',
             delivered_at = v_now,
             local_date = v_local_today,
             occurrence_id = v_bill.id,
             attempts = attempts + 1,
             last_code = null
       where id = v_r.id;
      perform private.bump_reminder_metric(v_local_today, 'in_app', v_r.kind, 'sent', 1);
      v_n := v_n + 1;
    exception when others then
      raise warning 'dispatch_in_app_failed sqlstate=%', sqlstate;
    end;
  end loop;

  return v_n;
end $$;
revoke all on function jobs.dispatch_in_app_reminders() from public;
grant execute on function jobs.dispatch_in_app_reminders() to dompetku_worker;

-- Retensi 30 hari untuk baris pengiriman; agregat harian non-PII tetap utuh.
create function jobs.purge_reminder_deliveries() returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_n int;
begin
  delete from app.reminder_deliveries d where d.local_date < app.today() - 30;
  get diagnostics v_n = row_count;
  return v_n;
end $$;
revoke all on function jobs.purge_reminder_deliveries() from public;
grant execute on function jobs.purge_reminder_deliveries() to dompetku_worker;

-- ===== 7. Siklus hidup akun: hapus akun membatalkan & membersihkan pengingat baru =====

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
  -- 0168: cabut kanal luar dan batalkan antrean tertunda. Pilihan in_app_bills_h1 dibiarkan: akun dalam
  -- masa tenggang sudah dikecualikan (account_closures) dan pembatalan tidak perlu menyalakannya lagi.
  update app.reminder_channel_prefs c set enabled = false, revoked_at = app.now(), updated_at = app.now()
   where c.user_id = v_uid and c.enabled;
  update app.reminder_deliveries d set status = 'skipped', last_code = 'account_closing'
   where d.user_id = v_uid and d.status = 'queued';
  perform private.closure_audit(v_uid, 'account_deletion_requested');
  return jsonb_build_object('status', 'pending', 'purge_after', v_row.purge_after);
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
    v_sp := null;
    begin
      select s.id into v_sp from app.spaces s where s.kind = 'personal' and s.owner_user_id = v_c.user_id;
      if v_sp is not null then
        perform private.purge_personal_space(v_sp);
      end if;
      -- 0164: porsi setoran Tujuan Bersama yang memuat orang ini berakhir (versi tidak dihapus, dicatat berakhir).
      update app.goal_share_plans p
         set ended_at = app.now(), ended_by = null, ended_reason = 'account_closed'
       where p.ended_at is null
         and exists (select 1 from app.goal_share_parts x where x.plan_id = p.id and x.user_id = v_c.user_id);
      delete from app.wa_link_codes where user_id = v_c.user_id;
      delete from app.wa_links where user_id = v_c.user_id;
      delete from app.wa_messages where user_id = v_c.user_id;
      delete from app.wa_outbox where user_id = v_c.user_id;
      delete from app.wa_reminder_prefs where user_id = v_c.user_id;
      delete from app.reminder_deliveries where user_id = v_c.user_id;
      delete from app.reminder_channel_prefs where user_id = v_c.user_id;
      delete from app.reminder_prefs where user_id = v_c.user_id;
      delete from app.user_settings where user_id = v_c.user_id;
      delete from app.product_events where user_id = v_c.user_id;
      delete from app.idempotency_keys where user_id = v_c.user_id;
      delete from app.ai_usage where user_id = v_c.user_id;
      delete from app.rate_hits where user_id = v_c.user_id;
      delete from app.price_refresh_requests where requested_by = v_c.user_id;
      -- Email undangan diganti SEBELUM auth."user" dianonimkan: email lamanya masih dibutuhkan untuk
      -- mencari undangan yang dicabut atau dikirim ulang (tanpa used_by).
      update app.invitations i
         set email = 'hapus-' || i.id::text || '@dompetku.invalid'
       where i.used_by = v_c.user_id
          or i.email = (select pg_catalog.lower(u.email) from auth."user" u where u.id = v_c.user_id);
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
      perform private.purge_dead_shared(v_c.user_id);
      -- Trigger bertunda (bentuk entri, penjaga aset) diperiksa di sini, bukan saat commit: galatnya
      -- harus membatalkan akun ini saja.
      set constraints all immediate;
      set constraints all deferred;
      v_n := v_n + 1;
    exception when others then
      raise warning 'purge_closed_account_failed sqlstate=%', sqlstate;
    end;
  end loop;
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

-- Kembalikan fungsi yang diperbarui ke definisi 0163 dan 0167 secara tepat.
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
    v_sp := null;
    begin
      select s.id into v_sp from app.spaces s where s.kind = 'personal' and s.owner_user_id = v_c.user_id;
      if v_sp is not null then
        perform private.purge_personal_space(v_sp);
      end if;
      -- 0164: porsi setoran Tujuan Bersama yang memuat orang ini berakhir (versi tidak dihapus, dicatat berakhir).
      update app.goal_share_plans p
         set ended_at = app.now(), ended_by = null, ended_reason = 'account_closed'
       where p.ended_at is null
         and exists (select 1 from app.goal_share_parts x where x.plan_id = p.id and x.user_id = v_c.user_id);
      delete from app.wa_link_codes where user_id = v_c.user_id;
      delete from app.wa_links where user_id = v_c.user_id;
      delete from app.wa_messages where user_id = v_c.user_id;
      delete from app.wa_outbox where user_id = v_c.user_id;
      delete from app.wa_reminder_prefs where user_id = v_c.user_id;
      delete from app.user_settings where user_id = v_c.user_id;
      delete from app.product_events where user_id = v_c.user_id;
      delete from app.idempotency_keys where user_id = v_c.user_id;
      delete from app.ai_usage where user_id = v_c.user_id;
      delete from app.rate_hits where user_id = v_c.user_id;
      delete from app.price_refresh_requests where requested_by = v_c.user_id;
      -- Email undangan diganti SEBELUM auth."user" dianonimkan: email lamanya masih dibutuhkan untuk
      -- mencari undangan yang dicabut atau dikirim ulang (tanpa used_by).
      update app.invitations i
         set email = 'hapus-' || i.id::text || '@dompetku.invalid'
       where i.used_by = v_c.user_id
          or i.email = (select pg_catalog.lower(u.email) from auth."user" u where u.id = v_c.user_id);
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
      perform private.purge_dead_shared(v_c.user_id);
      -- Trigger bertunda (bentuk entri, penjaga aset) diperiksa di sini, bukan saat commit: galatnya
      -- harus membatalkan akun ini saja.
      set constraints all immediate;
      set constraints all deferred;
      v_n := v_n + 1;
    exception when others then
      raise warning 'purge_closed_account_failed sqlstate=%', sqlstate;
    end;
  end loop;
  return v_n;
end $$;

drop function jobs.purge_reminder_deliveries();
drop function jobs.dispatch_in_app_reminders();
drop function jobs.enqueue_bill_h1_reminders();
drop function api.reminder_finish(uuid, text, text);
drop function api.reminder_claim(text, int);
drop function api.dismiss_in_app_reminder(uuid);
drop function api.hidden_in_app_reminders(uuid);
drop function api.list_in_app_reminders(uuid);
drop function api.update_reminder_channel_pref(text, boolean, boolean, boolean);
drop function api.update_reminder_prefs(text, time, time, int, boolean, boolean);
drop function api.get_reminder_prefs();
drop function private.bump_reminder_metric(date, text, text, text, bigint);
drop function private.next_active_window(timestamptz, text, time, time);
drop table app.reminder_metrics_daily;
drop table app.reminder_deliveries;
drop table app.reminder_channel_prefs;
drop table app.reminder_prefs;
