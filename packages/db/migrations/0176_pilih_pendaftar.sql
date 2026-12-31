-- migrate:up
-- Layar pengelola "Pilih pendaftar" (PR 6 dari #131): daftar tunggu beta (beta.waitlist, 0174) dipilih
-- pengelola layanan dan dikirimi undangan lewat jalur 0173 (app.signup_grants, kunci advisory
-- 'dompetku.user_cap', berlaku 7 hari, sekali pakai). Tanpa tabel baru.
--   * private.waitlist_for_admin / private.waitlist_seats: pembaca daftar tunggu (DEFINER milik
--     dompetku_owner; beta.waitlist dikunci RLS tanpa policy dan hanya dompetku_owner yang bisa membacanya).
--   * api.admin_waitlist(): baris yang sudah dikonfirmasi, paling lama dulu, dengan status
--     'ready' | 'registered' (sudah punya akun) | 'invited' (undangan terbuka), plus sisa tempat.
--   * api.create_waitlist_invite(email, hash token): jumlah tempat DIAMBIL DARI DAFTAR TUNGGU di server,
--     bukan dari argumen; source = 'waitlist'. Satu orang per panggilan supaya kegagalan satu orang tidak
--     membatalkan yang lain; kirim ulang memakai api.resend_beta_invite (0173) yang mempertahankan source.
--   * Audit: beta_invite_created dengan {count, via='waitlist'}; tidak pernah memuat alamat email.
create function private.waitlist_for_admin()
returns table (email text, seats smallint, confirmed_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select w.email, w.seats, w.confirmed_at from beta.waitlist w order by w.confirmed_at, w.email
$$;

create function private.waitlist_seats(p_email text) returns smallint
language sql stable security definer set search_path = '' as $$
  select w.seats from beta.waitlist w where w.email = pg_catalog.lower(pg_catalog.btrim(p_email))
$$;
grant execute on function private.waitlist_for_admin(), private.waitlist_seats(text) to dompetku_api;

create function api.admin_waitlist() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid  uuid := private.require_user();
  v_rows jsonb;
  v_total int;
begin
  if not private.is_service_admin(v_uid) then
    raise exception using errcode = 'DK404', message = 'not_found';
  end if;
  select count(*)::int into v_total from private.waitlist_for_admin();
  select coalesce(jsonb_agg(jsonb_build_object(
           'email', w.email, 'seats', w.seats, 'confirmed_at', w.confirmed_at,
           'status', case
             when private.email_registered(w.email) then 'registered'
             when exists (select 1 from app.signup_grants g
                           where g.email = w.email and g.used_at is null and g.revoked_at is null
                             and g.expires_at > app.now()) then 'invited'
             else 'ready' end) order by w.confirmed_at, w.email), '[]'::jsonb)
    into v_rows
    from (select * from private.waitlist_for_admin() limit 500) w;
  return jsonb_build_object(
    'rows', v_rows, 'total', v_total,
    'mode', private.signup_mode(),
    'free', greatest(0, private.signup_cap() - private.live_account_count() - private.reserved_seats()));
end $$;

create function api.create_waitlist_invite(p_email text, p_token_hash bytea) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid   uuid := private.require_user();
  v_email text := pg_catalog.lower(pg_catalog.btrim(p_email));
  v_seats smallint;
  v_id    uuid;
  v_now   timestamptz := app.now();
begin
  if not private.is_service_admin(v_uid) then
    raise exception using errcode = 'DK404', message = 'not_found';
  end if;
  if p_token_hash is null or length(p_token_hash) <> 32 then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'token';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('dompetku.user_cap'));
  v_seats := private.waitlist_seats(v_email);
  if v_seats is null then
    raise exception using errcode = 'DK422', message = 'not_on_waitlist';
  end if;
  if private.email_registered(v_email) then
    raise exception using errcode = 'DK422', message = 'email_registered';
  end if;
  if exists (select 1 from app.signup_grants g
              where g.email = v_email and g.used_at is null and g.revoked_at is null and g.expires_at > v_now) then
    raise exception using errcode = 'DK422', message = 'invite_open';
  end if;
  if private.live_account_count() + private.reserved_seats() + v_seats > private.signup_cap() then
    raise exception using errcode = 'DK422', message = 'user_limit';
  end if;
  -- Undangan kedaluwarsa yang belum dicabut masih menempati indeks unik "satu terbuka per email".
  update app.signup_grants set revoked_at = v_now
   where email = v_email and used_at is null and revoked_at is null;
  insert into app.signup_grants (email, created_by, created_at, expires_at, token_hash, seats, source)
  values (v_email, v_uid, v_now, v_now + interval '7 days', p_token_hash, v_seats, 'waitlist')
  returning id into v_id;
  perform private.admin_audit(v_uid, 'beta_invite_created',
                              jsonb_build_object('count', v_seats, 'via', 'waitlist'));
  return jsonb_build_object('invite_id', v_id, 'seats', v_seats, 'expires_at', v_now + interval '7 days');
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

drop function api.create_waitlist_invite(text, bytea);
drop function api.admin_waitlist();
drop function private.waitlist_seats(text);
drop function private.waitlist_for_admin();
