-- migrate:up
-- Hapus akun (UU PDP; docs/design/pengaturan-bingkai.md, disetujui pemilik 2026-12-12):
-- anonimisasi + penutupan akun, bukan hard delete (semua FK ke auth."user" on delete restrict,
-- ledger append-only, dan pasangan berbagi ruang Bersama).
--
-- Alur:
--   1. api.request_account_deletion(): menandai akun, masa tenggang 30 hari, WhatsApp diputus.
--      Sesi dicabut dan kata sandi diverifikasi oleh web (Better Auth), bukan di sini.
--   2. Selama tenggang pengguna masih bisa masuk dan api.cancel_account_deletion().
--   3. jobs.purge_closed_accounts() (worker, harian): sesudah purge_after, seluruh isi ruang
--      Pribadi dihapus, kredensial dan data pribadi dibuang, email/nama dianonimkan. Entri
--      pengguna di ruang Bersama tetap ada; namanya menjadi "Pengguna terhapus".
-- Cadangan tidak dibersihkan; kedaluwarsa mengikuti retensi (dinyatakan di kebijakan privasi).

create table app.account_closures (
  user_id       uuid primary key references auth."user" (id) on delete restrict,
  requested_at  timestamptz not null default now(),
  purge_after   timestamptz not null,
  cancelled_at  timestamptz,
  anonymized_at timestamptz,
  check (purge_after = requested_at + interval '30 days'),
  check (cancelled_at is null or anonymized_at is null)
);
alter table app.account_closures enable row level security;
alter table app.account_closures force row level security;
create policy own_read on app.account_closures for select to dompetku_web, dompetku_api
  using (user_id = app.current_user_id());
create policy own_write on app.account_closures for all to dompetku_api
  using (user_id = app.current_user_id())
  with check (user_id = app.current_user_id());
revoke all on app.account_closures from public;
grant select on app.account_closures to dompetku_web, dompetku_auditor;
grant select, insert, update, delete on app.account_closures to dompetku_api;

-- ===== Audit: tiga event sistem baru =====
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

-- Hanya tiga event hapus akun, tanpa data pribadi.
create function private.closure_audit(p_user_id uuid, p_event text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_event not in ('account_deletion_requested', 'account_deletion_cancelled', 'account_closed') then
    raise exception using errcode = 'DK422', message = 'audit_event_reserved';
  end if;
  insert into audit.events (user_id, event) values (p_user_id, p_event);
end $$;
grant execute on function private.closure_audit(uuid, text) to dompetku_api;

-- Email tetap tidak boleh berubah, kecuali anonimisasi akun tertutup (dompetku.purge = on, diset
-- hanya oleh jobs.purge_closed_accounts).
create or replace function private.tg_user_email_immutable() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.email is distinct from old.email
     and coalesce(pg_catalog.current_setting('dompetku.purge', true), '') <> 'on' then
    raise exception using errcode = 'DK422', message = 'email_immutable';
  end if;
  return new;
end $$;

-- ===== API =====
-- Status penutupan akun sendiri: 'none' | 'pending' | 'cancelled'.
create function api.get_account_closure()
returns table (status text, requested_at timestamptz, purge_after timestamptz)
language plpgsql stable set search_path = '' as $$
declare
  v_uid uuid := app.current_user_id();
begin
  if v_uid is null then
    raise exception using errcode = 'DK401', message = 'unauthenticated';
  end if;
  return query
    select case when c.user_id is null then 'none'
                when c.cancelled_at is not null then 'cancelled'
                else 'pending' end,
           c.requested_at, c.purge_after
    from (select 1) x left join app.account_closures c on c.user_id = v_uid;
end $$;

-- Pemilik (owner_email) tidak boleh menghapus akun dari UI. DEFINER milik owner karena
-- dompetku_api tidak membaca skema auth.
create function private.is_owner_account(p_user_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from auth."user" u join app.settings s on s.key = 'owner_email' and s.value = u.email
     where u.id = p_user_id)
$$;
grant execute on function private.is_owner_account(uuid) to dompetku_api;

create function api.request_account_deletion() returns jsonb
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

create function api.cancel_account_deletion() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_user();
  v_n   int;
begin
  update app.account_closures c set cancelled_at = app.now()
   where c.user_id = v_uid and c.cancelled_at is null and c.anonymized_at is null;
  get diagnostics v_n = row_count;
  if v_n = 0 then
    raise exception using errcode = 'DK404', message = 'not_found';
  end if;
  perform private.closure_audit(v_uid, 'account_deletion_cancelled');
  return jsonb_build_object('status', 'cancelled');
end $$;

-- ===== Purge ruang Pribadi =====
-- Menghapus seluruh isi satu ruang Pribadi (urutan anak dulu). Ruang dan baris tombstone tetap
-- (tanpa data pribadi). Dipanggil hanya oleh jobs.purge_closed_accounts.
create function private.purge_personal_space(p_space_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from app.spaces s where s.id = p_space_id and s.kind = 'personal') then
    raise exception using errcode = 'DK422', message = 'not_personal_space';
  end if;
  perform pg_catalog.set_config('dompetku.purge', 'on', true);

  delete from app.split_shares  where space_id = p_space_id;
  delete from app.settlements   where space_id = p_space_id;
  delete from app.splits        where space_id = p_space_id;
  delete from app.bill_occurrences where space_id = p_space_id;
  -- entry_lines, entry_history, entry_attachments ikut terhapus lewat ON DELETE CASCADE; trigger
  -- append-only mengizinkan DELETE selama dompetku.purge = on.
  update app.entries set reimburses_entry_id = null
   where space_id = p_space_id and reimburses_entry_id is not null;
  delete from app.entries       where space_id = p_space_id;
  delete from app.stock_trades  where space_id = p_space_id;
  delete from app.stock_holdings where space_id = p_space_id;
  delete from app.stock_prices  where space_id = p_space_id;
  delete from app.asset_details where space_id = p_space_id;
  delete from app.bills         where space_id = p_space_id;
  delete from app.budgets       where space_id = p_space_id;
  delete from app.goals         where space_id = p_space_id;
  delete from app.debts         where space_id = p_space_id;
  delete from app.contacts      where space_id = p_space_id;
  delete from app.trips         where space_id = p_space_id;
  delete from app.no_spend_days where space_id = p_space_id;
  delete from app.net_worth_snapshots where space_id = p_space_id;
  delete from app.nw_dirty      where space_id = p_space_id;
  delete from app.subscription_dismissals where space_id = p_space_id;
  update app.categories set parent_id = null where space_id = p_space_id;
  delete from app.categories    where space_id = p_space_id;
  delete from app.accounts      where space_id = p_space_id;

  perform pg_catalog.set_config('dompetku.purge', 'off', true);
end $$;

create function jobs.purge_closed_accounts() returns int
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
grant execute on function jobs.purge_closed_accounts() to dompetku_worker;

select private.own_api_functions();

-- migrate:down
-- Hanya lokal/CI (BSD §12: maju-saja di produksi). Ditolak bila app.settings env = 'prod'.
do $$
begin
  if (select s.value from app.settings s where s.key = 'env') = 'prod' then
    raise exception using errcode = 'DK500', message = 'migrate_down_blocked_prod';
  end if;
end $$;
create or replace function private.tg_user_email_immutable() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.email is distinct from old.email then
    raise exception using errcode = 'DK422', message = 'email_immutable';
  end if;
  return new;
end $$;
-- audit.events append-only: rollback lokal gagal bila sudah ada baris tiga event baru (tes tidak membiarkannya).
alter table audit.events drop constraint events_event_check;
alter table audit.events add constraint events_event_check check (event in (
  'login_success', 'login_failed', 'logout', 'step_up',
  'password_reset_requested', 'password_reset_done',
  'factor_added', 'factor_removed', 'recovery_code_used', 'recovery_codes_regenerated',
  'session_revoked', 'invitation_created', 'invitation_revoked', 'invitation_declined',
  'invitation_accepted', 'space_member_change', 'unfinished_user_purged',
  'export', 'space_move', 'entry_purged', 'purge_voided', 'db_manual_access', 'deploy',
  'wa_linked', 'wa_unlinked'));
create or replace function audit.log(
  p_event text, p_ip inet default null, p_user_agent text default null,
  p_space_id uuid default null, p_meta jsonb default '{}'::jsonb
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_event in ('space_member_change', 'unfinished_user_purged', 'entry_purged', 'purge_voided',
                 'db_manual_access', 'deploy', 'wa_linked', 'wa_unlinked') then
    raise exception using errcode = 'DK422', message = 'audit_event_reserved';
  end if;
  insert into audit.events (event, user_id, ip, user_agent, space_id, meta)
  values (p_event, app.current_user_id(), p_ip, left(p_user_agent, 200),
          case when p_space_id = any (app.my_space_ids()) then p_space_id end,
          coalesce(p_meta, '{}'::jsonb));
end $$;
drop function jobs.purge_closed_accounts();
drop function private.purge_personal_space(uuid);
drop function api.cancel_account_deletion();
drop function api.request_account_deletion();
drop function api.get_account_closure();
drop function private.is_owner_account(uuid);
drop function private.closure_audit(uuid, text);
drop table app.account_closures;
