-- migrate:up
-- PR 4 dari rancangan #131 (daftar dan undangan). Pendaftaran tetap tutup: signup_mode 'tutup' dan
-- max_accounts 2 tidak diubah; migrasi ini hanya menyiapkan alur undangan beta dan penghitungan tempat.
--
-- 1. Undangan beta di atas app.signup_grants (0172): kolom token_hash (hanya hash SHA-256, token mentah
--    tidak pernah masuk DB), seats (1 = Sendiri, 2 = Berdua) dan source ('admin' sekarang; 'waitlist'
--    disiapkan agar daftar tunggu nanti memakai tabel dan alur yang sama). Berlaku 7 hari, sekali pakai.
--    api.create_signup_grant (0172, tanpa token) diganti api.create_beta_invite / revoke_beta_invite /
--    resend_beta_invite; peek pra-login api.beta_invite_peek; api.redeem_beta_invite membuat rumah tangga.
-- 2. Pemesanan tempat (private.reserved_seats): undangan beta terbuka memesan seats tempat; undangan
--    pasangan terbuka memesan 1; rumah tangga yang dibuat "Berdua" memesan 1 tempat untuk pasangannya
--    (app.households.partner_seat_reserved) sampai pasangan bergabung, dan undangan pasangannya tidak
--    dihitung dua kali. Dihitung di bawah kunci advisory 'dompetku.user_cap' yang sama dengan
--    pendaftaran: live + dipesan <= max_accounts selalu terjaga di setiap pembuatan pesanan.
-- 3. Layar pengelola (hanya app.service_admins; selain itu DK404 not_found): ringkasan tempat, daftar
--    undangan beta, sakelar signup_mode, batas total akun. Tanpa data keuangan. Peristiwa audit
--    (dicadangkan, hanya ditulis fungsi DB): beta_invite_created, beta_invite_revoked,
--    signup_mode_changed, signup_cap_changed.
-- 4. Pembuatan rumah tangga: private.provision_user menerima izin, tanggal gajian dan pilihan
--    Sendiri/Berdua. tg_user_admission tidak berubah (mode 'tutup' tetap menolak, tanpa menghabiskan token).
-- 5. Tanggal gajian: aturan 31 ke 1 (dan pasangan lain) menghasilkan label dengan ends_on < starts_on di
--    0172 (aturan baru jatuh sebelum atau sama dengan awal label lama). app.label_start memberi satu
--    sumber awal label dan menjamin awal label naik tegas (label tidak pernah kosong, terbalik,
--    bercelah, atau tumpang tindih). Untuk aturan yang tidak berubah hasilnya sama persis dengan 0172.
--    api.set_payday_rule memakai satu aturan siapa-boleh-mengubah (private.may_set_payday) dan
--    mengembalikan tanggal gajian pertama dengan aturan baru; api.payday_rule_info membacanya.

-- ===== Kolom dan kebijakan =====
alter table app.households add column partner_seat_reserved boolean not null default false;

alter table app.signup_grants
  add column token_hash bytea unique check (token_hash is null or length(token_hash) = 32),
  add column seats      smallint not null default 1 check (seats in (1, 2)),
  add column source     text not null default 'admin' check (source in ('admin', 'waitlist'));

alter table audit.events drop constraint events_event_check;
alter table audit.events add constraint events_event_check check (event in (
  'login_success', 'login_failed', 'logout', 'step_up',
  'password_reset_requested', 'password_reset_done',
  'factor_added', 'factor_removed', 'recovery_code_used', 'recovery_codes_regenerated',
  'session_revoked', 'invitation_created', 'invitation_revoked', 'invitation_declined',
  'invitation_accepted', 'space_member_change', 'unfinished_user_purged',
  'export', 'space_move', 'entry_purged', 'purge_voided', 'db_manual_access', 'deploy',
  'wa_linked', 'wa_unlinked',
  'account_deletion_requested', 'account_deletion_cancelled', 'account_closed',
  'beta_invite_created', 'beta_invite_revoked', 'signup_mode_changed', 'signup_cap_changed'));

create or replace function audit.log(
  p_event text, p_ip inet default null, p_user_agent text default null,
  p_space_id uuid default null, p_meta jsonb default '{}'::jsonb
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_event in ('space_member_change', 'unfinished_user_purged', 'entry_purged', 'purge_voided',
                 'db_manual_access', 'deploy', 'wa_linked', 'wa_unlinked',
                 'account_deletion_requested', 'account_deletion_cancelled', 'account_closed',
                 'beta_invite_created', 'beta_invite_revoked', 'signup_mode_changed',
                 'signup_cap_changed') then
    raise exception using errcode = 'DK422', message = 'audit_event_reserved';
  end if;
  insert into audit.events (event, user_id, ip, user_agent, space_id, meta)
  values (p_event, app.current_user_id(), p_ip, left(p_user_agent, 200),
          case when p_space_id = any (app.my_space_ids()) then p_space_id end,
          coalesce(p_meta, '{}'::jsonb));
end $$;

-- Pra-login (peek) dan pemakaian: kebijakan mencocokkan GUC app.grant_token_hash yang diisi fungsi
-- DEFINER dari token yang dibawa pemanggil (pola sama dengan app.invitations).
create policy by_token on app.signup_grants for select to dompetku_api
  using (token_hash is not null
         and token_hash = pg_catalog.decode(nullif(pg_catalog.current_setting('app.grant_token_hash', true), ''), 'hex'));
create policy by_token_use on app.signup_grants for update to dompetku_api
  using (token_hash is not null
         and token_hash = pg_catalog.decode(nullif(pg_catalog.current_setting('app.grant_token_hash', true), ''), 'hex'))
  with check (token_hash is not null
         and token_hash = pg_catalog.decode(nullif(pg_catalog.current_setting('app.grant_token_hash', true), ''), 'hex'));

-- ===== Penghitungan tempat =====
-- Tempat yang dipesan (belum menjadi akun): undangan beta terbuka (seats), tempat pasangan rumah
-- tangga "Berdua" yang belum bergabung (1, hanya selama masih ada anggota hidup) dan undangan
-- pasangan terbuka dari rumah tangga yang tidak memesan tempat pasangan (1). p_exclude_grant
-- melepas satu izin dari hitungan (dipakai saat izin itu sendiri ditukar atau diganti).
create function private.reserved_seats(p_exclude_grant uuid default null) returns int
language sql stable security definer set search_path = '' as $$
  select
    coalesce((select sum(g.seats)::int from app.signup_grants g
               where g.used_at is null and g.revoked_at is null and g.expires_at > app.now()
                 and g.id is distinct from p_exclude_grant), 0)
    + (select count(*)::int from app.households h
        where h.partner_seat_reserved
          and exists (select 1 from app.spaces s
                        join app.space_members m on m.space_id = s.id
                        join app.profiles p on p.user_id = m.user_id
                       where s.household_id = h.id and s.kind = 'shared'
                         and not exists (select 1 from app.account_closures c
                                          where c.user_id = p.user_id and c.anonymized_at is not null)))
    + (select count(*)::int from app.invitations i join app.households h on h.id = i.household_id
        where i.used_at is null and i.revoked_at is null and i.expires_at > app.now()
          and not h.partner_seat_reserved)
$$;
grant execute on function private.reserved_seats(uuid), private.live_account_count(), private.signup_cap()
  to dompetku_api;

-- Satu pintu penulisan pengaturan dari fungsi api (dompetku_api tidak punya hak tulis app.settings).
create function private.write_setting(p_key text, p_value text) returns void
language sql security definer set search_path = '' as $$
  insert into app.settings (key, value) values (p_key, p_value)
  on conflict (key) do update set value = excluded.value
$$;
grant execute on function private.write_setting(text, text) to dompetku_api;

create function private.signup_mode() returns text
language sql stable security definer set search_path = '' as $$
  select coalesce((select s.value from app.settings s where s.key = 'signup_mode'), 'tutup')
$$;
grant execute on function private.signup_mode() to dompetku_api;


-- Penulis audit untuk peristiwa pengelola (dicadangkan: web tidak bisa memalsukannya lewat audit.log)
-- dan pembaca email akun (dompetku_api tidak punya hak baca auth.user).
create function private.admin_audit(p_user_id uuid, p_event text, p_meta jsonb default '{}'::jsonb)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_event not in ('beta_invite_created', 'beta_invite_revoked', 'signup_mode_changed', 'signup_cap_changed') then
    raise exception using errcode = 'DK422', message = 'audit_event_invalid';
  end if;
  insert into audit.events (user_id, event, meta) values (p_user_id, p_event, coalesce(p_meta, '{}'::jsonb));
end $$;
grant execute on function private.admin_audit(uuid, text, jsonb) to dompetku_api;

create function private.email_registered(p_email text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from auth."user" u where lower(u.email) = lower(btrim(p_email)))
$$;
grant execute on function private.email_registered(text) to dompetku_api;

create function private.user_email(p_user_id uuid) returns text
language sql stable security definer set search_path = '' as $$
  select lower(u.email) from auth."user" u where u.id = p_user_id
$$;
grant execute on function private.user_email(uuid) to dompetku_api;

-- Satu tempat untuk aturan siapa boleh mengubah tanggal gajian ruang (bawaan: semua anggota ruang itu).
-- Mengganti aturan (mis. Bersama hanya pemilik) cukup mengubah fungsi ini.
create function private.may_set_payday(p_space_id uuid, p_user_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from app.space_members m where m.space_id = p_space_id and m.user_id = p_user_id)
$$;
grant execute on function private.may_set_payday(uuid, uuid) to dompetku_api;

-- ===== Pendaftaran: izin, rumah tangga baru =====
drop function api.create_signup_grant(text, int);

create function api.create_beta_invite(p_email text, p_token_hash bytea, p_seats smallint)
returns jsonb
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
  if p_seats is null or p_seats not in (1, 2) then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'seats';
  end if;
  if p_token_hash is null or length(p_token_hash) <> 32 then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'token';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('dompetku.user_cap'));
  if private.email_registered(v_email) then
    raise exception using errcode = 'DK422', message = 'email_registered';
  end if;
  -- Undangan terbuka sebelumnya untuk email yang sama digantikan (indeks unik: satu terbuka per email).
  update app.signup_grants set revoked_at = v_now
   where email = v_email and used_at is null and revoked_at is null;
  if private.live_account_count() + private.reserved_seats() + p_seats > private.signup_cap() then
    raise exception using errcode = 'DK422', message = 'user_limit';
  end if;
  insert into app.signup_grants (email, created_by, created_at, expires_at, token_hash, seats, source)
  values (v_email, v_uid, v_now, v_now + interval '7 days', p_token_hash, p_seats, 'admin')
  returning id into v_id;
  perform private.admin_audit(v_uid, 'beta_invite_created', jsonb_build_object('count', p_seats));
  return jsonb_build_object('invite_id', v_id, 'expires_at', v_now + interval '7 days');
end $$;

create function api.revoke_beta_invite(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.require_user();
begin
  if not private.is_service_admin(v_uid) then
    raise exception using errcode = 'DK404', message = 'not_found';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('dompetku.user_cap'));
  update app.signup_grants set revoked_at = app.now()
   where id = p_id and used_at is null and revoked_at is null;
  if not found then
    raise exception using errcode = 'DK404', message = 'invitation_not_found';
  end if;
  perform private.admin_audit(v_uid, 'beta_invite_revoked');
end $$;

-- Kirim ulang: cabut undangan lama (tautan lama mati), buat yang baru dengan email dan pilihan sama.
create function api.resend_beta_invite(p_id uuid, p_token_hash bytea) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_user();
  g     app.signup_grants%rowtype;
  v_id  uuid;
  v_now timestamptz := app.now();
begin
  if not private.is_service_admin(v_uid) then
    raise exception using errcode = 'DK404', message = 'not_found';
  end if;
  if p_token_hash is null or length(p_token_hash) <> 32 then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'token';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('dompetku.user_cap'));
  select * into g from app.signup_grants where id = p_id and used_at is null and revoked_at is null for update;
  if g.id is null then
    raise exception using errcode = 'DK404', message = 'invitation_not_found';
  end if;
  update app.signup_grants set revoked_at = v_now where id = g.id;
  if private.live_account_count() + private.reserved_seats() + g.seats > private.signup_cap() then
    raise exception using errcode = 'DK422', message = 'user_limit';
  end if;
  insert into app.signup_grants (email, created_by, created_at, expires_at, token_hash, seats, source)
  values (g.email, v_uid, v_now, v_now + interval '7 days', p_token_hash, g.seats, g.source)
  returning id into v_id;
  perform private.admin_audit(v_uid, 'beta_invite_revoked', jsonb_build_object('reason', 'resent'));
  perform private.admin_audit(v_uid, 'beta_invite_created', jsonb_build_object('count', g.seats));
  return jsonb_build_object('invite_id', v_id, 'email', g.email, 'expires_at', v_now + interval '7 days');
end $$;

-- Pra-login: intip undangan dari token. Tidak mengubah apa pun. Salah/kedaluwarsa/dicabut/terpakai
-- semuanya DK404 invitation_not_found (layar sama).
create function api.beta_invite_peek(p_token_hash bytea) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare g app.signup_grants%rowtype;
begin
  perform pg_catalog.set_config('app.grant_token_hash', pg_catalog.encode(p_token_hash, 'hex'), true);
  select * into g from app.signup_grants where token_hash = p_token_hash;
  if g.id is null or g.used_at is not null or g.revoked_at is not null or g.expires_at <= app.now() then
    raise exception using errcode = 'DK404', message = 'invitation_not_found';
  end if;
  return jsonb_build_object(
    'email', g.email,
    'seats', g.seats,
    'expires_at', g.expires_at,
    'signup_open', private.signup_mode() = 'undangan',
    'pair_possible', private.live_account_count() + private.reserved_seats(g.id) + 2 <= private.signup_cap());
end $$;

-- Dipanggil di withUser user baru SETELAH akun diamankan: membuat rumah tangga dari undangan beta.
-- Mode tutup menolak tanpa menghabiskan token. Pilihan Berdua tanpa tempat = seats_unavailable
-- (tidak ada yang berubah; pemanggil menawarkan Sendiri).
create function api.redeem_beta_invite(
  p_token_hash bytea, p_display_name text, p_payday smallint, p_seats smallint
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid   uuid := private.require_user();
  v_email text;
  g       app.signup_grants%rowtype;
  v_hh    uuid;
begin
  perform pg_catalog.set_config('app.grant_token_hash', pg_catalog.encode(p_token_hash, 'hex'), true);
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('dompetku.user_cap'));
  select * into g from app.signup_grants where token_hash = p_token_hash for update;
  if g.id is null or g.used_at is not null or g.revoked_at is not null or g.expires_at <= app.now() then
    raise exception using errcode = 'DK404', message = 'invitation_not_found';
  end if;
  v_email := private.user_email(v_uid);
  if v_email is distinct from g.email then
    raise exception using errcode = 'DK422', message = 'invitation_email_mismatch';
  end if;
  if private.signup_mode() <> 'undangan' then
    raise exception using errcode = 'DK422', message = 'signup_closed';
  end if;
  if p_seats is null or p_seats not in (1, 2) then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'seats';
  end if;
  if p_payday is not null and p_payday not between 1 and 31 then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'payday_rule';
  end if;
  if private.live_account_count() + private.reserved_seats(g.id) + p_seats > private.signup_cap() then
    raise exception using errcode = 'DK422', message = case when p_seats = 2 then 'seats_unavailable' else 'user_limit' end;
  end if;
  v_hh := private.provision_user(v_uid, p_display_name, null, null, g.id, p_payday, p_seats);
  return jsonb_build_object('household_id', v_hh);
end $$;

-- ===== Layar pengelola =====
create function api.admin_signup_overview() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid  uuid := private.require_user();
  v_live int;
  v_res  int;
  v_cap  int;
begin
  if not private.is_service_admin(v_uid) then
    raise exception using errcode = 'DK404', message = 'not_found';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('dompetku.user_cap'));
  v_live := private.live_account_count();
  v_res  := private.reserved_seats();
  v_cap  := private.signup_cap();
  return jsonb_build_object('mode', private.signup_mode(), 'max_accounts', v_cap,
    'used', v_live, 'reserved', v_res, 'available', greatest(0, v_cap - v_live - v_res));
end $$;

create function api.admin_list_signup_invites()
returns table (id uuid, email text, seats smallint, source text, status text,
               created_at timestamptz, expires_at timestamptz, used_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_service_admin(private.require_user()) then
    raise exception using errcode = 'DK404', message = 'not_found';
  end if;
  return query
  select g.id, g.email, g.seats, g.source,
         case when g.used_at is not null then 'used'
              when g.revoked_at is not null then 'revoked'
              when g.expires_at <= app.now() then 'expired'
              else 'open' end,
         g.created_at, g.expires_at, g.used_at
    from app.signup_grants g
   order by g.created_at desc, g.id
   limit 100;
end $$;

create function api.admin_set_signup_mode(p_mode text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.require_user();
begin
  if not private.is_service_admin(v_uid) then
    raise exception using errcode = 'DK404', message = 'not_found';
  end if;
  if p_mode is null or p_mode not in ('tutup', 'undangan') then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'mode';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('dompetku.user_cap'));
  perform private.write_setting('signup_mode', p_mode);
  perform private.admin_audit(v_uid, 'signup_mode_changed', jsonb_build_object('status', p_mode));
end $$;

create function api.admin_set_max_accounts(p_cap int) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.require_user();
begin
  if not private.is_service_admin(v_uid) then
    raise exception using errcode = 'DK404', message = 'not_found';
  end if;
  if p_cap is null or p_cap not between 1 and 10000 then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'max_accounts';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('dompetku.user_cap'));
  if p_cap < private.live_account_count() + private.reserved_seats() then
    raise exception using errcode = 'DK422', message = 'cap_below_usage';
  end if;
  perform private.write_setting('max_accounts', p_cap::text);
  perform private.admin_audit(v_uid, 'signup_cap_changed', jsonb_build_object('count', p_cap));
end $$;

-- ===== Admisi dan pembuatan rumah tangga =====
-- tg_user_admission tidak berubah (0172): mode 'tutup' menolak, mode 'undangan' butuh undangan pasangan
-- atau izin terbuka untuk email itu. Pemakaian izin hanya lewat api.redeem_beta_invite.
drop function private.provision_user(uuid, text, uuid, text);
create function private.provision_user(
  p_user_id uuid, p_display_name text, p_household_id uuid, p_expected_email text,
  p_grant_id uuid default null, p_payday smallint default null, p_seats smallint default 2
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
      -- Rumah tangga baru: hanya dari undangan beta terbuka untuk email ini (mode 'undangan').
      select g.id into v_grant from app.signup_grants g
       where g.id = p_grant_id and g.email = v_email and g.used_at is null and g.revoked_at is null
         and g.expires_at > app.now()
       for update;
      if v_grant is null or private.signup_mode() <> 'undangan' then
        raise exception using errcode = 'DK422', message = 'household_exists';
      end if;
      update app.signup_grants set used_at = app.now(), used_by = p_user_id where id = v_grant;
    end if;
    insert into app.households (name, wa_enabled, price_feed_enabled, founding, partner_seat_reserved)
    values ('Rumah', v_first, v_first, v_first, coalesce(p_seats, 2) = 2) returning id into v_hh;
    insert into app.spaces (household_id, kind, payday_rule) values (v_hh, 'shared', p_payday)
      returning id into v_shared;
    v_rule := p_payday;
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
    -- Pasangan bergabung: tempat yang dipesan untuknya menjadi akun.
    update app.households set partner_seat_reserved = false where id = v_hh;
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

-- Undangan pasangan: tempat dipesan bila rumah tangga belum memesannya (Sendiri); batas dua orang per
-- rumah tangga tetap. Dihitung di bawah kunci yang sama dengan pendaftaran.
grant execute on function private.provision_user(uuid, text, uuid, text, uuid, smallint, smallint) to dompetku_api;

create or replace function api.create_invitation(p_email text, p_token_hash bytea) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_user();
  v_hh  uuid;
  v_res boolean;
  v_id  uuid;
  v_now timestamptz := app.now();
begin
  select s.household_id into v_hh
    from app.spaces s join app.space_members m on m.space_id = s.id
   where s.kind = 'shared' and m.user_id = v_uid and m.role = 'owner';
  if v_hh is null then
    raise exception using errcode = 'DK404', message = 'household_not_found';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('dompetku.user_cap'));
  if (select count(*) from app.space_members m join app.spaces s on s.id = m.space_id
      where s.kind = 'shared' and s.household_id = v_hh) >= 2 then
    raise exception using errcode = 'DK422', message = 'user_limit';
  end if;
  -- Undangan terbuka yang kedaluwarsa dicabut otomatis; yang masih berlaku menolak undangan baru
  -- (pakai api.resend_invitation untuk mengganti).
  update app.invitations set revoked_at = v_now, revoke_reason = 'expired'
   where household_id = v_hh and used_at is null and revoked_at is null and expires_at <= v_now;
  select h.partner_seat_reserved into v_res from app.households h where h.id = v_hh;
  if not v_res and private.live_account_count() + private.reserved_seats() + 1 > private.signup_cap() then
    raise exception using errcode = 'DK422', message = 'user_limit';
  end if;
  insert into app.invitations (household_id, email, token_hash, created_by, created_at, expires_at)
  values (v_hh, lower(btrim(p_email)), p_token_hash, v_uid, v_now, v_now + interval '72 hours')
  returning id into v_id;
  return jsonb_build_object('invitation_id', v_id, 'expires_at', v_now + interval '72 hours');
end $$;

-- ===== Tanggal gajian =====
-- Awal label L (tanggal 1 bulan L): hari gajian efektif bulan L-1 menurut aturan label L-1, atau
-- tanggal 1 bulan L bila aturan itu kosong. Bila aturan berubah di label L-1 (r(L-1) <> r(L-2)),
-- aturan baru bisa jatuh sebelum atau sama dengan awal label sebelumnya (mis. 31 ke 1: gajian 1 Januari
-- bergeser ke 31 Desember atau lebih awal). Awal dipaksa naik tegas (paling cepat sehari sesudah awal
-- label sebelumnya), sehingga label tidak pernah kosong, terbalik, bercelah, atau tumpang tindih.
-- Rekursi hanya mengikuti rantai perubahan beruntun (dibatasi 24 label).
create function app.label_start(p_space_id uuid, p_label date, p_depth int default 0) returns date
language plpgsql stable set search_path = '' as $$
declare
  v_label date := p_label - (extract(day from p_label)::int - 1);
  v_pm    date := (v_label - interval '1 month')::date;
  v_a     smallint;
  v_b     smallint;
  v_raw   date;
begin
  v_a   := app.payday_rule_for(p_space_id, v_pm);
  v_raw := case when v_a is null then v_label else app.effective_payday(v_a, v_pm) end;
  if p_depth < 24 then
    v_b := app.payday_rule_for(p_space_id, (v_pm - interval '1 month')::date);
    if v_a is distinct from v_b then
      return greatest(v_raw, app.label_start(p_space_id, v_pm, p_depth + 1) + 1);
    end if;
  end if;
  return v_raw;
end $$;
grant execute on function app.label_start(uuid, date, int) to dompetku_web, dompetku_api, dompetku_auditor;

create or replace function app.period_of_label(p_space_id uuid, p_label_month date)
returns table (starts_on date, ends_on date, holidays_known boolean)
language plpgsql stable set search_path = '' as $$
declare
  v_label date;
  v_start date;
  v_end   date;
begin
  if p_label_month is null then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'label_month';
  end if;
  v_label := p_label_month - (extract(day from p_label_month)::int - 1);
  v_start := app.label_start(p_space_id, v_label);
  v_end   := app.label_start(p_space_id, (v_label + interval '1 month')::date) - 1;
  -- Aturan kosong di label sebelumnya dan label ini = batas kalender, libur tidak dipakai (sama dengan 0172).
  if app.payday_rule_for(p_space_id, v_label) is null
     and app.payday_rule_for(p_space_id, (v_label - interval '1 month')::date) is null then
    return query select v_start, v_end, true;
    return;
  end if;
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
begin
  if p_on is null then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'on';
  end if;
  v_m := p_on - (extract(day from p_on)::int - 1);
  -- Label terbesar (m+2 .. m-1) yang awalnya <= p_on; awal label naik tegas, jadi itulah labelnya.
  v_label := (v_m - interval '1 month')::date;
  foreach v_l in array array[(v_m + interval '2 month')::date, (v_m + interval '1 month')::date, v_m] loop
    if app.label_start(p_space_id, v_l) <= p_on then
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

-- Ubah tanggal gajian ruang (aturan siapa boleh: private.may_set_payday). Bebas selama ruang belum punya
-- anggaran atau tagihan; sesudahnya berlaku mulai label periode berikutnya. Hasil menyebut tanggal
-- gajian pertama dengan aturan baru (first_payday), atau 'now' bila langsung.
create or replace function api.set_payday_rule(p_space_id uuid, p_rule smallint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid   uuid := private.require_user();
  v_next  date;
begin
  perform app.assert_member(p_space_id);
  if not private.may_set_payday(p_space_id, v_uid) then
    raise exception using errcode = 'DK404', message = 'space_not_found';
  end if;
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
  return jsonb_build_object('effective', 'next', 'effective_label', v_next,
    'first_payday', app.label_start(p_space_id, (v_next + interval '1 month')::date));
end $$;

-- Keadaan tanggal gajian untuk layar Pengaturan: aturan sekarang, perubahan yang menunggu, apakah
-- perubahan berlaku langsung, dan periode berjalan.
create function api.payday_rule_info(p_space_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid   uuid := private.require_user();
  v_rule  smallint;
  c       app.space_payday_changes%rowtype;
  p       record;
begin
  perform app.assert_member(p_space_id);
  select s.payday_rule into v_rule from app.spaces s where s.id = p_space_id;
  select * into c from app.space_payday_changes x
   where x.space_id = p_space_id and x.effective_label > (select pp.label_month from app.pay_period(p_space_id, app.today()) pp)
   order by x.effective_label limit 1;
  select * into p from app.pay_period(p_space_id, app.today());
  return jsonb_build_object(
    'rule', coalesce((select x.rule from app.space_payday_changes x
                       where x.space_id = p_space_id and x.effective_label <= p.label_month
                       order by x.effective_label desc limit 1), v_rule),
    'can_change', private.may_set_payday(p_space_id, v_uid),
    'immediate', not exists (select 1 from app.budgets b where b.space_id = p_space_id)
                 and not exists (select 1 from app.bills b where b.space_id = p_space_id),
    'pending', case when c.space_id is null then null
                    else jsonb_build_object('rule', c.rule, 'effective_label', c.effective_label,
                           'first_payday', app.label_start(p_space_id, (c.effective_label + interval '1 month')::date)) end,
    'period', jsonb_build_object('starts_on', p.starts_on, 'ends_on', p.ends_on));
end $$;

-- ===== Hapus akun dan retensi email undangan beta =====
-- Email undangan beta tidak boleh tertinggal sesudah akunnya dihapus (jobs.purge_closed_accounts), dan
-- undangan yang tidak pernah dipakai (kedaluwarsa atau dicabut) tidak menyimpan email tanpa batas:
-- jobs.purge_beta_invites mengganti emailnya 30 hari sesudah kedaluwarsa atau dicabut. Hanya baris
-- undangan beta (token_hash terisi); izin lama 0172 tanpa token tidak disentuh. Penanda anonim:
-- 'hapus-<id>@dompetku.invalid' (unik per baris, lolos CHECK email).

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
      -- 0173: email di app.signup_grants (undangan beta) ikut diganti, juga sebelum auth."user"
      -- dianonimkan. Yang masih terbuka dicabut dulu supaya tidak memegang tempat atau bisa dipakai.
      -- Jumlah tempat tidak berubah: hanya undangan terbuka yang dihitung dan itu hanya berkurang.
      update app.signup_grants g
         set revoked_at = case when g.used_at is null then coalesce(g.revoked_at, app.now()) else g.revoked_at end,
             email = 'hapus-' || g.id::text || '@dompetku.invalid'
       where g.used_by = v_c.user_id
          or g.email = (select pg_catalog.lower(u.email) from auth."user" u where u.id = v_c.user_id);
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

create function jobs.purge_beta_invites() returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_n int;
begin
  update app.signup_grants g
     set email = 'hapus-' || g.id::text || '@dompetku.invalid'
   where g.token_hash is not null
     and g.used_at is null
     and g.email not like 'hapus-%@dompetku.invalid'
     and least(g.expires_at, coalesce(g.revoked_at, g.expires_at)) < app.now() - interval '30 days';
  get diagnostics v_n = row_count;
  return v_n;
end $$;
revoke all on function jobs.purge_beta_invites() from public;
grant execute on function jobs.purge_beta_invites() to dompetku_worker;

select private.own_api_functions();

-- migrate:down
-- Hanya lokal/CI (BSD §12: maju-saja di produksi). Ditolak bila app.settings env = 'prod'
-- (nilai bawaan dari 0001); CI/lokal mengubah env dulu sebelum rollback. Peristiwa audit baru bersifat
-- append-only: rollback gagal bila sudah ada barisnya (tes tidak membiarkannya).
do $$
begin
  if (select s.value from app.settings s where s.key = 'env') = 'prod' then
    raise exception using errcode = 'DK500', message = 'migrate_down_blocked_prod';
  end if;
end $$;

-- 0173: kembalikan purge_closed_accounts ke definisi 0168 dan buang job retensi undangan beta.
drop function jobs.purge_beta_invites();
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

drop function api.payday_rule_info(uuid);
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
create or replace function api.set_payday_rule(p_space_id uuid, p_rule smallint) returns jsonb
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
drop function app.label_start(uuid, date, int);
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
drop function private.provision_user(uuid, text, uuid, text, uuid, smallint, smallint);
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

grant execute on function private.provision_user(uuid, text, uuid, text) to dompetku_api;
drop function api.admin_set_max_accounts(int);
drop function api.admin_set_signup_mode(text);
drop function api.admin_list_signup_invites();
drop function api.admin_signup_overview();
drop function api.redeem_beta_invite(bytea, text, smallint, smallint);
drop function api.beta_invite_peek(bytea);
drop function api.resend_beta_invite(uuid, bytea);
drop function api.revoke_beta_invite(uuid);
drop function api.create_beta_invite(text, bytea, smallint);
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
drop function private.may_set_payday(uuid, uuid);
drop function private.user_email(uuid);
drop function private.email_registered(text);
drop function private.admin_audit(uuid, text, jsonb);
drop function private.signup_mode();
drop function private.write_setting(text, text);
drop function private.reserved_seats(uuid);
drop policy by_token_use on app.signup_grants;
drop policy by_token on app.signup_grants;
alter table audit.events drop constraint events_event_check;
alter table audit.events add constraint events_event_check check (event in (
  'login_success', 'login_failed', 'logout', 'step_up',
  'password_reset_requested', 'password_reset_done',
  'factor_added', 'factor_removed', 'recovery_code_used', 'recovery_codes_regenerated',
  'session_revoked', 'invitation_created', 'invitation_revoked', 'invitation_declined',
  'invitation_accepted', 'space_member_change', 'unfinished_user_purged',
  'export', 'space_move', 'entry_purged', 'purge_voided', 'db_manual_access', 'deploy',
  'wa_linked', 'wa_unlinked',
  'account_deletion_requested', 'account_deletion_cancelled', 'account_closed'));
create or replace function audit.log(
  p_event text, p_ip inet default null, p_user_agent text default null,
  p_space_id uuid default null, p_meta jsonb default '{}'::jsonb
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_event in ('space_member_change', 'unfinished_user_purged', 'entry_purged', 'purge_voided',
                 'db_manual_access', 'deploy', 'wa_linked', 'wa_unlinked',
                 'account_deletion_requested', 'account_deletion_cancelled', 'account_closed') then
    raise exception using errcode = 'DK422', message = 'audit_event_reserved';
  end if;
  insert into audit.events (event, user_id, ip, user_agent, space_id, meta)
  values (p_event, app.current_user_id(), p_ip, left(p_user_agent, 200),
          case when p_space_id = any (app.my_space_ids()) then p_space_id end,
          coalesce(p_meta, '{}'::jsonb));
end $$;
alter table app.signup_grants drop column source, drop column seats, drop column token_hash;
alter table app.households drop column partner_seat_reserved;
select private.own_api_functions();
