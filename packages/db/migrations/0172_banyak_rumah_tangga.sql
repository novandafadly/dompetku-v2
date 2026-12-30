-- migrate:up
-- PR 3 dari rancangan #131 (banyak rumah tangga): database boleh menampung lebih dari satu rumah
-- tangga, tetapi pendaftaran tetap tutup. Tanpa perubahan perilaku bagi dua pengguna sekarang.
--
-- 1. app.households_singleton (0004) dibuang. Tiga kolom tanda per rumah tangga: wa_enabled,
--    price_feed_enabled (fitur yang butuh server luar: WhatsApp OpenWA dan harga saham otomatis) dan
--    founding (nama kategori bawaan Bersama). Rumah tangga yang ada sekarang menyala semua;
--    rumah tangga baru mati (bawaan false), kecuali rumah tangga pertama instalasi kosong
--    (bootstrap owner_email), supaya instalasi baru dan CI tetap berjalan seperti sebelumnya.
-- 2. app.settings: signup_mode ('tutup' bawaan | 'undangan') dan max_accounts (bawaan 2).
--    private.tg_user_admission dan private.provision_user diganti:
--      - batas total akun = profil yang belum dianonimkan (app.account_closures.anonymized_at),
--        dihitung di bawah advisory lock 'dompetku.user_cap' yang sama (user_limit);
--      - batas dua orang per Bersama dihitung di bawah kunci yang sama (user_limit);
--      - mode 'tutup' menolak semua akun baru (signup_closed); pengecualian: database tanpa rumah
--        tangga menerima owner_email sebagai akun pertama;
--      - mode 'undangan' menerima email yang punya undangan pasangan terbuka (app.invitations) atau
--        izin rumah tangga baru terbuka (app.signup_grants, dibuat pengelola lewat
--        api.create_signup_grant). Kode galat tidak berubah dan sama untuk email terdaftar atau tidak.
-- 3. Pengelola layanan = app.service_admins (email), terpisah dari pemilik ruang. owner_email produksi
--    disalin ke sini; rumah tangga pertama instalasi kosong menambahkan pemiliknya. Pengelola tetap
--    tidak bisa menghapus akunnya (private.is_owner_account menjadi pembungkus is_service_admin; ia
--    dipanggil request_account_deletion di 0155, 0163, 0168) dan TIDAK mendapat hak baca baru.
-- 4. WhatsApp dan harga otomatis menurut tanda rumah tangga: tautan, antrean pengingat, penerima
--    pesan (api.wa_resolve_sender), target harga (jobs.price_targets), penulisan harga penyedia
--    (trigger) dan api.request_price_refresh.
-- 5. Tanggal gajian per ruang: app.spaces.payday_rule disalin dari app.households (kolom lama
--    dibiarkan untuk web versi lama); app.pay_period dan app.period_of_label membaca dari ruang plus
--    app.space_payday_changes (tanggal berlaku per label). api.set_payday_rule: bebas selama ruang
--    belum punya anggaran atau tagihan, sesudahnya berlaku mulai label periode berikutnya. Label
--    periode yang sudah ada tidak bergeser: batas awal label L memakai aturan label L-1.
-- 6. Kategori bawaan Bersama rumah tangga non-founding: "Kontribusi pasangan".
-- 7. api.create_invitation menghitung batas dua orang per rumah tangga (bukan seluruh instalasi).

drop index app.households_singleton;
alter table app.households
  add column wa_enabled         boolean not null default false,
  add column price_feed_enabled boolean not null default false,
  add column founding           boolean not null default false;
update app.households set wa_enabled = true, price_feed_enabled = true, founding = true;

insert into app.settings (key, value) values ('signup_mode', 'tutup'), ('max_accounts', '2')
  on conflict (key) do nothing;

-- ===== Pengelola layanan =====
create table app.service_admins (
  email      text primary key check (email = lower(btrim(email)) and length(email) between 3 and 254
                                     and position('@' in email) > 1),
  created_at timestamptz not null default now()
);
alter table app.service_admins enable row level security;
alter table app.service_admins force row level security;
insert into app.service_admins (email)
select lower(btrim(s.value)) from app.settings s where s.key = 'owner_email'
  and position('@' in s.value) > 1
on conflict do nothing;

create function private.is_service_admin(p_user_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from auth."user" u join app.service_admins a on a.email = lower(u.email)
     where u.id = p_user_id)
$$;
grant execute on function private.is_service_admin(uuid) to dompetku_api;

-- Nama lama dipertahankan karena dipanggil fungsi di 0155, 0163, dan 0168; artinya sekarang pengelola.
create or replace function private.is_owner_account(p_user_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_service_admin(p_user_id)
$$;

-- ===== Izin rumah tangga baru (dibuat pengelola) =====
create table app.signup_grants (
  id         uuid primary key default gen_random_uuid(),
  email      text not null check (email = lower(btrim(email)) and length(email) between 3 and 254
                                  and position('@' in email) > 1),
  created_by uuid not null references auth."user" (id) on delete restrict,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  used_at    timestamptz,
  used_by    uuid references auth."user" (id) on delete restrict,
  check (expires_at > created_at),
  check (used_at is null or revoked_at is null),
  check ((used_at is null) = (used_by is null))
);
create unique index signup_grants_one_open on app.signup_grants (email)
  where used_at is null and revoked_at is null;
create index on app.signup_grants (created_by);
create index on app.signup_grants (used_by);
alter table app.signup_grants enable row level security;
alter table app.signup_grants force row level security;
create policy admin_only on app.signup_grants for all to dompetku_api
  using (private.is_service_admin((select app.current_user_id())))
  with check (private.is_service_admin((select app.current_user_id())));
grant select, insert, update on app.signup_grants to dompetku_api;

create function api.create_signup_grant(p_email text, p_days int default 30) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid   uuid := private.require_user();
  v_email text := lower(btrim(p_email));
  v_id    uuid;
  v_now   timestamptz := app.now();
begin
  if not private.is_service_admin(v_uid) then
    raise exception using errcode = 'DK404', message = 'not_found';
  end if;
  if v_email is null or length(v_email) not between 3 and 254 or position('@' in v_email) <= 1 then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'email';
  end if;
  if p_days is null or p_days not between 1 and 90 then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'days';
  end if;
  -- Izin terbuka sebelumnya untuk email yang sama digantikan (indeks unik hanya mengizinkan satu terbuka).
  update app.signup_grants set revoked_at = v_now
   where email = v_email and used_at is null and revoked_at is null;
  insert into app.signup_grants (email, created_by, created_at, expires_at)
  values (v_email, v_uid, v_now, v_now + make_interval(days => p_days))
  returning id into v_id;
  return jsonb_build_object('grant_id', v_id, 'expires_at', v_now + make_interval(days => p_days));
end $$;

-- ===== Batas akun dan pendaftaran =====
-- Profil yang belum dianonimkan (akun tertutup, 0155/0167, membebaskan slot).
create function private.live_account_count() returns int
language sql stable security definer set search_path = '' as $$
  select count(*)::int from app.profiles p
   where not exists (select 1 from app.account_closures c
                      where c.user_id = p.user_id and c.anonymized_at is not null)
$$;

create function private.signup_cap() returns int
language sql stable security definer set search_path = '' as $$
  select coalesce((select case when s.value ~ '^[0-9]{1,6}$' then s.value::int end
                     from app.settings s where s.key = 'max_accounts'), 2)
$$;

create or replace function private.tg_user_admission() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_email text := lower(btrim(new.email));
begin
  perform private.require_read_committed();
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('dompetku.user_cap'));
  if private.live_account_count() >= private.signup_cap() then
    raise exception using errcode = 'DK422', message = 'user_limit';
  end if;
  if not exists (select 1 from app.households) then
    if not exists (select 1 from app.settings s where s.key = 'owner_email'
                   and lower(btrim(s.value)) = v_email) then
      raise exception using errcode = 'DK422', message = 'signup_closed';
    end if;
  elsif coalesce((select s.value from app.settings s where s.key = 'signup_mode'), 'tutup') <> 'undangan'
        or not (
          exists (select 1 from app.invitations i
                   where i.email = v_email and i.used_at is null and i.revoked_at is null
                     and i.expires_at > app.now())
          or exists (select 1 from app.signup_grants g
                      where g.email = v_email and g.used_at is null and g.revoked_at is null
                        and g.expires_at > app.now())) then
    raise exception using errcode = 'DK422', message = 'signup_closed';
  end if;
  return new;
end $$;

create or replace function private.provision_user(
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
  v_grant    uuid;
  v_rule     smallint;
  v_first    boolean := false;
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
  if private.live_account_count() >= private.signup_cap() then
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
    if not exists (select 1 from app.households) then
      -- Instalasi kosong: hanya owner_email, jadi rumah tangga pertama (founding) dan pengelola.
      if not exists (select 1 from app.settings s where s.key = 'owner_email'
                     and lower(btrim(s.value)) = v_email) then
        raise exception using errcode = 'DK422', message = 'not_owner';
      end if;
      v_first := true;
      insert into app.service_admins (email) values (v_email) on conflict do nothing;
    else
      -- Rumah tangga baru: butuh izin terbuka untuk email ini (mode 'undangan').
      select g.id into v_grant from app.signup_grants g
       where g.email = v_email and g.used_at is null and g.revoked_at is null
         and g.expires_at > app.now()
       for update;
      if v_grant is null
         or coalesce((select s.value from app.settings s where s.key = 'signup_mode'), 'tutup') <> 'undangan' then
        raise exception using errcode = 'DK422', message = 'household_exists';
      end if;
      update app.signup_grants set used_at = app.now(), used_by = p_user_id where id = v_grant;
    end if;
    insert into app.households (name, wa_enabled, price_feed_enabled, founding)
    values ('Rumah', v_first, v_first, v_first) returning id into v_hh;
    insert into app.spaces (household_id, kind) values (v_hh, 'shared') returning id into v_shared;
    v_role := 'owner';
  else
    if v_email is distinct from p_expected_email then
      raise exception using errcode = 'DK422', message = 'invitation_email_mismatch';
    end if;
    select id, payday_rule into v_shared, v_rule from app.spaces where household_id = v_hh and kind = 'shared';
    -- Batas dua orang per Bersama, di bawah kunci yang sama.
    if (select count(*) from app.space_members m where m.space_id = v_shared) >= 2 then
      raise exception using errcode = 'DK422', message = 'user_limit';
    end if;
  end if;
  -- Ruang Pribadi anggota baru mewarisi tanggal gajian Bersama (null = bulan kalender).
  insert into app.spaces (household_id, kind, owner_user_id, payday_rule)
  values (v_hh, 'personal', p_user_id, v_rule) returning id into v_personal;
  insert into app.space_members (space_id, user_id, role)
  values (v_personal, p_user_id, 'owner'), (v_shared, p_user_id, v_role);
  insert into app.profiles (user_id, display_name, initial)
  values (p_user_id, v_name, upper(left(v_name, 1)));
  insert into audit.events (user_id, event, space_id)
  values (p_user_id, 'space_member_change', v_shared);
  return v_hh;
end $$;

-- Undangan pasangan: batas dua orang dihitung di rumah tangga pembuat, bukan seluruh instalasi.
create or replace function api.create_invitation(p_email text, p_token_hash bytea) returns jsonb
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
      where s.kind = 'shared' and s.household_id = v_hh) >= 2 then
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

-- ===== Kategori bawaan Bersama =====
create or replace function private.seed_categories(p_space_id uuid) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_kind    app.space_kind;
  v_partner text;
  v_n       int := 0;
  r         record;
begin
  select s.kind, case when h.founding then 'Kontribusi Farida' else 'Kontribusi pasangan' end
    into v_kind, v_partner
    from app.spaces s join app.households h on h.id = s.household_id
   where s.id = p_space_id and s.id = any (app.my_space_ids());
  if v_kind is null then
    raise exception using errcode = 'DK404', message = 'space_not_found';
  end if;
  if exists (select 1 from app.categories c where c.space_id = p_space_id) then
    return 0;
  end if;
  -- Induk dulu (parent null), lalu anak; induk dicari lewat nama di ruang yang sama.
  for r in
    select v.ord, v.name, v.type::app.category_type as type, v.icon, v.parent
    from (values
      ('personal',  1, 'Gaji',                'income',  'Briefcase',    null),
      ('personal',  2, 'Makan Siang & Minum', 'expense', 'ForkKnife',    null),
      ('personal',  3, 'Kopi & Camilan',      'expense', 'Coffee',       null),
      ('personal',  4, 'Transportasi',        'expense', 'Motorcycle',   null),
      ('personal',  5, 'Belanja',             'expense', 'ShoppingBag',  null),
      ('personal',  6, 'Hiburan',             'expense', 'FilmSlate',    null),
      ('personal',  7, 'Kesehatan',           'expense', 'Heartbeat',    null),
      ('personal',  8, 'Langganan',           'expense', 'Repeat',       null),
      ('personal',  9, 'Cicilan & Tagihan',   'expense', 'Receipt',      null),
      ('personal', 10, 'Perjalanan Dinas',    'expense', 'Briefcase',    null),
      ('shared',    1, v_partner,             'income',  'HandCoins',    null),
      ('shared',    2, 'Sewa Rumah',          'expense', 'House',        null),
      ('shared',    3, 'Listrik & Air',       'expense', 'Lightning',    null),
      ('shared',    4, 'Internet',            'expense', 'WifiHigh',     null),
      ('shared',    5, 'Iuran Lingkungan',    'expense', 'UsersThree',   null),
      ('shared',    6, 'Belanja Dapur',       'expense', 'ShoppingCart', null),
      ('shared',    7, 'Sayur & Buah',        'expense', 'Carrot',       'Belanja Dapur'),
      ('shared',    8, 'Makan di Luar',       'expense', 'ForkKnife',    null),
      ('shared',    9, 'Bensin & Parkir',     'expense', 'GasPump',      null)
    ) as v (kind, ord, name, type, icon, parent)
    where v.kind = v_kind::text
    order by v.parent is not null, v.ord
  loop
    insert into app.categories (space_id, parent_id, type, name, icon, is_system, sort_order)
    values (p_space_id,
            (select c.id from app.categories c
              where c.space_id = p_space_id and c.parent_id is null and c.type = r.type
                and c.name = r.parent),
            r.type, r.name, r.icon, true, r.ord);
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

-- ===== WhatsApp dan harga otomatis per rumah tangga =====
create function private.wa_enabled_for_user(p_user_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select h.wa_enabled from app.spaces s join app.households h on h.id = s.household_id
                    where s.kind = 'personal' and s.owner_user_id = p_user_id), false)
$$;
create function private.price_feed_enabled_for_space(p_space_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select h.price_feed_enabled from app.spaces s join app.households h on h.id = s.household_id
                    where s.id = p_space_id), false)
$$;
grant execute on function private.wa_enabled_for_user(uuid), private.price_feed_enabled_for_space(uuid)
  to dompetku_api;

-- Kode tautan baru ditolak untuk rumah tangga yang WhatsApp-nya mati.
create function private.tg_wa_link_code_gate() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not private.wa_enabled_for_user(new.user_id) then
    raise exception using errcode = 'DK422', message = 'wa_disabled';
  end if;
  return new;
end $$;
create trigger wa_gate before insert on app.wa_link_codes
  for each row execute function private.tg_wa_link_code_gate();

-- Pengingat tidak masuk antrean untuk rumah tangga yang WhatsApp-nya mati (tanpa galat).
create function private.tg_wa_outbox_gate() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not private.wa_enabled_for_user(new.user_id) then
    return null;
  end if;
  return new;
end $$;
create trigger wa_gate before insert on app.wa_outbox
  for each row execute function private.tg_wa_outbox_gate();

-- Pesan masuk dari nomor yang rumah tangganya WhatsApp-nya mati diperlakukan seperti nomor asing.
create or replace function api.wa_resolve_sender(p_phone text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid;
begin
  if p_phone is null or p_phone !~ '^\+[1-9][0-9]{7,14}$' then
    return null;
  end if;
  perform pg_catalog.set_config('app.wa_user_id', '', true);
  perform pg_catalog.set_config('app.wa_phone', p_phone, true);
  select l.user_id into v_uid from app.wa_links l where l.phone_e164 = p_phone;
  perform pg_catalog.set_config('app.wa_phone', '', true);
  if v_uid is not null and not private.wa_enabled_for_user(v_uid) then
    return null;
  end if;
  return v_uid;
end $$;

-- Harga penyedia hanya ditulis untuk ruang yang rumah tangganya menyalakan harga otomatis;
-- harga manual pengguna tidak terpengaruh. Baris dilewati (jobs.price_ingest menghitungnya skipped).
create function private.tg_stock_price_gate() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.source = 'provider' and not private.price_feed_enabled_for_space(new.space_id) then
    return null;
  end if;
  return new;
end $$;
create trigger price_feed_gate before insert on app.stock_prices
  for each row execute function private.tg_stock_price_gate();

create or replace function jobs.price_targets() returns table (ticker text)
language sql stable security definer set search_path = '' as $$
  select x.t from (
    select distinct p.ticker as t
      from app.stock_positions p
      join app.accounts a on a.id = p.account_id
      join app.spaces sp on sp.id = p.space_id
      join app.households h on h.id = sp.household_id
     where p.shares > 0 and a.archived_at is null and h.price_feed_enabled
  ) x
  order by x.t collate "C"
$$;

create or replace function api.request_price_refresh(p_space_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid  uuid := private.require_user();
  v_last timestamptz;
  v_wait int;
begin
  perform app.assert_member(p_space_id);
  if not private.price_feed_enabled_for_space(p_space_id) then
    return jsonb_build_object('status', 'disabled');
  end if;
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

-- Tanda fitur untuk layar (anggota ruang mana pun; tanpa membuka data rumah tangga lain).
create function api.household_features(p_space_id uuid)
returns table (wa_enabled boolean, price_feed_enabled boolean)
language plpgsql stable set search_path = '' as $$
begin
  perform app.assert_member(p_space_id);
  return query
  select h.wa_enabled, h.price_feed_enabled
    from app.spaces s join app.households h on h.id = s.household_id
   where s.id = p_space_id;
end $$;

-- ===== Tanggal gajian per ruang =====
alter table app.spaces add column payday_rule smallint check (payday_rule between 1 and 31);
update app.spaces s set payday_rule = h.payday_rule from app.households h where h.id = s.household_id;

-- Tanggal berlaku: aturan baru berlaku mulai label periode `effective_label` (tanggal 1 bulan label).
create table app.space_payday_changes (
  space_id        uuid not null references app.spaces (id) on delete restrict,
  effective_label date not null check (extract(day from effective_label) = 1),
  rule            smallint check (rule between 1 and 31),
  created_by      uuid not null references auth."user" (id) on delete restrict,
  created_at      timestamptz not null default now(),
  primary key (space_id, effective_label)
);
create index on app.space_payday_changes (created_by);
alter table app.space_payday_changes enable row level security;
alter table app.space_payday_changes force row level security;
create policy member_read on app.space_payday_changes for select to dompetku_web, dompetku_api
  using (space_id = any ((select app.my_space_ids())::uuid[]));
create policy member_write on app.space_payday_changes for all to dompetku_api
  using (space_id = any ((select app.my_space_ids())::uuid[]))
  with check (space_id = any ((select app.my_space_ids())::uuid[]));
grant select on app.space_payday_changes to dompetku_web, dompetku_api, dompetku_auditor;
grant insert, delete on app.space_payday_changes to dompetku_api;
create policy member_set_payday on app.spaces for update to dompetku_api
  using (id = any ((select app.my_space_ids())::uuid[]))
  with check (id = any ((select app.my_space_ids())::uuid[]));
grant update (payday_rule) on app.spaces to dompetku_api;

-- Aturan yang berlaku untuk label p_label (tanggal 1 bulan label): perubahan terakhir yang sudah
-- berlaku, kalau tidak ada = aturan dasar ruang. Null = bulan kalender.
create function app.payday_rule_for(p_space_id uuid, p_label date) returns smallint
language plpgsql stable set search_path = '' as $$
declare
  v_label date := p_label - (extract(day from p_label)::int - 1);
  v_found boolean;
  v_rule  smallint;
begin
  select c.rule, true into v_rule, v_found
    from app.space_payday_changes c
   where c.space_id = p_space_id and c.effective_label <= v_label
   order by c.effective_label desc limit 1;
  if coalesce(v_found, false) then
    return v_rule;
  end if;
  select s.payday_rule into v_rule from app.spaces s where s.id = p_space_id;
  if not found then
    raise exception using errcode = 'DK404', message = 'space_not_found';
  end if;
  return v_rule;
end $$;

create or replace function app.period_of_label(p_space_id uuid, p_label_month date)
returns table (starts_on date, ends_on date, holidays_known boolean)
language plpgsql stable set search_path = '' as $$
declare
  v_prev  smallint;
  v_cur   smallint;
  v_label date;
  v_start date;
  v_end   date;
begin
  if p_label_month is null then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'label_month';
  end if;
  v_label := p_label_month - (extract(day from p_label_month)::int - 1);
  v_cur  := app.payday_rule_for(p_space_id, v_label);
  v_prev := app.payday_rule_for(p_space_id, (v_label - interval '1 month')::date);
  if v_prev is null and v_cur is null then
    return query select v_label, ((v_label + interval '1 month')::date - 1), true;
    return;
  end if;
  -- Awal label L memakai aturan label L-1 (akhir label L-1 = awal L - 1); akhir label L memakai
  -- aturan label L. Aturan kosong = batas kalender.
  v_start := case when v_prev is null then v_label
                  else app.effective_payday(v_prev, (v_label - interval '1 month')::date) end;
  v_end   := case when v_cur is null then ((v_label + interval '1 month')::date - 1)
                  else app.effective_payday(v_cur, v_label) - 1 end;
  return query select v_start, v_end,
    not exists (
      select 1 from generate_series(extract(year from v_start)::int, extract(year from v_end + 1)::int) y
      where not exists (select 1 from app.holidays h
                        where h.on_date between make_date(y, 1, 1) and make_date(y, 12, 31)));
end $$;

create or replace function app.pay_period(p_space_id uuid, p_on date)
returns table (starts_on date, ends_on date, label_month date, holidays_known boolean)
language plpgsql stable set search_path = '' as $$
declare
  v_m     date;
  v_l     date;
  v_label date;
  v_rule  smallint;
begin
  if p_on is null then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'on';
  end if;
  v_m := p_on - (extract(day from p_on)::int - 1);
  -- Label terbesar (m+2 .. m-1) yang awal periodenya <= p_on. Awal label L = hari gajian efektif
  -- bulan L-1 menurut aturan label L-1, atau tanggal 1 bulan L bila aturan itu kosong.
  v_label := v_m;
  foreach v_l in array array[(v_m + interval '2 month')::date, (v_m + interval '1 month')::date, v_m] loop
    v_rule := app.payday_rule_for(p_space_id, (v_l - interval '1 month')::date);
    if (case when v_rule is null then v_l
             else app.effective_payday(v_rule, (v_l - interval '1 month')::date) end) <= p_on then
      v_label := v_l;
      exit;
    end if;
  end loop;
  return query
  select l.starts_on, l.ends_on, v_label, l.holidays_known
  from app.period_of_label(p_space_id, v_label) l;
end $$;
alter function app.pay_period(uuid, date) rows 1;
alter function app.period_of_label(uuid, date) rows 1;
grant execute on function app.payday_rule_for(uuid, date) to dompetku_web, dompetku_api, dompetku_auditor;

-- Ubah tanggal gajian ruang. Bebas selama ruang belum punya anggaran atau tagihan; sesudahnya berlaku
-- mulai label periode berikutnya (label yang sudah ada tidak bergeser). Layarnya menyusul (PR 4).
create function api.set_payday_rule(p_space_id uuid, p_rule smallint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid   uuid := private.require_user();
  v_next  date;
begin
  perform app.assert_member(p_space_id);
  if p_rule is not null and p_rule not between 1 and 31 then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'payday_rule';
  end if;
  perform 1 from app.spaces s where s.id = p_space_id for update;
  if not exists (select 1 from app.budgets b where b.space_id = p_space_id)
     and not exists (select 1 from app.bills b where b.space_id = p_space_id) then
    update app.spaces set payday_rule = p_rule where id = p_space_id;
    delete from app.space_payday_changes c where c.space_id = p_space_id;
    return jsonb_build_object('effective', 'now');
  end if;
  select (p.label_month + interval '1 month')::date into v_next from app.pay_period(p_space_id, app.today()) p;
  delete from app.space_payday_changes c where c.space_id = p_space_id and c.effective_label >= v_next;
  insert into app.space_payday_changes (space_id, effective_label, rule, created_by)
  values (p_space_id, v_next, p_rule, v_uid);
  return jsonb_build_object('effective', 'next', 'effective_label', v_next);
end $$;

-- Hapus akun: baris perubahan tanggal gajian ikut dibersihkan (purge_space_rows versi 0170 + satu baris).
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
  delete from app.space_agreement_parts where space_id = p_space_id;
  delete from app.space_agreements      where space_id = p_space_id;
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
  -- 0172: perubahan tanggal gajian ruang (anggaran/tagihan sudah terhapus di atas).
  delete from app.space_payday_changes where space_id = p_space_id;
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
-- Hanya lokal/CI (BSD §12: maju-saja di produksi). Ditolak bila app.settings env = 'prod'
-- (nilai bawaan dari 0001); CI/lokal mengubah env dulu sebelum rollback. Gagal bila sudah ada lebih
-- dari satu rumah tangga (indeks singleton tidak bisa dibuat ulang).
do $$
begin
  if (select s.value from app.settings s where s.key = 'env') = 'prod' then
    raise exception using errcode = 'DK500', message = 'migrate_down_blocked_prod';
  end if;
end $$;
drop function api.set_payday_rule(uuid, smallint);
create or replace function private.tg_user_admission() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_email text := lower(btrim(new.email));
begin
  perform private.require_read_committed();
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('dompetku.user_cap'));
  if (select count(*) from app.profiles) >= 2 then
    raise exception using errcode = 'DK422', message = 'user_limit';
  end if;
  if not exists (select 1 from app.households) then
    if not exists (select 1 from app.settings s where s.key = 'owner_email'
                   and lower(btrim(s.value)) = v_email) then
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

create or replace function private.provision_user(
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
    if not exists (select 1 from app.settings s where s.key = 'owner_email'
                   and lower(btrim(s.value)) = v_email) then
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

create or replace function api.create_invitation(p_email text, p_token_hash bytea) returns jsonb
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

create or replace function private.seed_categories(p_space_id uuid) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_kind app.space_kind;
  v_n    int := 0;
  r      record;
begin
  select s.kind into v_kind from app.spaces s
   where s.id = p_space_id and s.id = any (app.my_space_ids());
  if v_kind is null then
    raise exception using errcode = 'DK404', message = 'space_not_found';
  end if;
  if exists (select 1 from app.categories c where c.space_id = p_space_id) then
    return 0;
  end if;
  -- Induk dulu (parent null), lalu anak; induk dicari lewat nama di ruang yang sama.
  for r in
    select v.ord, v.name, v.type::app.category_type as type, v.icon, v.parent
    from (values
      ('personal',  1, 'Gaji',                'income',  'Briefcase',    null),
      ('personal',  2, 'Makan Siang & Minum', 'expense', 'ForkKnife',    null),
      ('personal',  3, 'Kopi & Camilan',      'expense', 'Coffee',       null),
      ('personal',  4, 'Transportasi',        'expense', 'Motorcycle',   null),
      ('personal',  5, 'Belanja',             'expense', 'ShoppingBag',  null),
      ('personal',  6, 'Hiburan',             'expense', 'FilmSlate',    null),
      ('personal',  7, 'Kesehatan',           'expense', 'Heartbeat',    null),
      ('personal',  8, 'Langganan',           'expense', 'Repeat',       null),
      ('personal',  9, 'Cicilan & Tagihan',   'expense', 'Receipt',      null),
      ('personal', 10, 'Perjalanan Dinas',    'expense', 'Briefcase',    null),
      ('shared',    1, 'Kontribusi Farida',   'income',  'HandCoins',    null),
      ('shared',    2, 'Sewa Rumah',          'expense', 'House',        null),
      ('shared',    3, 'Listrik & Air',       'expense', 'Lightning',    null),
      ('shared',    4, 'Internet',            'expense', 'WifiHigh',     null),
      ('shared',    5, 'Iuran Lingkungan',    'expense', 'UsersThree',   null),
      ('shared',    6, 'Belanja Dapur',       'expense', 'ShoppingCart', null),
      ('shared',    7, 'Sayur & Buah',        'expense', 'Carrot',       'Belanja Dapur'),
      ('shared',    8, 'Makan di Luar',       'expense', 'ForkKnife',    null),
      ('shared',    9, 'Bensin & Parkir',     'expense', 'GasPump',      null)
    ) as v (kind, ord, name, type, icon, parent)
    where v.kind = v_kind::text
    order by v.parent is not null, v.ord
  loop
    insert into app.categories (space_id, parent_id, type, name, icon, is_system, sort_order)
    values (p_space_id,
            (select c.id from app.categories c
              where c.space_id = p_space_id and c.parent_id is null and c.type = r.type
                and c.name = r.parent),
            r.type, r.name, r.icon, true, r.ord);
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

create or replace function api.wa_resolve_sender(p_phone text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid;
begin
  if p_phone is null or p_phone !~ '^\+[1-9][0-9]{7,14}$' then
    return null;
  end if;
  perform pg_catalog.set_config('app.wa_user_id', '', true);
  perform pg_catalog.set_config('app.wa_phone', p_phone, true);
  select l.user_id into v_uid from app.wa_links l where l.phone_e164 = p_phone;
  perform pg_catalog.set_config('app.wa_phone', '', true);
  return v_uid;
end $$;

create or replace function jobs.price_targets() returns table (ticker text)
language sql stable security definer set search_path = '' as $$
  select x.t from (
    select distinct p.ticker as t
      from app.stock_positions p join app.accounts a on a.id = p.account_id
     where p.shares > 0 and a.archived_at is null
  ) x
  order by x.t collate "C"
$$;

create or replace function api.request_price_refresh(p_space_id uuid) returns jsonb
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

create or replace function app.period_of_label(p_space_id uuid, p_label_month date)
returns table (starts_on date, ends_on date, holidays_known boolean)
language plpgsql stable set search_path = '' as $$
declare
  v_rule  smallint;
  v_label date;
  v_start date;
  v_end   date;
begin
  if p_label_month is null then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'label_month';
  end if;
  select h.payday_rule into v_rule
  from app.spaces s join app.households h on h.id = s.household_id
  where s.id = p_space_id;
  if not found then
    raise exception using errcode = 'DK404', message = 'space_not_found';
  end if;
  v_label := p_label_month - (extract(day from p_label_month)::int - 1);
  if v_rule is null then
    return query select v_label, ((v_label + interval '1 month')::date - 1), true;
    return;
  end if;
  v_start := app.effective_payday(v_rule, (v_label - interval '1 month')::date);
  v_end   := app.effective_payday(v_rule, v_label) - 1;
  return query select v_start, v_end,
    not exists (
      select 1 from generate_series(extract(year from v_start)::int, extract(year from v_end + 1)::int) y
      where not exists (select 1 from app.holidays h
                        where h.on_date between make_date(y, 1, 1) and make_date(y, 12, 31)));
end $$;

create or replace function app.pay_period(p_space_id uuid, p_on date)
returns table (starts_on date, ends_on date, label_month date, holidays_known boolean)
language plpgsql stable set search_path = '' as $$
declare
  v_rule  smallint;
  v_m     date;
  v_k     date;
  v_label date;
begin
  if p_on is null then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'on';
  end if;
  select h.payday_rule into v_rule
  from app.spaces s join app.households h on h.id = s.household_id
  where s.id = p_space_id;
  if not found then
    raise exception using errcode = 'DK404', message = 'space_not_found';
  end if;
  v_m := p_on - (extract(day from p_on)::int - 1);
  if v_rule is null then
    v_label := v_m;
  else
    -- Bulan gajian terbesar (m+1, m, m-1) yang hari gajian efektifnya <= p_on; periodenya diberi
    -- nama bulan sesudahnya. m+1 hanya mungkin bila gajian efektif mundur ke bulan sebelumnya.
    foreach v_k in array array[(v_m + interval '1 month')::date, v_m, (v_m - interval '1 month')::date] loop
      exit when app.effective_payday(v_rule, v_k) <= p_on;
    end loop;
    v_label := (v_k + interval '1 month')::date;
  end if;
  return query
  select l.starts_on, l.ends_on, v_label, l.holidays_known
  from app.period_of_label(p_space_id, v_label) l;
end $$;

create or replace function private.is_owner_account(p_user_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from auth."user" u join app.settings s on s.key = 'owner_email' and s.value = u.email
     where u.id = p_user_id)
$$;
alter function app.pay_period(uuid, date) rows 1;
alter function app.period_of_label(uuid, date) rows 1;
drop function app.payday_rule_for(uuid, date);
revoke update (payday_rule) on app.spaces from dompetku_api;
drop policy member_set_payday on app.spaces;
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
  delete from app.space_agreement_parts where space_id = p_space_id;
  delete from app.space_agreements      where space_id = p_space_id;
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
drop table app.space_payday_changes;
alter table app.spaces drop column payday_rule;
drop function api.household_features(uuid);
drop trigger price_feed_gate on app.stock_prices;
drop function private.tg_stock_price_gate();
drop trigger wa_gate on app.wa_outbox;
drop function private.tg_wa_outbox_gate();
drop trigger wa_gate on app.wa_link_codes;
drop function private.tg_wa_link_code_gate();
drop function private.price_feed_enabled_for_space(uuid);
drop function private.wa_enabled_for_user(uuid);
drop function private.signup_cap();
drop function private.live_account_count();
drop function api.create_signup_grant(text, int);
drop table app.signup_grants;
drop function private.is_service_admin(uuid);
drop table app.service_admins;
delete from app.settings where key in ('signup_mode', 'max_accounts');
alter table app.households drop column founding, drop column price_feed_enabled, drop column wa_enabled;
create unique index households_singleton on app.households ((true));
select private.own_api_functions();
