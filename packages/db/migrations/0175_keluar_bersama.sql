-- migrate:up
-- PR 5 dari rancangan #131: keluar dari Bersama. Bersama yang berpisah dibekukan menjadi arsip baca saja untuk
-- kedua orang; masing-masing mendapat Bersama baru yang kosong. Semuanya satu transaksi.
--
-- 1. app.spaces.closed_at/closed_by/closed_reason: ruang Bersama ditutup (arsip). Indeks satu Bersama per rumah
--    tangga menjadi parsial untuk ruang yang belum ditutup. Baris app.space_members TIDAK dihapus: membaca arsip
--    memakai keanggotaan yang sama.
-- 2. Penolak tulis: satu trigger (private.tg_space_archived_guard) di setiap tabel app yang punya kolom space_id,
--    dikecualikan hanya saat dompetku.purge hidup (hapus akun tuntas). Tes katalog gagal bila ada tabel baru
--    ber-space_id tanpa trigger itu. app.spaces sendiri dijaga trigger terpisah.
-- 3. private.separate_shared: pisah dua orang (atau lepaskan tempat pasangan yang tidak pernah bergabung).
--    Yang pergi pindah ke rumah tangga baru (bendera WhatsApp dan harga disalin, bukan founding); yang tinggal
--    tetap di rumah tangganya. Keduanya mendapat Bersama baru yang kosong (kategori bawaan), porsi Tujuan Bersama
--    diakhiri, undangan pasangan terbuka dicabut, tempat yang dipesan dilepas. Kunci user_cap yang sama dengan
--    pendaftaran dan undangan menyerialkan keluar, undangan diterima, dan hapus akun.
-- 4. api.leave_overview / leave_shared / remove_partner / list_archives / separation_notices / ack_separation_notice
--    dan api.join_partner (akun yang sudah ada bergabung ke pasangan; Pribadinya utuh, Bersama lamanya jadi arsip
--    bila ada isinya).
-- 5. api.request_account_deletion memisahkan pasangan pada hari permintaan; arsip dihapus oleh purge_dead_shared
--    sesudah kedua orang dianonimkan (sudah ada).
-- 6. Pekerjaan terjadwal, undangan, mode Sendiri, dan Review berdua melewati arsip.

-- ===== 1. Kolom penutup ruang =====
alter table app.spaces
  add column closed_at timestamptz,
  add column closed_by uuid references auth."user" (id) on delete restrict,
  add column closed_reason text;
alter table app.spaces add constraint spaces_closed_check check (
  (closed_at is null) = (closed_reason is null)
  and (closed_at is null or kind = 'shared')
  and (closed_reason is null or closed_reason in ('left', 'removed', 'account_deletion', 'joined_other')));
create index on app.spaces (closed_by);
drop index app.spaces_one_shared;
create unique index spaces_one_shared on app.spaces (household_id) where kind = 'shared' and closed_at is null;

alter table app.goal_share_plans drop constraint goal_share_plans_ended_reason_check;
alter table app.goal_share_plans add constraint goal_share_plans_ended_reason_check
  check (ended_reason = any (array['replaced', 'stopped', 'account_closed', 'space_closed']));

-- ===== 2. Penolak tulis di arsip =====
create function private.tg_space_archived_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_sp uuid;
  v_closed timestamptz;
begin
  if coalesce(pg_catalog.current_setting('dompetku.purge', true), 'off') = 'on' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  v_sp := (pg_catalog.to_jsonb(case when tg_op = 'DELETE' then old else new end) ->> 'space_id')::uuid;
  -- Kunci baris ruang (FOR KEY SHARE) supaya penulisan yang berjalan bersamaan dengan
  -- separate_shared (FOR UPDATE) menunggu atau gagal: tidak ada tulisan lolos ke arsip.
  select s.closed_at into v_closed from app.spaces s where s.id = v_sp for key share;
  if v_closed is not null then
    raise exception using errcode = 'DK422', message = 'space_archived';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;

create function private.tg_space_close_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(pg_catalog.current_setting('dompetku.purge', true), 'off') = 'on' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if old.closed_at is not null then
    raise exception using errcode = 'DK422', message = 'space_archived';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
create trigger a_space_close_guard before update or delete on app.spaces
  for each row execute function private.tg_space_close_guard();

do $$
declare
  r record;
begin
  for r in
    select c.relname from pg_catalog.pg_class c
      join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      join pg_catalog.pg_attribute a on a.attrelid = c.oid and a.attname = 'space_id' and not a.attisdropped
     where n.nspname = 'app' and c.relkind in ('r', 'p') and not c.relispartition
     order by c.relname
  loop
    execute pg_catalog.format(
      'create trigger a_space_archived_guard before insert or update or delete on app.%I '
      'for each row execute function private.tg_space_archived_guard()', r.relname);
  end loop;
end $$;

-- Pemberitahuan untuk pasangan: hanya siapa yang berpisah dan kapan (tanpa isi keuangan).
create table app.separation_notices (
  id               uuid primary key default gen_random_uuid(),
  archive_space_id uuid not null references app.spaces (id) on delete restrict,
  user_id          uuid not null references auth."user" (id) on delete restrict,
  by_user          uuid not null references auth."user" (id) on delete restrict,
  created_at       timestamptz not null default now(),
  acked_at         timestamptz,
  unique (archive_space_id, user_id)
);
create index on app.separation_notices (user_id);
create index on app.separation_notices (by_user);
alter table app.separation_notices enable row level security;
alter table app.separation_notices force row level security;
create policy own_read on app.separation_notices for select to dompetku_web, dompetku_api
  using (user_id = app.current_user_id());
create policy own_write on app.separation_notices for all to dompetku_api
  using (user_id = app.current_user_id()) with check (user_id = app.current_user_id());
create policy auditor_read on app.separation_notices for select to dompetku_auditor using (true);
revoke all on app.separation_notices from public;
grant select on app.separation_notices to dompetku_web, dompetku_auditor;
grant select, insert, update, delete on app.separation_notices to dompetku_api;

alter table audit.events drop constraint events_event_check;
alter table audit.events add constraint events_event_check check (event in (
'login_success', 'login_failed', 'logout', 'step_up', 'password_reset_requested', 'password_reset_done', 'factor_added', 'factor_removed', 'recovery_code_used', 'recovery_codes_regenerated', 'session_revoked', 'invitation_created', 'invitation_revoked', 'invitation_declined', 'invitation_accepted', 'space_member_change', 'unfinished_user_purged', 'export', 'space_move', 'entry_purged', 'purge_voided', 'db_manual_access', 'deploy', 'wa_linked', 'wa_unlinked', 'account_deletion_requested', 'account_deletion_cancelled', 'account_closed', 'beta_invite_created', 'beta_invite_revoked', 'signup_mode_changed', 'signup_cap_changed', 'space_separated'));

-- ===== 3. Pisah =====
-- Bersama berisi (ada akun, entri, dompet, dan sebagainya) selain kategori bawaan.
create function private.space_has_content(p_space_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from app.accounts a where a.space_id = p_space_id)
      or exists (select 1 from app.entries e where e.space_id = p_space_id)
      or exists (select 1 from app.bills b where b.space_id = p_space_id)
      or exists (select 1 from app.budgets b where b.space_id = p_space_id)
      or exists (select 1 from app.goals g where g.space_id = p_space_id)
      or exists (select 1 from app.debts d where d.space_id = p_space_id)
      or exists (select 1 from app.splits s where s.space_id = p_space_id)
      or exists (select 1 from app.trips t where t.space_id = p_space_id)
      or exists (select 1 from app.contacts c where c.space_id = p_space_id)
$$;

-- Satu Bersama baru yang kosong untuk satu anggota. Kategori bawaan dibuat trigger sebagai anggota itu.
create function private.new_shared_space(p_household uuid, p_user uuid, p_payday smallint) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id   uuid;
  v_prev text := pg_catalog.current_setting('app.user_id', true);
begin
  insert into app.spaces (household_id, kind, payday_rule) values (p_household, 'shared', p_payday)
    returning id into v_id;
  perform pg_catalog.set_config('app.user_id', p_user::text, true);
  insert into app.space_members (space_id, user_id, role) values (v_id, p_user, 'owner');
  perform pg_catalog.set_config('app.user_id', coalesce(v_prev, ''), true);
  return v_id;
end $$;

-- p_leaver pergi, p_by yang menekan (sama bila keluar sendiri, pemilik bila mengeluarkan pasangan).
-- Hasil: {status: 'separated'|'released'|'already', ...}. Idempoten: Bersama yang sudah ditutup = 'already'.
create function private.separate_shared(p_space_id uuid, p_leaver uuid, p_by uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_sp      app.spaces%rowtype;
  v_members uuid[];
  v_stayer  uuid;
  v_hh      app.households%rowtype;
  v_hh2     uuid;
  v_new_st  uuid;
  v_new_lv  uuid;
  v_now     timestamptz := app.now();
  v_notify  uuid;
begin
  perform private.require_read_committed();
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('dompetku.user_cap'));
  select * into v_sp from app.spaces s where s.id = p_space_id for update;
  if not found or v_sp.kind <> 'shared' then
    raise exception using errcode = 'DK404', message = 'space_not_found';
  end if;
  if v_sp.closed_at is not null then
    return pg_catalog.jsonb_build_object('status', 'already', 'archive_space_id', p_space_id);
  end if;
  select coalesce(pg_catalog.array_agg(m.user_id order by m.user_id), '{}') into v_members
    from app.space_members m where m.space_id = p_space_id;
  if not (p_leaver = any (v_members)) then
    raise exception using errcode = 'DK404', message = 'space_not_found';
  end if;
  select * into v_hh from app.households h where h.id = v_sp.household_id for update;
  -- Undangan pasangan yang masih terbuka dari sebelum berpisah dicabut; tempat yang dipesan dilepas.
  update app.invitations i set revoked_at = v_now, revoke_reason = 'revoked'
   where i.household_id = v_hh.id and i.used_at is null and i.revoked_at is null;
  update app.households set partner_seat_reserved = false where id = v_hh.id;
  if pg_catalog.cardinality(v_members) = 1 then
    return pg_catalog.jsonb_build_object('status', 'released');
  end if;
  select m into v_stayer from pg_catalog.unnest(v_members) m where m <> p_leaver;
  -- Porsi setoran Tujuan Bersama berakhir sebelum ruangnya ditutup (versi tidak dihapus).
  update app.goal_share_plans p set ended_at = v_now, ended_by = p_by, ended_reason = 'space_closed'
   where p.space_id = p_space_id and p.ended_at is null;
  -- Antrean pekerjaan terjadwal untuk ruang ini dibuang sebelum ditutup: arsip tidak ditulis siapa pun.
  delete from app.reminder_deliveries d where d.space_id = p_space_id;
  delete from app.price_refresh_requests q where q.space_id = p_space_id;
  delete from app.nw_dirty d where d.space_id = p_space_id;
  update app.spaces s set closed_at = v_now, closed_by = p_by, closed_reason = p_reason where s.id = p_space_id;
  -- Yang tinggal: Bersama baru di rumah tangga yang sama.
  v_new_st := private.new_shared_space(v_hh.id, v_stayer, v_sp.payday_rule);
  -- Yang pergi: rumah tangga baru (bendera fitur disalin), Pribadinya ikut pindah, lalu Bersama baru.
  insert into app.households (name, payday_rule, wa_enabled, price_feed_enabled, founding, partner_seat_reserved)
  values (v_hh.name, v_hh.payday_rule, v_hh.wa_enabled, v_hh.price_feed_enabled, false, false)
  returning id into v_hh2;
  update app.spaces s set household_id = v_hh2 where s.kind = 'personal' and s.owner_user_id = p_leaver;
  v_new_lv := private.new_shared_space(v_hh2, p_leaver, v_sp.payday_rule);
  v_notify := case when p_by = p_leaver then v_stayer else p_leaver end;
  insert into app.separation_notices (archive_space_id, user_id, by_user, created_at)
  values (p_space_id, v_notify, p_by, v_now);
  insert into audit.events (user_id, event, space_id) values (p_by, 'space_separated', p_space_id);
  return pg_catalog.jsonb_build_object(
    'status', 'separated', 'archive_space_id', p_space_id, 'closed_at', v_now,
    'leaver', p_leaver, 'stayer', v_stayer, 'notify_user', v_notify,
    'new_space_leaver', v_new_lv, 'new_space_stayer', v_new_st);
end $$;
revoke all on function private.separate_shared(uuid, uuid, uuid, text), private.new_shared_space(uuid, uuid, smallint),
  private.space_has_content(uuid) from public;
grant execute on function private.separate_shared(uuid, uuid, uuid, text),
  private.space_has_content(uuid) to dompetku_api;

-- Akun dalam masa hapus akun (permintaan berlaku, belum dibatalkan). Dipakai undangan dan bergabung.
create function private.is_closing(p_user_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from app.account_closures c where c.user_id = p_user_id and c.cancelled_at is null)
$$;
revoke all on function private.is_closing(uuid) from public;
grant execute on function private.is_closing(uuid) to dompetku_api;

-- Pencabutan undangan pasangan milik akun yang meminta hapus akun (dipanggil api.request_account_deletion).
create function private.revoke_closing_invites(p_user_id uuid, p_release_seat boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update app.invitations i set revoked_at = app.now(), revoke_reason = 'revoked'
   where i.created_by = p_user_id and i.used_at is null and i.revoked_at is null;
  if p_release_seat then
    update app.households h set partner_seat_reserved = false
     where h.id in (select sp.household_id from app.spaces sp
                      join app.space_members mm on mm.space_id = sp.id and mm.user_id = p_user_id
                     where sp.kind = 'shared' and sp.closed_at is null);
  end if;
end $$;
revoke all on function private.revoke_closing_invites(uuid, boolean) from public;
grant execute on function private.revoke_closing_invites(uuid, boolean) to dompetku_api;

-- ===== 4. API =====
-- Akibat sebelum konfirmasi: saldo dompet Bersama, patungan belum lunas, pelunasan belum diterima.
create function api.leave_overview(p_space_id uuid) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  v_sp app.spaces%rowtype;
  v_n  int;
begin
  perform app.assert_member(p_space_id);
  select * into v_sp from app.spaces s where s.id = p_space_id;
  if v_sp.kind <> 'shared' or v_sp.closed_at is not null then
    raise exception using errcode = 'DK404', message = 'space_not_found';
  end if;
  select count(*) into v_n from app.space_members m where m.space_id = p_space_id;
  return pg_catalog.jsonb_build_object(
    'space_id', p_space_id,
    'paired', v_n = 2,
    'is_owner', exists (select 1 from app.space_members m where m.space_id = p_space_id
                         and m.user_id = app.current_user_id() and m.role = 'owner'),
    'partner', (select pg_catalog.jsonb_build_object('user_id', r.user_id, 'name', r.display_name)
                  from app.space_roster(p_space_id) r where r.user_id <> app.current_user_id() limit 1),
    'accounts', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                    'name', a.name, 'balance', b.balance) order by a.name, a.id), '[]'::jsonb)
                   from app.accounts a join app.account_balances b on b.account_id = a.id
                  where a.space_id = p_space_id and a.archived_at is null),
    'total_balance', (select coalesce(sum(b.balance), 0)::bigint
                        from app.accounts a join app.account_balances b on b.account_id = a.id
                       where a.space_id = p_space_id and a.archived_at is null),
    'splits', api.shared_balances(p_space_id));
end $$;

create function api.leave_shared(p_space_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_user();
  v_res jsonb;
begin
  perform app.assert_member(p_space_id);
  v_res := private.separate_shared(p_space_id, v_uid, v_uid, 'left');
  return v_res || pg_catalog.jsonb_build_object('notice', private.separation_mail(v_res));
end $$;

-- Pemilik ruang mengeluarkan pasangan; hasilnya sama dengan pasangan yang keluar sendiri.
create function api.remove_partner(p_space_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid     uuid := private.require_user();
  v_partner uuid;
  v_res     jsonb;
begin
  perform app.assert_member(p_space_id);
  if not exists (select 1 from app.space_members m
                  where m.space_id = p_space_id and m.user_id = v_uid and m.role = 'owner') then
    raise exception using errcode = 'DK404', message = 'space_not_found';
  end if;
  select m.user_id into v_partner from app.space_members m
   where m.space_id = p_space_id and m.user_id <> v_uid limit 1;
  if v_partner is null then
    raise exception using errcode = 'DK422', message = 'no_partner';
  end if;
  v_res := private.separate_shared(p_space_id, v_partner, v_uid, 'removed');
  return v_res || pg_catalog.jsonb_build_object('notice', private.separation_mail(v_res));
end $$;

-- Data surat untuk pemberitahuan (hanya siapa dan kapan); dikirim aplikasi sesudah transaksi, gagal kirim
-- tidak membatalkan apa pun.
create function private.separation_mail(p_res jsonb) returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when p_res ->> 'status' = 'separated' then
    (select pg_catalog.jsonb_build_object('email', pg_catalog.lower(u.email), 'name', p.display_name,
              'by_name', (select p2.display_name from app.profiles p2
                           where p2.user_id = (select n.by_user from app.separation_notices n
                                                where n.archive_space_id = (p_res ->> 'archive_space_id')::uuid
                                                  and n.user_id = (p_res ->> 'notify_user')::uuid)),
              'closed_at', p_res -> 'closed_at')
       from auth."user" u join app.profiles p on p.user_id = u.id
      where u.id = (p_res ->> 'notify_user')::uuid)
  end
$$;
revoke all on function private.separation_mail(jsonb) from public;
grant execute on function private.separation_mail(jsonb) to dompetku_api;

create function api.list_archives() returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
           'space_id', s.id, 'closed_at', s.closed_at, 'reason', s.closed_reason,
           'closed_by_me', s.closed_by = app.current_user_id(),
           'members', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                          'user_id', r.user_id, 'name', r.display_name) order by r.display_name, r.user_id), '[]'::jsonb)
                         from app.space_roster(s.id) r))
         order by s.closed_at desc, s.id), '[]'::jsonb)
  from app.spaces s
  where s.kind = 'shared' and s.closed_at is not null and s.id = any (app.my_space_ids())
$$;

create function api.separation_notices() returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
           'id', n.id, 'archive_space_id', n.archive_space_id, 'at', n.created_at,
           'by_name', (select p.display_name from app.profiles p where p.user_id = n.by_user))
         order by n.created_at desc), '[]'::jsonb)
  from app.separation_notices n
  where n.user_id = app.current_user_id() and n.acked_at is null
$$;

create function api.ack_separation_notice(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_user();
begin
  update app.separation_notices n set acked_at = coalesce(n.acked_at, app.now())
   where n.id = p_id and n.user_id = v_uid;
end $$;

-- Akun yang sudah ada bergabung ke pasangan lewat undangan. Pribadi tetap utuh. Bersama lama jadi arsip bila
-- ada isinya, dihapus bila kosong. Bila masih berpasangan dengan orang lain: ditolak (undangan tetap terbuka
-- dan pengundang tidak melihat apa-apa). Pesan galat sama untuk undangan tidak ada, salah email, atau kedaluwarsa.
-- Bersama kosong dibuang seluruhnya (anggota, kategori bawaan, ruangnya).
create function private.discard_empty_shared(p_space_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform pg_catalog.set_config('dompetku.purge', 'on', true);
  perform private.purge_space_rows(p_space_id);
  delete from app.space_members m where m.space_id = p_space_id;
  delete from app.spaces s where s.id = p_space_id and s.kind = 'shared';
  perform pg_catalog.set_config('dompetku.purge', 'off', true);
end $$;
revoke all on function private.discard_empty_shared(uuid) from public;

create function private.join_partner(v_uid uuid, p_token_hash bytea) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_email text;
  v_inv   app.invitations%rowtype;
  v_target uuid;
  v_mine  app.spaces%rowtype;
  v_mine_hh uuid;
  v_n     int;
  v_arch  uuid;
begin
  perform private.require_read_committed();
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('dompetku.user_cap'));
  select pg_catalog.lower(u.email) into v_email from auth."user" u where u.id = v_uid;
  select * into v_inv from app.invitations i where i.token_hash = p_token_hash for update;
  if v_inv.id is null or v_inv.used_at is not null or v_inv.revoked_at is not null
     or v_inv.expires_at <= app.now() or v_inv.email <> v_email or v_inv.created_by = v_uid
     or private.is_closing(v_uid) or private.is_closing(v_inv.created_by) then
    raise exception using errcode = 'DK404', message = 'invitation_not_found';
  end if;
  select s.id into v_target from app.spaces s
   where s.household_id = v_inv.household_id and s.kind = 'shared' and s.closed_at is null for update;
  if v_target is null or (select count(*) from app.space_members m where m.space_id = v_target) <> 1 then
    raise exception using errcode = 'DK404', message = 'invitation_not_found';
  end if;
  select s.* into v_mine from app.spaces s
    join app.space_members m on m.space_id = s.id and m.user_id = v_uid
   where s.kind = 'shared' and s.closed_at is null for update of s;
  if v_mine.id is null then
    raise exception using errcode = 'DK404', message = 'space_not_found';
  end if;
  if v_mine.household_id = v_inv.household_id then
    raise exception using errcode = 'DK404', message = 'invitation_not_found';
  end if;
  select count(*) into v_n from app.space_members m where m.space_id = v_mine.id;
  if v_n > 1 then
    raise exception using errcode = 'DK422', message = 'already_paired';
  end if;
  v_mine_hh := v_mine.household_id;
  update app.invitations i set revoked_at = app.now(), revoke_reason = 'revoked'
   where i.household_id = v_mine_hh and i.used_at is null and i.revoked_at is null;
  update app.households set partner_seat_reserved = false where id = v_mine_hh;
  update app.goal_share_plans p set ended_at = app.now(), ended_by = v_uid, ended_reason = 'space_closed'
   where p.space_id = v_mine.id and p.ended_at is null;
  if private.space_has_content(v_mine.id) then
    update app.spaces s set closed_at = app.now(), closed_by = v_uid, closed_reason = 'joined_other'
     where s.id = v_mine.id;
    v_arch := v_mine.id;
  else
    perform private.discard_empty_shared(v_mine.id);
  end if;
  update app.spaces s set household_id = v_inv.household_id
   where s.kind = 'personal' and s.owner_user_id = v_uid;
  insert into app.space_members (space_id, user_id, role) values (v_target, v_uid, 'member');
  update app.invitations set used_at = app.now(), used_by = v_uid where id = v_inv.id;
  update app.households set partner_seat_reserved = false where id = v_inv.household_id;
  insert into audit.events (user_id, event, space_id) values (v_uid, 'space_member_change', v_target);
  if v_arch is not null then
    insert into audit.events (user_id, event, space_id) values (v_uid, 'space_separated', v_arch);
  end if;
  -- Rumah tangga lama yang tidak punya ruang lagi dibuang.
  if not exists (select 1 from app.spaces s where s.household_id = v_mine_hh) then
    delete from app.invitations i where i.household_id = v_mine_hh;
    delete from app.households h where h.id = v_mine_hh;
  end if;
  return pg_catalog.jsonb_build_object('household_id', v_inv.household_id, 'archived', v_arch is not null);
end $$;

revoke all on function private.join_partner(uuid, bytea) from public;
grant execute on function private.join_partner(uuid, bytea) to dompetku_api;
create function api.join_partner(p_token_hash bytea) returns jsonb
language sql security definer set search_path = '' as $$
  select private.join_partner(private.require_user(), p_token_hash)
$$;


-- ===== Rutinitas yang melewati arsip, undangan, mode Sendiri, Review berdua, hapus akun =====
CREATE OR REPLACE FUNCTION api.create_invitation(p_email text, p_token_hash bytea)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid := private.require_user();
  v_hh  uuid;
  v_res boolean;
  v_id  uuid;
  v_now timestamptz := app.now();
begin
  if private.is_closing(v_uid) then
    raise exception using errcode = 'DK422', message = 'account_closing';
  end if;
  select s.household_id into v_hh
    from app.spaces s join app.space_members m on m.space_id = s.id
   where s.kind = 'shared' and s.closed_at is null and m.user_id = v_uid and m.role = 'owner';
  if v_hh is null then
    raise exception using errcode = 'DK404', message = 'household_not_found';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('dompetku.user_cap'));
  if (select count(*) from app.space_members m join app.spaces s on s.id = m.space_id
      where s.kind = 'shared' and s.closed_at is null and s.household_id = v_hh) >= 2 then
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
end $function$;

CREATE OR REPLACE FUNCTION api.update_user_settings(p_space_mode text DEFAULT NULL::text, p_kas_terpisah_aktif boolean DEFAULT NULL::boolean, p_fur text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid  uuid := private.require_user();
  v_mode text;
  v_kas  boolean;
  v_fur  text;
begin
  if p_space_mode is not null and p_space_mode not in ('sendiri', 'berdua') then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'space_mode';
  end if;
  if p_fur is not null and p_fur not in ('jahe', 'abu', 'krem', 'cokelat') then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'fur';
  end if;
  -- Nilai sekarang (tersimpan atau bawaan) sebagai dasar perubahan sebagian.
  select g.space_mode, g.kas_terpisah_aktif, g.fur into v_mode, v_kas, v_fur
    from app.user_settings_for(v_uid) g;
  if p_space_mode = 'sendiri' and exists (
       select 1
         from app.space_members m
         join app.spaces sp on sp.id = m.space_id and sp.kind = 'shared' and sp.closed_at is null
        where m.user_id = v_uid
          and (select count(*) from app.space_members m2 where m2.space_id = m.space_id) > 1) then
    raise exception using errcode = 'DK422', message = 'partner_exists';
  end if;
  if p_kas_terpisah_aktif is not null and not p_kas_terpisah_aktif and v_kas and exists (
       select 1
         from app.accounts a
         join app.spaces sp on sp.id = a.space_id and sp.kind = 'personal'
        where sp.owner_user_id = v_uid and a.pocket = 'kantor' and a.archived_at is null) then
    raise exception using errcode = 'DK422', message = 'kas_in_use';
  end if;
  v_mode := coalesce(p_space_mode, v_mode);
  v_kas := coalesce(p_kas_terpisah_aktif, v_kas);
  v_fur := coalesce(p_fur, v_fur);
  insert into app.user_settings (user_id, space_mode, kas_terpisah_aktif, fur, updated_at)
  values (v_uid, v_mode, v_kas, v_fur, app.now())
  on conflict (user_id) do update
    set space_mode = excluded.space_mode,
        kas_terpisah_aktif = excluded.kas_terpisah_aktif,
        fur = excluded.fur,
        updated_at = excluded.updated_at;
  return jsonb_build_object('space_mode', v_mode, 'kas_terpisah_aktif', v_kas, 'fur', v_fur);
end $function$;

CREATE OR REPLACE FUNCTION app.review_sendiri_mode(p_space_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1
      from app.space_members m
      join app.spaces s on s.id = m.space_id and s.kind = 'shared' and s.closed_at is null
     where m.space_id = p_space_id and p_space_id = any (app.my_space_ids())
    having count(*) = 2
       and not exists (select 1 from app.space_members x
                         join app.account_closures c on c.user_id = x.user_id and c.anonymized_at is not null
                        where x.space_id = p_space_id)
       and exists (select 1 from app.space_members x
                     join app.user_settings u on u.user_id = x.user_id and u.space_mode = 'sendiri'
                    where x.space_id = p_space_id)
  )
$function$;

CREATE OR REPLACE FUNCTION app.review_together_since(p_space_id uuid)
 RETURNS timestamp with time zone
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select max(m.joined_at)
    from app.space_members m
    join app.spaces s on s.id = m.space_id and s.kind = 'shared' and s.closed_at is null
   where m.space_id = p_space_id and p_space_id = any (app.my_space_ids())
  having count(*) = 2
     and not exists (select 1 from app.space_members x
                       join app.account_closures c on c.user_id = x.user_id and c.anonymized_at is not null
                      where x.space_id = p_space_id)
     and not exists (select 1 from app.space_members x
                       join app.user_settings u on u.user_id = x.user_id and u.space_mode = 'sendiri'
                      where x.space_id = p_space_id)
$function$;

CREATE OR REPLACE FUNCTION private.reserved_seats(p_exclude_grant uuid DEFAULT NULL::uuid)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select
    coalesce((select sum(g.seats)::int from app.signup_grants g
               where g.used_at is null and g.revoked_at is null and g.expires_at > app.now()
                 and g.id is distinct from p_exclude_grant), 0)
    + (select count(*)::int from app.households h
        where h.partner_seat_reserved
          and exists (select 1 from app.spaces s
                        join app.space_members m on m.space_id = s.id
                        join app.profiles p on p.user_id = m.user_id
                       where s.household_id = h.id and s.kind = 'shared' and s.closed_at is null
                         and not exists (select 1 from app.account_closures c
                                          where c.user_id = p.user_id and c.anonymized_at is not null)))
    + (select count(*)::int from app.invitations i join app.households h on h.id = i.household_id
        where i.used_at is null and i.revoked_at is null and i.expires_at > app.now()
          and not h.partner_seat_reserved)
$function$;

CREATE OR REPLACE FUNCTION private.provision_user(p_user_id uuid, p_display_name text, p_household_id uuid, p_expected_email text, p_grant_id uuid DEFAULT NULL::uuid, p_payday smallint DEFAULT NULL::smallint, p_seats smallint DEFAULT 2)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    select id, payday_rule into v_shared, v_rule from app.spaces
     where household_id = v_hh and kind = 'shared' and closed_at is null;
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
end $function$;

CREATE OR REPLACE FUNCTION api.request_account_deletion()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid   uuid := private.require_user();
  v_row   app.account_closures;
  v_sp    uuid;
  v_sep   jsonb;
begin
  -- Kunci user_cap diambil sejak awal, juga untuk akun yang masih sendirian: join_partner memegang kunci yang
  -- sama, jadi permintaan hapus akun dan penggabungan tidak bisa saling melewati (pengundang maupun penerima).
  perform private.require_read_committed();
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('dompetku.user_cap'));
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
  -- 0175: masih berdua = Bersama dibekukan pada hari permintaan (arsip untuk berdua) dan pasangan diberi tahu.
  -- Arsip tetap arsip bila permintaan dibatalkan. Kunci user_cap yang sama dengan keluar dan undangan.
  select s.id into v_sp from app.spaces s join app.space_members m on m.space_id = s.id and m.user_id = v_uid
   where s.kind = 'shared' and s.closed_at is null
     and (select count(*) from app.space_members x where x.space_id = s.id) = 2;
  if v_sp is not null then
    v_sep := private.separate_shared(v_sp, v_uid, v_uid, 'account_deletion');
  end if;
  -- Sendirian atau berdua: undangan pasangan yang terbuka dari akun ini dicabut dan tempatnya dilepas,
  -- supaya tidak ada yang bisa bergabung ke akun yang sedang dihapus.
  perform private.revoke_closing_invites(v_uid, v_sp is null);
  perform private.closure_audit(v_uid, 'account_deletion_requested');
  return jsonb_build_object('status', 'pending', 'purge_after', v_row.purge_after,
                            'notice', case when v_sep is null then null else private.separation_mail(v_sep) end);
end $function$;

CREATE OR REPLACE FUNCTION audit.log(p_event text, p_ip inet DEFAULT NULL::inet, p_user_agent text DEFAULT NULL::text, p_space_id uuid DEFAULT NULL::uuid, p_meta jsonb DEFAULT '{}'::jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if p_event in ('space_member_change', 'unfinished_user_purged', 'entry_purged', 'purge_voided',
                 'db_manual_access', 'deploy', 'wa_linked', 'wa_unlinked',
                 'account_deletion_requested', 'account_deletion_cancelled', 'account_closed',
                 'beta_invite_created', 'beta_invite_revoked', 'signup_mode_changed',
                 'signup_cap_changed', 'space_separated') then
    raise exception using errcode = 'DK422', message = 'audit_event_reserved';
  end if;
  insert into audit.events (event, user_id, ip, user_agent, space_id, meta)
  values (p_event, app.current_user_id(), p_ip, left(p_user_agent, 200),
          case when p_space_id = any (app.my_space_ids()) then p_space_id end,
          coalesce(p_meta, '{}'::jsonb));
end $function$;

CREATE OR REPLACE FUNCTION jobs.materialize_bills(p_through date DEFAULT NULL::date)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_id uuid;
  v_n  int := 0;
  v_f  int := 0;
begin
  for v_id in select b.id from app.bills b where b.archived_at is null
                        and not exists (select 1 from app.spaces z where z.id = b.space_id and z.closed_at is not null) order by b.id loop
    begin
      v_n := v_n + private.materialize_bill(v_id, p_through);
      set constraints all immediate;
      set constraints all deferred;
    exception when others then
      v_f := v_f + 1;
      raise warning 'materialize_bill_failed sqlstate=%', sqlstate;
    end;
  end loop;
  if v_f > 0 then
    insert into app.settings (key, value) values ('gagal_materialize_bills', v_f::text)
    on conflict (key) do update set value = excluded.value;
  else
    delete from app.settings where key = 'gagal_materialize_bills';
  end if;
  return v_n;
end $function$;

CREATE OR REPLACE FUNCTION jobs.net_worth_snapshot()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_y    date := app.today() - 1;
  v_min  date := app.today() - 400;
  v_sp   uuid[];
  v_xmin xid[];
  v_id   uuid;
  v_n    int := 0;
  v_got  int;
  v_f    int := 0;
begin
  select coalesce(array_agg(d.space_id), '{}'), coalesce(array_agg(d.xmin), '{}') into v_sp, v_xmin
    from app.nw_dirty d;
  for v_id in select sp.id from app.spaces sp where sp.closed_at is null order by sp.id loop
    begin
      insert into app.net_worth_snapshots as s (space_id, on_date, kas, aset, saham_pasar, saham_tanpa_harga, piutang,
                                                utang, total, price_as_of, computed_at)
      select r.id, g.d::date, n.kas, n.aset, n.saham_pasar, n.saham_tanpa_harga, n.piutang, n.utang, n.total,
             n.price_as_of, app.now()
        -- Mulai dari tanda hari kotor atau dari hari sesudah snapshot terakhir ruang itu (malam yang terlewat
        -- karena worker mati diisi ulang), tidak lebih lama dari 400 hari.
        from (select sp.id, greatest(least(coalesce(d.from_date, v_y),
                     coalesce((select max(s2.on_date) + 1 from app.net_worth_snapshots s2 where s2.space_id = sp.id), v_y),
                     v_y), v_min) as f
                from app.spaces sp left join app.nw_dirty d on d.space_id = sp.id
               where sp.id = v_id) r
       cross join lateral pg_catalog.generate_series(r.f::timestamp, v_y::timestamp, interval '1 day') g (d)
       cross join lateral app.net_worth_at(r.id, g.d::date) n
      on conflict (space_id, on_date) do update
        set kas = excluded.kas, aset = excluded.aset, saham_pasar = excluded.saham_pasar,
            saham_tanpa_harga = excluded.saham_tanpa_harga, piutang = excluded.piutang, utang = excluded.utang,
            total = excluded.total, price_as_of = excluded.price_as_of, computed_at = excluded.computed_at;
      get diagnostics v_got = row_count;
      -- Hanya versi tanda yang dibaca di atas (xmin sama); tanda yang diperbarui sesudahnya menunggu run berikutnya.
      delete from app.nw_dirty d using unnest(v_sp, v_xmin) x (s, xm)
       where d.space_id = v_id and d.space_id = x.s and d.xmin = x.xm;
      set constraints all immediate;
      set constraints all deferred;
      v_n := v_n + v_got;
    exception when others then
      v_f := v_f + 1;
      raise warning 'net_worth_snapshot_failed sqlstate=%', sqlstate;
    end;
  end loop;
  if v_f > 0 then
    insert into app.settings (key, value) values ('gagal_net_worth_snapshot', v_f::text)
    on conflict (key) do update set value = excluded.value;
  else
    delete from app.settings where key = 'gagal_net_worth_snapshot';
  end if;
  return v_n;
end $function$;

CREATE OR REPLACE FUNCTION jobs.purge_voided()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_ids uuid[];
  v_n int := 0;
begin
  -- 0136: konteks patungan (tg_split_guard) dan baris patungan batal > 90 hari lebih dulu (FK dari entri;
  -- pemulihan ditolak sesudah 90 hari, entrinya batal di waktu yang sama). Pelunasan batal selalu belum
  -- diterima (CHECK), jadi tidak merujuk kaki terima.
  insert into private.split_ctx values (pg_catalog.pg_current_xact_id()) on conflict do nothing;
  -- 0143: konteks saham (tg_stock_guard): entri trade batal ikut lintasan di bawah, trade sesudahnya (FK dari entri).
  insert into private.stock_ctx values (pg_catalog.pg_current_xact_id()) on conflict do nothing;
  delete from app.settlements t where t.voided_at < app.now() - interval '90 days'
     and not exists (select 1 from app.spaces z where z.id = t.space_id and z.closed_at is not null);
  delete from app.splits s where s.voided_at < app.now() - interval '90 days'
     and not exists (select 1 from app.spaces z where z.id = s.space_id and z.closed_at is not null);
  for i in 1..2 loop
    -- Kunci urut id (sama dengan void/restore); baris yang dipulihkan paralel diperiksa ulang
    -- sesudah lock (READ COMMITTED) dan tidak ikut (review S5).
    select coalesce(array_agg(x.id), '{}') into v_ids
    from (
      select e.id
      from app.entries e
      where e.voided_at < app.now() - interval '90 days'
        and not exists (select 1 from app.spaces z where z.id = e.space_id and z.closed_at is not null)
        and not exists (select 1 from app.entries r where r.reimburses_entry_id = e.id)
        and (e.link_id is null or not exists (
              select 1 from app.entries p
              where p.link_id = e.link_id
                and (p.voided_at is null or p.voided_at >= app.now() - interval '90 days')))
        and not (e.voided_with_debt and exists (
              select 1 from app.debts d
              where d.space_id = e.space_id and d.id = e.debt_id
                and d.voided_at >= app.now() - interval '90 days'))
        -- 0136: entri (atau pasangannya) yang masih dirujuk baris patungan tidak ikut.
        and not exists (
              select 1 from app.entries p
              where (p.id = e.id or (e.link_id is not null and p.link_id = e.link_id))
                and (exists (select 1 from app.splits s where p.id in (s.in_entry_id, s.expense_entry_id))
                     or exists (select 1 from app.settlements t
                                 where p.id in (t.in_entry_id, t.received_entry_id))))
      order by e.id
      for update of e
    ) x;
    exit when cardinality(v_ids) = 0;
    v_n := v_n + private.purge_entries(v_ids, 'purge_voided');
  end loop;
  delete from app.debts d
   where d.voided_at < app.now() - interval '90 days'
     and not exists (select 1 from app.spaces z where z.id = d.space_id and z.closed_at is not null)
     and not exists (select 1 from app.entries e where e.space_id = d.space_id and e.debt_id = d.id);
  delete from app.stock_trades t
   where t.voided_at < app.now() - interval '90 days'
     and not exists (select 1 from app.spaces z where z.id = t.space_id and z.closed_at is not null)
     and not exists (select 1 from app.entries e where e.space_id = t.space_id and e.stock_trade_id = t.id);
  delete from app.stock_prices p where p.status = 'held' and p.on_date < app.today() - 90
     and not exists (select 1 from app.spaces z where z.id = p.space_id and z.closed_at is not null);
  delete from private.stock_ctx where xid = pg_catalog.pg_current_xact_id();
  delete from private.split_ctx where xid = pg_catalog.pg_current_xact_id();
  return v_n;
end $function$;

CREATE OR REPLACE FUNCTION jobs.price_targets()
 RETURNS TABLE(ticker text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select x.t from (
    select distinct p.ticker as t
      from app.stock_positions p
      join app.accounts a on a.id = p.account_id
      join app.spaces sp on sp.id = p.space_id and sp.closed_at is null
      join app.households h on h.id = sp.household_id
     where p.shares > 0 and a.archived_at is null and h.price_feed_enabled
  ) x
  order by x.t collate "C"
$function$;

CREATE OR REPLACE FUNCTION jobs.price_request_claim()
 RETURNS TABLE(ticker text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
       and not exists (select 1 from app.spaces z where z.id = p.space_id and z.closed_at is not null)
       and q.claimed_at is not null and q.processed_at is null
  ) x
  order by x.t collate "C";
end $function$;

CREATE OR REPLACE FUNCTION jobs.enqueue_bill_h1_reminders()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
           and s.closed_at is null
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
end $function$;

CREATE OR REPLACE FUNCTION jobs.dispatch_in_app_reminders()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
           and sp.closed_at is null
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
end $function$;

CREATE OR REPLACE FUNCTION api.wa_reminder_bills()
 RETURNS TABLE(space_kind text, name text, amount bigint, due_on date, days_until integer)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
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
       and sp.closed_at is null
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
end $function$;

CREATE OR REPLACE FUNCTION jobs.price_ingest(p_on date, p_rows jsonb, p_provisional boolean, p_scope text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
           and not exists (select 1 from app.spaces z where z.id = p.space_id and z.closed_at is not null)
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
end $function$;

select private.own_api_functions();

-- ===== Cek integritas: arsip dikecualikan dari DQ07 dan DQ10 (DQ lain tetap memeriksa arsip) =====
create or replace function private.dq_run()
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
  -- DQ03 bentuk line per kind, entri hidup (aturan private.assert_entry_shape, 0101; utang 0130; valuasi 0140)
  select 'DQ03', 'error', count(*)::int from (
    select e.id
    from app.entries e
    left join lateral (
      select count(*) filter (where l.role = 'main')    as n_main,
             count(*) filter (where l.role = 'counter') as n_counter,
             count(*) filter (where l.role = 'fee')     as n_fee,
             sum(l.amount) filter (where l.role = 'main')    as m_amt,
             sum(l.amount) filter (where l.role = 'counter') as c_amt,
             sum(l.amount) filter (where l.role = 'fee')     as f_amt,
             (array_agg(l.account_id) filter (where l.role = 'main'))[1]    as m_acc,
             (array_agg(l.account_id) filter (where l.role = 'counter'))[1] as c_acc,
             (array_agg(l.account_id) filter (where l.role = 'fee'))[1]     as f_acc
      from app.entry_lines l where l.entry_id = e.id
    ) s on true
    left join app.debts d on d.id = e.debt_id
    left join app.accounts ma on ma.id = s.m_acc
    where e.voided_at is null
      and not coalesce(
        s.n_main = 1
        and (s.n_fee = 0 or (s.f_amt < 0 and s.f_acc = s.m_acc))
        and case
          when e.kind in ('income', 'reimbursement', 'opening_balance') then
               s.n_counter = 0 and s.n_fee = 0 and s.m_amt > 0
          when e.kind = 'expense' then s.n_counter = 0 and s.n_fee = 0 and s.m_amt < 0
          when e.kind = 'transfer' then
               s.n_counter = 1 and s.m_amt < 0 and s.c_amt = -s.m_amt and s.c_acc <> s.m_acc
          when e.kind = 'space_transfer' then
               s.n_counter = 0
               and case e.direction when 'out' then s.m_amt < 0
                                    else s.m_amt > 0 and s.n_fee = 0 end
          when e.kind = 'adjustment' then s.n_counter = 0 and s.n_fee = 0
          -- Paritas dengan assert_entry_shape 0130 (entri hidup saja, jadi utang harus hidup).
          when e.kind = 'debt_principal' then
               s.n_counter = 0 and s.n_fee = 0 and d.voided_at is null and ma.pocket <> 'kantor'
               and d.mode = 'baru' and abs(s.m_amt) = d.principal
               and case d.direction when 'borrowed' then s.m_amt > 0 when 'lent' then s.m_amt < 0 end
          when e.kind = 'debt_payment' then
               s.n_counter = 0 and s.n_fee = 0 and d.voided_at is null and ma.pocket <> 'kantor'
               and case d.direction when 'borrowed' then s.m_amt < 0 when 'lent' then s.m_amt > 0 end
          -- 0140: paritas dengan assert_entry_shape cabang valuation (satu line main di dompet aset).
          when e.kind = 'valuation' then s.n_counter = 0 and s.n_fee = 0 and ma.pocket = 'aset'
          else false
        end, false)
  ) x
  union all
  -- DQ05 (0131) sisa utang tidak negatif: Σ |main| cicilan hidup per utang <= principal. Kueri
  -- independen dari app.debt_balances; api.pay_debt dan pulihkan cicilan menjaga saat tulis.
  select 'DQ05', 'error', count(*)::int from app.debts d
  where d.principal < (select coalesce(sum(abs(l.amount)), 0) from app.entries e
                       join app.entry_lines l on l.entry_id = e.id and l.role = 'main'
                       where e.debt_id = d.id and e.kind = 'debt_payment' and e.voided_at is null)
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
    -- 0167: satu kaki saja diterima bila kaki itu ada di Bersama dan pencatatnya sudah dianonimkan (kaki
    -- Pribadi dihapus bersama akunnya); bentuk lain tetap pelanggaran.
    having (count(*) <> 2 or sum(l.amount) <> 0 or count(distinct (e.voided_at is null)) <> 1)
       and not (count(*) = 1 and bool_and(
             e.space_kind = 'shared'
             and exists (select 1 from app.account_closures c
                          where c.user_id = e.created_by and c.anonymized_at is not null)))
  ) x
  union all
  -- DQ06 version = jumlah history
  select 'DQ06', 'warn', count(*)::int from app.entries e
  where e.version <> (select count(*) from app.entry_history h where h.entry_id = e.id)
  union all
  -- DQ07 tabungan negatif sekarang, atau negatif di akhir 3 hari WIB terakhir berturut-turut
  select 'DQ07', 'warn', count(*)::int from (
    select a.id
    from app.accounts a
    left join (
      select l.account_id, l.amount, e.occurred_on
      from app.entry_lines l join app.entries e on e.id = l.entry_id
      where e.voided_at is null
    ) v on v.account_id = a.id
    where a.pocket <> 'patungan'  -- 0136: dompet sistem dijaga DQ16
      and not exists (select 1 from app.spaces z where z.id = a.space_id and z.closed_at is not null)  -- 0175: arsip tidak bisa diperbaiki
    group by a.id, a.pocket
    having (a.pocket = 'tabungan' and coalesce(sum(v.amount), 0) < 0)
        or (coalesce(sum(v.amount) filter (where v.occurred_on <= (select app.today()) - 1), 0) < 0
            and coalesce(sum(v.amount) filter (where v.occurred_on <= (select app.today()) - 2), 0) < 0
            and coalesce(sum(v.amount) filter (where v.occurred_on <= (select app.today()) - 3), 0) < 0)
  ) x
  union all
  -- DQ08 (S14, 0144) snapshot H−1 = app.net_worth_at dihitung ulang; ruang bertanda kotor <= H−1 menunggu job
  select 'DQ08', 'warn', count(*)::int from app.net_worth_snapshots s
  cross join lateral app.net_worth_at(s.space_id, s.on_date) n
  where s.on_date = app.today() - 1
    and not exists (select 1 from app.nw_dirty d where d.space_id = s.space_id and d.from_date <= s.on_date)
    and (s.kas, s.aset, s.saham_pasar, s.saham_tanpa_harga, s.piutang, s.utang, s.total, s.price_as_of)
        is distinct from (n.kas, n.aset, n.saham_pasar, n.saham_tanpa_harga, n.piutang, n.utang, n.total, n.price_as_of)
  union all
  -- DQ09 line menunjuk akun ruang lain
  select 'DQ09', 'error', count(*)::int from app.entry_lines l
  join app.accounts a on a.id = l.account_id where a.space_id <> l.space_id
  union all
  -- DQ10 purge macet
  select 'DQ10', 'warn', count(*)::int from app.entries e
  where e.voided_at < app.now() - interval '97 days'
    and not exists (select 1 from app.spaces z where z.id = e.space_id and z.closed_at is not null)  -- 0175: arsip tidak dipurge
  union all
  -- DQ11 reimburse hidup menunjuk talangan hidup reimbursable di ruang yang sama
  select 'DQ11', 'error', count(*)::int from app.entries r
  where r.kind = 'reimbursement' and r.voided_at is null
    and not exists (
      select 1 from app.entries t
      where t.id = r.reimburses_entry_id and t.space_id = r.space_id and t.kind = 'expense'
        and t.reimbursable and t.voided_at is null)
  union all
  -- DQ12 Σ nominal reimburse hidup per talangan <= nominal talangan
  select 'DQ12', 'error', count(*)::int from (
    select r.reimburses_entry_id
    from app.entries r join app.entry_lines l on l.entry_id = r.id and l.role = 'main'
    where r.kind = 'reimbursement' and r.voided_at is null
    group by r.reimburses_entry_id
    having sum(l.amount) > (select -tl.amount from app.entry_lines tl
                            where tl.entry_id = r.reimburses_entry_id and tl.role = 'main')
  ) x
  union all
  -- DQ13 satu kewajiban: tagihan aktif + anggaran wajib, kategori induk sama, kemunculan tagihan
  -- (mulai bill_first_on; periode tagihan 0152: mingguan/tiap N bulan) di periode berlabel bulan
  -- anggaran. Dihitung per pasangan. Hanya label
  -- periode berjalan ke depan: label lampau yang bergeser karena payday_rule/app.holidays berubah
  -- tidak lagi memengaruhi aman dipakai, jadi tidak membuat alert merah selamanya.
  select 'DQ13', 'error', count(*)::int from app.bills b
  join app.categories c on c.id = b.category_id
  join app.budgets bu on bu.space_id = b.space_id and bu.wajib
                     and bu.category_id = coalesce(c.parent_id, c.id)
  where b.archived_at is null
    and bu.month >= (select pp.label_month from app.pay_period(b.space_id, app.today()) pp)
    and private.bill_due_in_label(b.space_id, b.day_of_month,
          private.bill_first_on(b.starts_on, b.created_at), b.ends_on, bu.month,
          b.repeat_unit, b.repeat_every, b.starts_on)
  union all
  -- DQ14 pohon anggaran (S10): rincian tanpa anggaran induk di label yang sama, atau jumlah rincian
  -- satu induk melewati anggaran induknya. Trigger private.tg_budget_tree menjaga saat tulis; cek ini
  -- menangkap baris yang lolos jalan lain (UPDATE massal/restore manual). Dihitung per (ruang, induk, label).
  select 'DQ14', 'error', count(*)::int from (
    select bu.space_id, c.parent_id, bu.month
    from app.budgets bu join app.categories c on c.id = bu.category_id
    where c.parent_id is not null
    group by bu.space_id, c.parent_id, bu.month
    having sum(bu.amount) > coalesce((select p.amount from app.budgets p
             where p.space_id = bu.space_id and p.category_id = c.parent_id and p.month = bu.month), 0)
  ) x
  union all
  -- DQ15 modal trading (S12, 0134; K7 S14 0142: tanpa transfer dompet trading <-> dompet saham): app.trading_capital = Σ ulang transfer hidup antara dompet
  -- trading dan dompet non-trading satu ruang (kueri independen membaca −main, view membaca
  -- counter) ditambah kaki space_transfer hidup di dompet trading (kueri independen membaca kaki
  -- pasangan di Bersama, view membaca kaki trading), capital_left/realized tidak negatif dan
  -- capital_left - realized = setor - tarik; dompet trading wajib di Pribadi (B10, CHECK) dan wajib
  -- ada di view.
  select 'DQ15', 'error', count(*)::int from (
    select a.id
    from app.accounts a
    left join app.trading_capital tc on tc.account_id = a.id
    left join lateral (
      select coalesce(sum(-m.amount) filter (where c.account_id = a.id), 0) as cin,
             coalesce(sum(-m.amount) filter (where m.account_id = a.id), 0) as cout
      from app.entries e
      join app.entry_lines m on m.entry_id = e.id and m.role = 'main'
      join app.entry_lines c on c.entry_id = e.id and c.role = 'counter'
      join app.accounts ma on ma.id = m.account_id
      join app.accounts ca on ca.id = c.account_id
      where e.kind = 'transfer' and e.voided_at is null
        and a.id in (m.account_id, c.account_id)
        and (ma.pocket = 'trading') <> (ca.pocket = 'trading')
        -- 0142 (K7): transfer dompet trading <-> dompet saham internal, bukan modal.
        and not exists (select 1 from app.asset_details d
                         where d.account_id in (m.account_id, c.account_id) and d.asset_kind = 'saham')
    ) s on true
    left join lateral (
      select coalesce(sum(-p.amount) filter (where e.direction = 'in'), 0) as cin,
             coalesce(sum(p.amount) filter (where e.direction = 'out'), 0) as cout
      from app.entries e
      join app.entry_lines l on l.entry_id = e.id and l.role = 'main' and l.account_id = a.id
      join app.entries pe on pe.link_id = e.link_id and pe.id <> e.id
      join app.entry_lines p on p.entry_id = pe.id and p.role = 'main'
      where e.kind = 'space_transfer' and e.voided_at is null
    ) st on true
    where a.pocket = 'trading'
      and (a.space_kind <> 'personal' or tc.account_id is null
           or tc.capital_in <> s.cin + st.cin or tc.capital_out <> s.cout + st.cout
           or tc.capital_left < 0 or tc.realized < 0
           or tc.capital_left - tc.realized <> s.cin + st.cin - s.cout - st.cout)
  ) x
  union all
  -- DQ16 patungan (S12, 0136): (a) saldo dompet sistem = Σ pelunasan hidup belum diterima; (b) per
  -- tagihan Σ bagian = nominal, kaki masuk dan pengeluaran ada di dompet sistem ruang itu senominal
  -- dengan status batal sama; (c) per pelunasan kaki masuk cocok, kaki terima (bila ada) hidup dan
  -- cocok; (d) entri hidup di dompet sistem wajib dirujuk baris patungan hidup; (e) Σ saldo anggota per
  -- ruang = 0. Kueri independen dari fungsi tulis 0136.
  select 'DQ16', 'error', count(*)::int from (
    select a.id from app.accounts a
    where a.pocket = 'patungan'
      and (select coalesce(sum(l.amount), 0) from app.entry_lines l join app.entries e on e.id = l.entry_id
            where l.account_id = a.id and e.voided_at is null)
          <> (select coalesce(sum(t.amount), 0) from app.settlements t
               where t.space_id = a.space_id and t.voided_at is null and t.received_entry_id is null)
    union all
    select s.id from app.splits s
    where s.amount <> (select coalesce(sum(sh.amount), 0) from app.split_shares sh
                        where sh.space_id = s.space_id and sh.split_id = s.id)
       or not exists (select 1 from app.entries e
                      join app.entry_lines l on l.entry_id = e.id and l.role = 'main'
                      join app.accounts a on a.id = l.account_id
                      where e.id = s.in_entry_id and e.kind = 'space_transfer' and e.direction = 'in'
                        and a.pocket = 'patungan' and a.space_id = s.space_id and l.amount = s.amount
                        and (e.voided_at is null) = (s.voided_at is null))
       or not exists (select 1 from app.entries e
                      join app.entry_lines l on l.entry_id = e.id and l.role = 'main'
                      join app.accounts a on a.id = l.account_id
                      where e.id = s.expense_entry_id and e.kind = 'expense'
                        and a.pocket = 'patungan' and a.space_id = s.space_id and l.amount = -s.amount
                        and (e.voided_at is null) = (s.voided_at is null))
    union all
    select t.id from app.settlements t
    where not exists (select 1 from app.entries e
                      join app.entry_lines l on l.entry_id = e.id and l.role = 'main'
                      join app.accounts a on a.id = l.account_id
                      where e.id = t.in_entry_id and e.kind = 'space_transfer' and e.direction = 'in'
                        and a.pocket = 'patungan' and a.space_id = t.space_id and l.amount = t.amount
                        and (e.voided_at is null) = (t.voided_at is null))
       or (t.received_entry_id is not null and not exists (
                      select 1 from app.entries e
                      join app.entry_lines l on l.entry_id = e.id and l.role = 'main'
                      join app.accounts a on a.id = l.account_id
                      where e.id = t.received_entry_id and e.kind = 'space_transfer' and e.direction = 'out'
                        and a.pocket = 'patungan' and a.space_id = t.space_id and l.amount = -t.amount
                        and e.voided_at is null))
    union all
    select e.id from app.entries e
    join app.entry_lines l on l.entry_id = e.id
    join app.accounts a on a.id = l.account_id
    where a.pocket = 'patungan' and e.voided_at is null
      and not exists (select 1 from app.splits s
                      where s.voided_at is null and e.id in (s.in_entry_id, s.expense_entry_id))
      and not exists (select 1 from app.settlements t where t.voided_at is null and t.in_entry_id = e.id)
      and not exists (select 1 from app.settlements t where t.received_entry_id = e.id)
    union all
    select b.space_id from app.member_balances b group by b.space_id having sum(b.balance) <> 0
  ) x
  union all
  -- DQ17 tujuan (S13, 0137): tujuan aktif pada dompet terarsip, bukan tabungan, atau di ruang lain.
  -- private.tg_goal_guard dan api.archive_account (0138) menjaga saat tulis; cek ini menangkap baris yang
  -- lolos jalan lain (UPDATE massal/restore manual).
  select 'DQ17', 'error', count(*)::int from app.goals g
  join app.accounts a on a.id = g.account_id
  where g.status = 'active'
    and (a.archived_at is not null or a.pocket <> 'tabungan' or a.space_id <> g.space_id)
  union all
  -- DQ19 aset (S14, 0140): (a) dompet aset bersaldo negatif; (b) entri hidup di dompet aset selain transfer,
  -- transfer antar ruang, saldo awal, Cocokkan saldo, dan valuasi (pemasukan, pengeluaran/talangan,
  -- reimburse, utang), atau kaki antar ruang yang pasangannya dompet sistem patungan; (c) tagihan rutin
  -- menunjuk dompet aset; (d) rincian 1:1: dompet aset tanpa app.asset_details, rincian pada dompet bukan
  -- aset atau ruang lain, saham di Bersama. Penjaga private.tg_asset_ledger/tg_asset_guard dan
  -- private.assert_balance menjaga saat tulis; cek ini menangkap baris yang lolos jalan lain.
  select 'DQ19', 'error', count(*)::int from (
    select a.id from app.accounts a
    where a.pocket = 'aset'
      and (select coalesce(sum(l.amount), 0) from app.entry_lines l join app.entries e on e.id = l.entry_id
            where l.account_id = a.id and e.voided_at is null) < 0
    union all
    select e.id from app.entries e
    join app.entry_lines l on l.entry_id = e.id
    join app.accounts a on a.id = l.account_id and a.pocket = 'aset'
    where e.voided_at is null
      and (e.kind not in ('transfer', 'space_transfer', 'opening_balance', 'adjustment', 'valuation')
           or (e.kind = 'space_transfer' and exists (
                 select 1 from app.entries p
                 join app.entry_lines pl on pl.entry_id = p.id and pl.role = 'main'
                 join app.accounts pa on pa.id = pl.account_id
                 where p.link_id = e.link_id and p.id <> e.id and pa.pocket = 'patungan')))
    union all
    select b.id from app.bills b join app.accounts a on a.id = b.account_id where a.pocket = 'aset'
    union all
    select a.id from app.accounts a
    where a.pocket = 'aset' and not exists (select 1 from app.asset_details d where d.account_id = a.id)
    union all
    select d.account_id from app.asset_details d join app.accounts a on a.id = d.account_id
    where a.pocket <> 'aset' or a.space_id <> d.space_id or (d.asset_kind = 'saham' and a.space_kind <> 'personal')
  ) x
  union all
  -- DQ18 saham (S14, 0142; kueri independen dari app.stock_positions untuk (a)): (a) saldo buku dompet saham =
  -- Σ biaya perolehan trade hidup (beli lembar·harga + biaya, saham berjalan lembar·harga, jual −cost_removed);
  -- (b) per kode lembar dan biaya tidak negatif, lembar 0 = biaya 0; (c) tiap trade punya tepat entri yang
  -- diharapkan (beli/jual = satu transfer, saham berjalan = satu opening_balance, jual dengan untung/rugi ≠ 0 =
  -- + satu valuasi) dengan status batal sama dan nominal di dompet saham holding-nya; (d) entri hidup di dompet
  -- saham wajib tertaut trade dompet itu. private.tg_stock_guard menutup jalur generik saat tulis.
  select 'DQ18', 'error', count(*)::int from (
    select d.account_id from app.asset_details d
    where d.asset_kind = 'saham'
      and (select coalesce(sum(l.amount), 0) from app.entry_lines l join app.entries e on e.id = l.entry_id
            where l.account_id = d.account_id and e.voided_at is null)
          <> (select coalesce(sum(case t.side when 'buy' then t.shares * t.price + t.fee
                                              when 'opening' then t.shares * t.price
                                              else -t.cost_removed end), 0)
                from app.stock_trades t join app.stock_holdings h on h.id = t.holding_id
               where h.account_id = d.account_id and t.voided_at is null)
    union all
    select p.holding_id from app.stock_positions p
    where p.shares < 0 or p.cost_total < 0 or (p.shares = 0 and p.cost_total <> 0)
    union all
    select t.id from app.stock_trades t join app.stock_holdings h on h.id = t.holding_id
    cross join lateral (
      select t.shares * t.price - t.fee - t.tax as net,
             t.shares * t.price - t.fee - t.tax - t.cost_removed as pl
    ) v
    where (select count(*) from app.entries e where e.stock_trade_id = t.id)
            <> 1 + (t.side = 'sell' and v.pl <> 0)::int
       or not exists (
            select 1 from app.entries e join app.entry_lines l on l.entry_id = e.id and l.account_id = h.account_id
             where e.stock_trade_id = t.id and (e.voided_at is null) = (t.voided_at is null)
               and e.kind = case t.side when 'opening' then 'opening_balance' else 'transfer' end::app.entry_kind
               and l.amount = case t.side when 'buy' then t.shares * t.price + t.fee
                                          when 'opening' then t.shares * t.price else -v.net end)
       or (t.side = 'sell' and v.pl <> 0 and not exists (
            select 1 from app.entries e join app.entry_lines l on l.entry_id = e.id and l.account_id = h.account_id
             where e.stock_trade_id = t.id and e.kind = 'valuation' and (e.voided_at is null) = (t.voided_at is null)
               and l.amount = v.pl))
    union all
    select e.id from app.entries e
    join app.entry_lines l on l.entry_id = e.id
    join app.asset_details d on d.account_id = l.account_id and d.asset_kind = 'saham'
    where e.voided_at is null
      and not exists (select 1 from app.stock_trades t join app.stock_holdings h on h.id = t.holding_id
                       where t.id = e.stock_trade_id and h.account_id = l.account_id)
  ) x
  union all
  -- DQ20 trip (S15, 0146): entri hidup bertrip yang bukan pengeluaran biasa (bukan expense, talangan, atau
  -- dompet utama Kantor; K4) atau yang trip-nya bukan trip ruang entri itu. entries_trip_check, FK komposit,
  -- private.assert_entry_shape, dan fungsi tulis (0148) menjaga saat tulis; cek ini menangkap baris yang
  -- lolos jalan lain (UPDATE massal/restore manual). Total trip memakai kelas expense, jadi pelanggaran
  -- di sini akan memasukkan Kantor/talangan ke angka trip.
  select 'DQ20', 'error', count(*)::int from app.entries e
  where e.trip_id is not null and e.voided_at is null
    and (e.kind <> 'expense' or e.reimbursable
         or exists (select 1 from app.entry_lines l join app.accounts a on a.id = l.account_id
                     where l.entry_id = e.id and l.role = 'main' and a.pocket = 'kantor')
         or not exists (select 1 from app.trips t where t.id = e.trip_id and t.space_id = e.space_id))
  union all
  -- DQ21 saldo historis aset (BUG-13, 0158): dompet aset yang saldonya pernah negatif di tanggal lampau
  -- (setoran/tarik atau Cocokkan saldo bertanggal mundur). Hanya saldo sekarang yang dijaga saat tulis
  -- (DQ19a), jadi ini peringatan, bukan galat: catatan lama tetap boleh diisi (keputusan pemilik 2026-12-21).
  -- Saldo berjalan dihitung per tanggal transaksi (total per hari), sehingga urutan dalam satu hari tidak dihitung.
  select 'DQ21', 'warn', count(distinct t.account_id)::int from (
    select l.account_id,
           sum(sum(l.amount)) over (partition by l.account_id order by e.occurred_on) as running
      from app.entry_lines l
      join app.entries e on e.id = l.entry_id and e.voided_at is null
      join app.accounts a on a.id = l.account_id and a.pocket = 'aset'
     group by l.account_id, e.occurred_on
  ) t
  where t.running < 0
  union all
  -- DQ22 (0164) porsi setoran Tujuan Bersama aktif: tepat dua bagian, total persen 100, kedua orang anggota ruang,
  -- tujuan ada di ruang Bersama yang sama. Kueri independen dari fungsi tulis api.set_goal_shares.
  select 'DQ22', 'error', count(*)::int from app.goal_share_plans pl
  where pl.ended_at is null
    and ((select coalesce(sum(p.percent), 0) from app.goal_share_parts p where p.plan_id = pl.id) <> 100
         or (select count(*) from app.goal_share_parts p where p.plan_id = pl.id) <> 2
         or exists (select 1 from app.goal_share_parts p
                    where p.plan_id = pl.id
                      and not exists (select 1 from app.space_members m
                                      where m.space_id = pl.space_id and m.user_id = p.user_id))
         or not exists (select 1 from app.goals g
                        where g.id = pl.goal_id and g.space_id = pl.space_id and g.space_kind = 'shared'))
  union all
  -- DQ23 (0167) penutupan akun yang lewat dari jadwal hapus lebih dari 24 jam dan belum dianonimkan.
  -- DQ jalan 01.00 WIB dan penghapusan 01.29 WIB, jadi akun yang normal tidak menyentuh batas ini.
  select 'DQ23', 'error', count(*)::int from app.account_closures c
  where c.cancelled_at is null and c.anonymized_at is null
    and c.purge_after < app.now() - interval '24 hours'
  union all
  -- DQ24 (0167) kegagalan job malam yang diisolasi per tagihan/per ruang: jumlah tagihan (materialize_bills)
  -- dan ruang (net_worth_snapshot) yang gagal pada run terakhir; run yang tuntas mengosongkannya.
  select 'DQ24', 'error', coalesce(sum(s.value::int), 0)::int from app.settings s
  where s.key in ('gagal_materialize_bills', 'gagal_net_worth_snapshot')
  union all
  -- DQ25 (0170) kesepakatan setoran: tepat dua bagian, keduanya anggota ruang itu.
  select 'DQ25', 'error', count(*)::int from app.space_agreements g
   where (select count(*) from app.space_agreement_parts p where p.agreement_id = g.id) <> 2
      or exists (select 1 from app.space_agreement_parts p
                  where p.agreement_id = g.id
                    and not exists (select 1 from app.space_members m
                                     where m.space_id = g.space_id and m.user_id = p.user_id))
$$;

-- migrate:down
-- Hanya lokal/CI (BSD §12: maju-saja di produksi). Ditolak bila app.settings env = 'prod' atau sudah ada arsip.
do $$
begin
  if (select s.value from app.settings s where s.key = 'env') = 'prod' then
    raise exception using errcode = 'DK500', message = 'migrate_down_blocked_prod';
  end if;
  if exists (select 1 from app.spaces s where s.closed_at is not null) then
    raise exception using errcode = 'DK500', message = 'archive_exists';
  end if;
end $$;

CREATE OR REPLACE FUNCTION api.create_invitation(p_email text, p_token_hash bytea)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
end $function$;

CREATE OR REPLACE FUNCTION api.update_user_settings(p_space_mode text DEFAULT NULL::text, p_kas_terpisah_aktif boolean DEFAULT NULL::boolean, p_fur text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid  uuid := private.require_user();
  v_mode text;
  v_kas  boolean;
  v_fur  text;
begin
  if p_space_mode is not null and p_space_mode not in ('sendiri', 'berdua') then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'space_mode';
  end if;
  if p_fur is not null and p_fur not in ('jahe', 'abu', 'krem', 'cokelat') then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'fur';
  end if;
  -- Nilai sekarang (tersimpan atau bawaan) sebagai dasar perubahan sebagian.
  select g.space_mode, g.kas_terpisah_aktif, g.fur into v_mode, v_kas, v_fur
    from app.user_settings_for(v_uid) g;
  if p_space_mode = 'sendiri' and exists (
       select 1
         from app.space_members m
         join app.spaces sp on sp.id = m.space_id and sp.kind = 'shared'
        where m.user_id = v_uid
          and (select count(*) from app.space_members m2 where m2.space_id = m.space_id) > 1) then
    raise exception using errcode = 'DK422', message = 'partner_exists';
  end if;
  if p_kas_terpisah_aktif is not null and not p_kas_terpisah_aktif and v_kas and exists (
       select 1
         from app.accounts a
         join app.spaces sp on sp.id = a.space_id and sp.kind = 'personal'
        where sp.owner_user_id = v_uid and a.pocket = 'kantor' and a.archived_at is null) then
    raise exception using errcode = 'DK422', message = 'kas_in_use';
  end if;
  v_mode := coalesce(p_space_mode, v_mode);
  v_kas := coalesce(p_kas_terpisah_aktif, v_kas);
  v_fur := coalesce(p_fur, v_fur);
  insert into app.user_settings (user_id, space_mode, kas_terpisah_aktif, fur, updated_at)
  values (v_uid, v_mode, v_kas, v_fur, app.now())
  on conflict (user_id) do update
    set space_mode = excluded.space_mode,
        kas_terpisah_aktif = excluded.kas_terpisah_aktif,
        fur = excluded.fur,
        updated_at = excluded.updated_at;
  return jsonb_build_object('space_mode', v_mode, 'kas_terpisah_aktif', v_kas, 'fur', v_fur);
end $function$;

CREATE OR REPLACE FUNCTION app.review_sendiri_mode(p_space_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1
      from app.space_members m
      join app.spaces s on s.id = m.space_id and s.kind = 'shared'
     where m.space_id = p_space_id and p_space_id = any (app.my_space_ids())
    having count(*) = 2
       and not exists (select 1 from app.space_members x
                         join app.account_closures c on c.user_id = x.user_id and c.anonymized_at is not null
                        where x.space_id = p_space_id)
       and exists (select 1 from app.space_members x
                     join app.user_settings u on u.user_id = x.user_id and u.space_mode = 'sendiri'
                    where x.space_id = p_space_id)
  )
$function$;

CREATE OR REPLACE FUNCTION app.review_together_since(p_space_id uuid)
 RETURNS timestamp with time zone
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select max(m.joined_at)
    from app.space_members m
    join app.spaces s on s.id = m.space_id and s.kind = 'shared'
   where m.space_id = p_space_id and p_space_id = any (app.my_space_ids())
  having count(*) = 2
     and not exists (select 1 from app.space_members x
                       join app.account_closures c on c.user_id = x.user_id and c.anonymized_at is not null
                      where x.space_id = p_space_id)
     and not exists (select 1 from app.space_members x
                       join app.user_settings u on u.user_id = x.user_id and u.space_mode = 'sendiri'
                      where x.space_id = p_space_id)
$function$;

CREATE OR REPLACE FUNCTION private.reserved_seats(p_exclude_grant uuid DEFAULT NULL::uuid)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION private.provision_user(p_user_id uuid, p_display_name text, p_household_id uuid, p_expected_email text, p_grant_id uuid DEFAULT NULL::uuid, p_payday smallint DEFAULT NULL::smallint, p_seats smallint DEFAULT 2)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
end $function$;

CREATE OR REPLACE FUNCTION api.request_account_deletion()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
end $function$;

CREATE OR REPLACE FUNCTION audit.log(p_event text, p_ip inet DEFAULT NULL::inet, p_user_agent text DEFAULT NULL::text, p_space_id uuid DEFAULT NULL::uuid, p_meta jsonb DEFAULT '{}'::jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
end $function$;

CREATE OR REPLACE FUNCTION jobs.materialize_bills(p_through date DEFAULT NULL::date)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_id uuid;
  v_n  int := 0;
  v_f  int := 0;
begin
  for v_id in select b.id from app.bills b where b.archived_at is null order by b.id loop
    begin
      v_n := v_n + private.materialize_bill(v_id, p_through);
      set constraints all immediate;
      set constraints all deferred;
    exception when others then
      v_f := v_f + 1;
      raise warning 'materialize_bill_failed sqlstate=%', sqlstate;
    end;
  end loop;
  if v_f > 0 then
    insert into app.settings (key, value) values ('gagal_materialize_bills', v_f::text)
    on conflict (key) do update set value = excluded.value;
  else
    delete from app.settings where key = 'gagal_materialize_bills';
  end if;
  return v_n;
end $function$;

CREATE OR REPLACE FUNCTION jobs.net_worth_snapshot()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_y    date := app.today() - 1;
  v_min  date := app.today() - 400;
  v_sp   uuid[];
  v_xmin xid[];
  v_id   uuid;
  v_n    int := 0;
  v_got  int;
  v_f    int := 0;
begin
  select coalesce(array_agg(d.space_id), '{}'), coalesce(array_agg(d.xmin), '{}') into v_sp, v_xmin
    from app.nw_dirty d;
  for v_id in select sp.id from app.spaces sp order by sp.id loop
    begin
      insert into app.net_worth_snapshots as s (space_id, on_date, kas, aset, saham_pasar, saham_tanpa_harga, piutang,
                                                utang, total, price_as_of, computed_at)
      select r.id, g.d::date, n.kas, n.aset, n.saham_pasar, n.saham_tanpa_harga, n.piutang, n.utang, n.total,
             n.price_as_of, app.now()
        -- Mulai dari tanda hari kotor atau dari hari sesudah snapshot terakhir ruang itu (malam yang terlewat
        -- karena worker mati diisi ulang), tidak lebih lama dari 400 hari.
        from (select sp.id, greatest(least(coalesce(d.from_date, v_y),
                     coalesce((select max(s2.on_date) + 1 from app.net_worth_snapshots s2 where s2.space_id = sp.id), v_y),
                     v_y), v_min) as f
                from app.spaces sp left join app.nw_dirty d on d.space_id = sp.id
               where sp.id = v_id) r
       cross join lateral pg_catalog.generate_series(r.f::timestamp, v_y::timestamp, interval '1 day') g (d)
       cross join lateral app.net_worth_at(r.id, g.d::date) n
      on conflict (space_id, on_date) do update
        set kas = excluded.kas, aset = excluded.aset, saham_pasar = excluded.saham_pasar,
            saham_tanpa_harga = excluded.saham_tanpa_harga, piutang = excluded.piutang, utang = excluded.utang,
            total = excluded.total, price_as_of = excluded.price_as_of, computed_at = excluded.computed_at;
      get diagnostics v_got = row_count;
      -- Hanya versi tanda yang dibaca di atas (xmin sama); tanda yang diperbarui sesudahnya menunggu run berikutnya.
      delete from app.nw_dirty d using unnest(v_sp, v_xmin) x (s, xm)
       where d.space_id = v_id and d.space_id = x.s and d.xmin = x.xm;
      set constraints all immediate;
      set constraints all deferred;
      v_n := v_n + v_got;
    exception when others then
      v_f := v_f + 1;
      raise warning 'net_worth_snapshot_failed sqlstate=%', sqlstate;
    end;
  end loop;
  if v_f > 0 then
    insert into app.settings (key, value) values ('gagal_net_worth_snapshot', v_f::text)
    on conflict (key) do update set value = excluded.value;
  else
    delete from app.settings where key = 'gagal_net_worth_snapshot';
  end if;
  return v_n;
end $function$;

CREATE OR REPLACE FUNCTION jobs.purge_voided()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_ids uuid[];
  v_n int := 0;
begin
  -- 0136: konteks patungan (tg_split_guard) dan baris patungan batal > 90 hari lebih dulu (FK dari entri;
  -- pemulihan ditolak sesudah 90 hari, entrinya batal di waktu yang sama). Pelunasan batal selalu belum
  -- diterima (CHECK), jadi tidak merujuk kaki terima.
  insert into private.split_ctx values (pg_catalog.pg_current_xact_id()) on conflict do nothing;
  -- 0143: konteks saham (tg_stock_guard): entri trade batal ikut lintasan di bawah, trade sesudahnya (FK dari entri).
  insert into private.stock_ctx values (pg_catalog.pg_current_xact_id()) on conflict do nothing;
  delete from app.settlements t where t.voided_at < app.now() - interval '90 days';
  delete from app.splits s where s.voided_at < app.now() - interval '90 days';
  for i in 1..2 loop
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
        and not (e.voided_with_debt and exists (
              select 1 from app.debts d
              where d.space_id = e.space_id and d.id = e.debt_id
                and d.voided_at >= app.now() - interval '90 days'))
        -- 0136: entri (atau pasangannya) yang masih dirujuk baris patungan tidak ikut.
        and not exists (
              select 1 from app.entries p
              where (p.id = e.id or (e.link_id is not null and p.link_id = e.link_id))
                and (exists (select 1 from app.splits s where p.id in (s.in_entry_id, s.expense_entry_id))
                     or exists (select 1 from app.settlements t
                                 where p.id in (t.in_entry_id, t.received_entry_id))))
      order by e.id
      for update of e
    ) x;
    exit when cardinality(v_ids) = 0;
    v_n := v_n + private.purge_entries(v_ids, 'purge_voided');
  end loop;
  delete from app.debts d
   where d.voided_at < app.now() - interval '90 days'
     and not exists (select 1 from app.entries e where e.space_id = d.space_id and e.debt_id = d.id);
  delete from app.stock_trades t
   where t.voided_at < app.now() - interval '90 days'
     and not exists (select 1 from app.entries e where e.space_id = t.space_id and e.stock_trade_id = t.id);
  delete from app.stock_prices p where p.status = 'held' and p.on_date < app.today() - 90;
  delete from private.stock_ctx where xid = pg_catalog.pg_current_xact_id();
  delete from private.split_ctx where xid = pg_catalog.pg_current_xact_id();
  return v_n;
end $function$;

CREATE OR REPLACE FUNCTION jobs.price_targets()
 RETURNS TABLE(ticker text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select x.t from (
    select distinct p.ticker as t
      from app.stock_positions p
      join app.accounts a on a.id = p.account_id
      join app.spaces sp on sp.id = p.space_id
      join app.households h on h.id = sp.household_id
     where p.shares > 0 and a.archived_at is null and h.price_feed_enabled
  ) x
  order by x.t collate "C"
$function$;

CREATE OR REPLACE FUNCTION jobs.price_request_claim()
 RETURNS TABLE(ticker text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
end $function$;

CREATE OR REPLACE FUNCTION jobs.enqueue_bill_h1_reminders()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
end $function$;

CREATE OR REPLACE FUNCTION jobs.dispatch_in_app_reminders()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
end $function$;

CREATE OR REPLACE FUNCTION api.wa_reminder_bills()
 RETURNS TABLE(space_kind text, name text, amount bigint, due_on date, days_until integer)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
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
end $function$;

CREATE OR REPLACE FUNCTION jobs.price_ingest(p_on date, p_rows jsonb, p_provisional boolean, p_scope text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
end $function$;

drop function api.join_partner(bytea);
drop function private.join_partner(uuid, bytea);
drop function private.discard_empty_shared(uuid);
drop function api.ack_separation_notice(uuid);
drop function api.separation_notices();
drop function api.list_archives();
drop function api.remove_partner(uuid);
drop function api.leave_shared(uuid);
drop function api.leave_overview(uuid);
drop function private.separation_mail(jsonb);
drop function private.separate_shared(uuid, uuid, uuid, text);
create or replace function private.dq_run()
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
  -- DQ03 bentuk line per kind, entri hidup (aturan private.assert_entry_shape, 0101; utang 0130; valuasi 0140)
  select 'DQ03', 'error', count(*)::int from (
    select e.id
    from app.entries e
    left join lateral (
      select count(*) filter (where l.role = 'main')    as n_main,
             count(*) filter (where l.role = 'counter') as n_counter,
             count(*) filter (where l.role = 'fee')     as n_fee,
             sum(l.amount) filter (where l.role = 'main')    as m_amt,
             sum(l.amount) filter (where l.role = 'counter') as c_amt,
             sum(l.amount) filter (where l.role = 'fee')     as f_amt,
             (array_agg(l.account_id) filter (where l.role = 'main'))[1]    as m_acc,
             (array_agg(l.account_id) filter (where l.role = 'counter'))[1] as c_acc,
             (array_agg(l.account_id) filter (where l.role = 'fee'))[1]     as f_acc
      from app.entry_lines l where l.entry_id = e.id
    ) s on true
    left join app.debts d on d.id = e.debt_id
    left join app.accounts ma on ma.id = s.m_acc
    where e.voided_at is null
      and not coalesce(
        s.n_main = 1
        and (s.n_fee = 0 or (s.f_amt < 0 and s.f_acc = s.m_acc))
        and case
          when e.kind in ('income', 'reimbursement', 'opening_balance') then
               s.n_counter = 0 and s.n_fee = 0 and s.m_amt > 0
          when e.kind = 'expense' then s.n_counter = 0 and s.n_fee = 0 and s.m_amt < 0
          when e.kind = 'transfer' then
               s.n_counter = 1 and s.m_amt < 0 and s.c_amt = -s.m_amt and s.c_acc <> s.m_acc
          when e.kind = 'space_transfer' then
               s.n_counter = 0
               and case e.direction when 'out' then s.m_amt < 0
                                    else s.m_amt > 0 and s.n_fee = 0 end
          when e.kind = 'adjustment' then s.n_counter = 0 and s.n_fee = 0
          -- Paritas dengan assert_entry_shape 0130 (entri hidup saja, jadi utang harus hidup).
          when e.kind = 'debt_principal' then
               s.n_counter = 0 and s.n_fee = 0 and d.voided_at is null and ma.pocket <> 'kantor'
               and d.mode = 'baru' and abs(s.m_amt) = d.principal
               and case d.direction when 'borrowed' then s.m_amt > 0 when 'lent' then s.m_amt < 0 end
          when e.kind = 'debt_payment' then
               s.n_counter = 0 and s.n_fee = 0 and d.voided_at is null and ma.pocket <> 'kantor'
               and case d.direction when 'borrowed' then s.m_amt < 0 when 'lent' then s.m_amt > 0 end
          -- 0140: paritas dengan assert_entry_shape cabang valuation (satu line main di dompet aset).
          when e.kind = 'valuation' then s.n_counter = 0 and s.n_fee = 0 and ma.pocket = 'aset'
          else false
        end, false)
  ) x
  union all
  -- DQ05 (0131) sisa utang tidak negatif: Σ |main| cicilan hidup per utang <= principal. Kueri
  -- independen dari app.debt_balances; api.pay_debt dan pulihkan cicilan menjaga saat tulis.
  select 'DQ05', 'error', count(*)::int from app.debts d
  where d.principal < (select coalesce(sum(abs(l.amount)), 0) from app.entries e
                       join app.entry_lines l on l.entry_id = e.id and l.role = 'main'
                       where e.debt_id = d.id and e.kind = 'debt_payment' and e.voided_at is null)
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
    -- 0167: satu kaki saja diterima bila kaki itu ada di Bersama dan pencatatnya sudah dianonimkan (kaki
    -- Pribadi dihapus bersama akunnya); bentuk lain tetap pelanggaran.
    having (count(*) <> 2 or sum(l.amount) <> 0 or count(distinct (e.voided_at is null)) <> 1)
       and not (count(*) = 1 and bool_and(
             e.space_kind = 'shared'
             and exists (select 1 from app.account_closures c
                          where c.user_id = e.created_by and c.anonymized_at is not null)))
  ) x
  union all
  -- DQ06 version = jumlah history
  select 'DQ06', 'warn', count(*)::int from app.entries e
  where e.version <> (select count(*) from app.entry_history h where h.entry_id = e.id)
  union all
  -- DQ07 tabungan negatif sekarang, atau negatif di akhir 3 hari WIB terakhir berturut-turut
  select 'DQ07', 'warn', count(*)::int from (
    select a.id
    from app.accounts a
    left join (
      select l.account_id, l.amount, e.occurred_on
      from app.entry_lines l join app.entries e on e.id = l.entry_id
      where e.voided_at is null
    ) v on v.account_id = a.id
    where a.pocket <> 'patungan'  -- 0136: dompet sistem dijaga DQ16
    group by a.id, a.pocket
    having (a.pocket = 'tabungan' and coalesce(sum(v.amount), 0) < 0)
        or (coalesce(sum(v.amount) filter (where v.occurred_on <= (select app.today()) - 1), 0) < 0
            and coalesce(sum(v.amount) filter (where v.occurred_on <= (select app.today()) - 2), 0) < 0
            and coalesce(sum(v.amount) filter (where v.occurred_on <= (select app.today()) - 3), 0) < 0)
  ) x
  union all
  -- DQ08 (S14, 0144) snapshot H−1 = app.net_worth_at dihitung ulang; ruang bertanda kotor <= H−1 menunggu job
  select 'DQ08', 'warn', count(*)::int from app.net_worth_snapshots s
  cross join lateral app.net_worth_at(s.space_id, s.on_date) n
  where s.on_date = app.today() - 1
    and not exists (select 1 from app.nw_dirty d where d.space_id = s.space_id and d.from_date <= s.on_date)
    and (s.kas, s.aset, s.saham_pasar, s.saham_tanpa_harga, s.piutang, s.utang, s.total, s.price_as_of)
        is distinct from (n.kas, n.aset, n.saham_pasar, n.saham_tanpa_harga, n.piutang, n.utang, n.total, n.price_as_of)
  union all
  -- DQ09 line menunjuk akun ruang lain
  select 'DQ09', 'error', count(*)::int from app.entry_lines l
  join app.accounts a on a.id = l.account_id where a.space_id <> l.space_id
  union all
  -- DQ10 purge macet
  select 'DQ10', 'warn', count(*)::int from app.entries e
  where e.voided_at < app.now() - interval '97 days'
  union all
  -- DQ11 reimburse hidup menunjuk talangan hidup reimbursable di ruang yang sama
  select 'DQ11', 'error', count(*)::int from app.entries r
  where r.kind = 'reimbursement' and r.voided_at is null
    and not exists (
      select 1 from app.entries t
      where t.id = r.reimburses_entry_id and t.space_id = r.space_id and t.kind = 'expense'
        and t.reimbursable and t.voided_at is null)
  union all
  -- DQ12 Σ nominal reimburse hidup per talangan <= nominal talangan
  select 'DQ12', 'error', count(*)::int from (
    select r.reimburses_entry_id
    from app.entries r join app.entry_lines l on l.entry_id = r.id and l.role = 'main'
    where r.kind = 'reimbursement' and r.voided_at is null
    group by r.reimburses_entry_id
    having sum(l.amount) > (select -tl.amount from app.entry_lines tl
                            where tl.entry_id = r.reimburses_entry_id and tl.role = 'main')
  ) x
  union all
  -- DQ13 satu kewajiban: tagihan aktif + anggaran wajib, kategori induk sama, kemunculan tagihan
  -- (mulai bill_first_on; periode tagihan 0152: mingguan/tiap N bulan) di periode berlabel bulan
  -- anggaran. Dihitung per pasangan. Hanya label
  -- periode berjalan ke depan: label lampau yang bergeser karena payday_rule/app.holidays berubah
  -- tidak lagi memengaruhi aman dipakai, jadi tidak membuat alert merah selamanya.
  select 'DQ13', 'error', count(*)::int from app.bills b
  join app.categories c on c.id = b.category_id
  join app.budgets bu on bu.space_id = b.space_id and bu.wajib
                     and bu.category_id = coalesce(c.parent_id, c.id)
  where b.archived_at is null
    and bu.month >= (select pp.label_month from app.pay_period(b.space_id, app.today()) pp)
    and private.bill_due_in_label(b.space_id, b.day_of_month,
          private.bill_first_on(b.starts_on, b.created_at), b.ends_on, bu.month,
          b.repeat_unit, b.repeat_every, b.starts_on)
  union all
  -- DQ14 pohon anggaran (S10): rincian tanpa anggaran induk di label yang sama, atau jumlah rincian
  -- satu induk melewati anggaran induknya. Trigger private.tg_budget_tree menjaga saat tulis; cek ini
  -- menangkap baris yang lolos jalan lain (UPDATE massal/restore manual). Dihitung per (ruang, induk, label).
  select 'DQ14', 'error', count(*)::int from (
    select bu.space_id, c.parent_id, bu.month
    from app.budgets bu join app.categories c on c.id = bu.category_id
    where c.parent_id is not null
    group by bu.space_id, c.parent_id, bu.month
    having sum(bu.amount) > coalesce((select p.amount from app.budgets p
             where p.space_id = bu.space_id and p.category_id = c.parent_id and p.month = bu.month), 0)
  ) x
  union all
  -- DQ15 modal trading (S12, 0134; K7 S14 0142: tanpa transfer dompet trading <-> dompet saham): app.trading_capital = Σ ulang transfer hidup antara dompet
  -- trading dan dompet non-trading satu ruang (kueri independen membaca −main, view membaca
  -- counter) ditambah kaki space_transfer hidup di dompet trading (kueri independen membaca kaki
  -- pasangan di Bersama, view membaca kaki trading), capital_left/realized tidak negatif dan
  -- capital_left - realized = setor - tarik; dompet trading wajib di Pribadi (B10, CHECK) dan wajib
  -- ada di view.
  select 'DQ15', 'error', count(*)::int from (
    select a.id
    from app.accounts a
    left join app.trading_capital tc on tc.account_id = a.id
    left join lateral (
      select coalesce(sum(-m.amount) filter (where c.account_id = a.id), 0) as cin,
             coalesce(sum(-m.amount) filter (where m.account_id = a.id), 0) as cout
      from app.entries e
      join app.entry_lines m on m.entry_id = e.id and m.role = 'main'
      join app.entry_lines c on c.entry_id = e.id and c.role = 'counter'
      join app.accounts ma on ma.id = m.account_id
      join app.accounts ca on ca.id = c.account_id
      where e.kind = 'transfer' and e.voided_at is null
        and a.id in (m.account_id, c.account_id)
        and (ma.pocket = 'trading') <> (ca.pocket = 'trading')
        -- 0142 (K7): transfer dompet trading <-> dompet saham internal, bukan modal.
        and not exists (select 1 from app.asset_details d
                         where d.account_id in (m.account_id, c.account_id) and d.asset_kind = 'saham')
    ) s on true
    left join lateral (
      select coalesce(sum(-p.amount) filter (where e.direction = 'in'), 0) as cin,
             coalesce(sum(p.amount) filter (where e.direction = 'out'), 0) as cout
      from app.entries e
      join app.entry_lines l on l.entry_id = e.id and l.role = 'main' and l.account_id = a.id
      join app.entries pe on pe.link_id = e.link_id and pe.id <> e.id
      join app.entry_lines p on p.entry_id = pe.id and p.role = 'main'
      where e.kind = 'space_transfer' and e.voided_at is null
    ) st on true
    where a.pocket = 'trading'
      and (a.space_kind <> 'personal' or tc.account_id is null
           or tc.capital_in <> s.cin + st.cin or tc.capital_out <> s.cout + st.cout
           or tc.capital_left < 0 or tc.realized < 0
           or tc.capital_left - tc.realized <> s.cin + st.cin - s.cout - st.cout)
  ) x
  union all
  -- DQ16 patungan (S12, 0136): (a) saldo dompet sistem = Σ pelunasan hidup belum diterima; (b) per
  -- tagihan Σ bagian = nominal, kaki masuk dan pengeluaran ada di dompet sistem ruang itu senominal
  -- dengan status batal sama; (c) per pelunasan kaki masuk cocok, kaki terima (bila ada) hidup dan
  -- cocok; (d) entri hidup di dompet sistem wajib dirujuk baris patungan hidup; (e) Σ saldo anggota per
  -- ruang = 0. Kueri independen dari fungsi tulis 0136.
  select 'DQ16', 'error', count(*)::int from (
    select a.id from app.accounts a
    where a.pocket = 'patungan'
      and (select coalesce(sum(l.amount), 0) from app.entry_lines l join app.entries e on e.id = l.entry_id
            where l.account_id = a.id and e.voided_at is null)
          <> (select coalesce(sum(t.amount), 0) from app.settlements t
               where t.space_id = a.space_id and t.voided_at is null and t.received_entry_id is null)
    union all
    select s.id from app.splits s
    where s.amount <> (select coalesce(sum(sh.amount), 0) from app.split_shares sh
                        where sh.space_id = s.space_id and sh.split_id = s.id)
       or not exists (select 1 from app.entries e
                      join app.entry_lines l on l.entry_id = e.id and l.role = 'main'
                      join app.accounts a on a.id = l.account_id
                      where e.id = s.in_entry_id and e.kind = 'space_transfer' and e.direction = 'in'
                        and a.pocket = 'patungan' and a.space_id = s.space_id and l.amount = s.amount
                        and (e.voided_at is null) = (s.voided_at is null))
       or not exists (select 1 from app.entries e
                      join app.entry_lines l on l.entry_id = e.id and l.role = 'main'
                      join app.accounts a on a.id = l.account_id
                      where e.id = s.expense_entry_id and e.kind = 'expense'
                        and a.pocket = 'patungan' and a.space_id = s.space_id and l.amount = -s.amount
                        and (e.voided_at is null) = (s.voided_at is null))
    union all
    select t.id from app.settlements t
    where not exists (select 1 from app.entries e
                      join app.entry_lines l on l.entry_id = e.id and l.role = 'main'
                      join app.accounts a on a.id = l.account_id
                      where e.id = t.in_entry_id and e.kind = 'space_transfer' and e.direction = 'in'
                        and a.pocket = 'patungan' and a.space_id = t.space_id and l.amount = t.amount
                        and (e.voided_at is null) = (t.voided_at is null))
       or (t.received_entry_id is not null and not exists (
                      select 1 from app.entries e
                      join app.entry_lines l on l.entry_id = e.id and l.role = 'main'
                      join app.accounts a on a.id = l.account_id
                      where e.id = t.received_entry_id and e.kind = 'space_transfer' and e.direction = 'out'
                        and a.pocket = 'patungan' and a.space_id = t.space_id and l.amount = -t.amount
                        and e.voided_at is null))
    union all
    select e.id from app.entries e
    join app.entry_lines l on l.entry_id = e.id
    join app.accounts a on a.id = l.account_id
    where a.pocket = 'patungan' and e.voided_at is null
      and not exists (select 1 from app.splits s
                      where s.voided_at is null and e.id in (s.in_entry_id, s.expense_entry_id))
      and not exists (select 1 from app.settlements t where t.voided_at is null and t.in_entry_id = e.id)
      and not exists (select 1 from app.settlements t where t.received_entry_id = e.id)
    union all
    select b.space_id from app.member_balances b group by b.space_id having sum(b.balance) <> 0
  ) x
  union all
  -- DQ17 tujuan (S13, 0137): tujuan aktif pada dompet terarsip, bukan tabungan, atau di ruang lain.
  -- private.tg_goal_guard dan api.archive_account (0138) menjaga saat tulis; cek ini menangkap baris yang
  -- lolos jalan lain (UPDATE massal/restore manual).
  select 'DQ17', 'error', count(*)::int from app.goals g
  join app.accounts a on a.id = g.account_id
  where g.status = 'active'
    and (a.archived_at is not null or a.pocket <> 'tabungan' or a.space_id <> g.space_id)
  union all
  -- DQ19 aset (S14, 0140): (a) dompet aset bersaldo negatif; (b) entri hidup di dompet aset selain transfer,
  -- transfer antar ruang, saldo awal, Cocokkan saldo, dan valuasi (pemasukan, pengeluaran/talangan,
  -- reimburse, utang), atau kaki antar ruang yang pasangannya dompet sistem patungan; (c) tagihan rutin
  -- menunjuk dompet aset; (d) rincian 1:1: dompet aset tanpa app.asset_details, rincian pada dompet bukan
  -- aset atau ruang lain, saham di Bersama. Penjaga private.tg_asset_ledger/tg_asset_guard dan
  -- private.assert_balance menjaga saat tulis; cek ini menangkap baris yang lolos jalan lain.
  select 'DQ19', 'error', count(*)::int from (
    select a.id from app.accounts a
    where a.pocket = 'aset'
      and (select coalesce(sum(l.amount), 0) from app.entry_lines l join app.entries e on e.id = l.entry_id
            where l.account_id = a.id and e.voided_at is null) < 0
    union all
    select e.id from app.entries e
    join app.entry_lines l on l.entry_id = e.id
    join app.accounts a on a.id = l.account_id and a.pocket = 'aset'
    where e.voided_at is null
      and (e.kind not in ('transfer', 'space_transfer', 'opening_balance', 'adjustment', 'valuation')
           or (e.kind = 'space_transfer' and exists (
                 select 1 from app.entries p
                 join app.entry_lines pl on pl.entry_id = p.id and pl.role = 'main'
                 join app.accounts pa on pa.id = pl.account_id
                 where p.link_id = e.link_id and p.id <> e.id and pa.pocket = 'patungan')))
    union all
    select b.id from app.bills b join app.accounts a on a.id = b.account_id where a.pocket = 'aset'
    union all
    select a.id from app.accounts a
    where a.pocket = 'aset' and not exists (select 1 from app.asset_details d where d.account_id = a.id)
    union all
    select d.account_id from app.asset_details d join app.accounts a on a.id = d.account_id
    where a.pocket <> 'aset' or a.space_id <> d.space_id or (d.asset_kind = 'saham' and a.space_kind <> 'personal')
  ) x
  union all
  -- DQ18 saham (S14, 0142; kueri independen dari app.stock_positions untuk (a)): (a) saldo buku dompet saham =
  -- Σ biaya perolehan trade hidup (beli lembar·harga + biaya, saham berjalan lembar·harga, jual −cost_removed);
  -- (b) per kode lembar dan biaya tidak negatif, lembar 0 = biaya 0; (c) tiap trade punya tepat entri yang
  -- diharapkan (beli/jual = satu transfer, saham berjalan = satu opening_balance, jual dengan untung/rugi ≠ 0 =
  -- + satu valuasi) dengan status batal sama dan nominal di dompet saham holding-nya; (d) entri hidup di dompet
  -- saham wajib tertaut trade dompet itu. private.tg_stock_guard menutup jalur generik saat tulis.
  select 'DQ18', 'error', count(*)::int from (
    select d.account_id from app.asset_details d
    where d.asset_kind = 'saham'
      and (select coalesce(sum(l.amount), 0) from app.entry_lines l join app.entries e on e.id = l.entry_id
            where l.account_id = d.account_id and e.voided_at is null)
          <> (select coalesce(sum(case t.side when 'buy' then t.shares * t.price + t.fee
                                              when 'opening' then t.shares * t.price
                                              else -t.cost_removed end), 0)
                from app.stock_trades t join app.stock_holdings h on h.id = t.holding_id
               where h.account_id = d.account_id and t.voided_at is null)
    union all
    select p.holding_id from app.stock_positions p
    where p.shares < 0 or p.cost_total < 0 or (p.shares = 0 and p.cost_total <> 0)
    union all
    select t.id from app.stock_trades t join app.stock_holdings h on h.id = t.holding_id
    cross join lateral (
      select t.shares * t.price - t.fee - t.tax as net,
             t.shares * t.price - t.fee - t.tax - t.cost_removed as pl
    ) v
    where (select count(*) from app.entries e where e.stock_trade_id = t.id)
            <> 1 + (t.side = 'sell' and v.pl <> 0)::int
       or not exists (
            select 1 from app.entries e join app.entry_lines l on l.entry_id = e.id and l.account_id = h.account_id
             where e.stock_trade_id = t.id and (e.voided_at is null) = (t.voided_at is null)
               and e.kind = case t.side when 'opening' then 'opening_balance' else 'transfer' end::app.entry_kind
               and l.amount = case t.side when 'buy' then t.shares * t.price + t.fee
                                          when 'opening' then t.shares * t.price else -v.net end)
       or (t.side = 'sell' and v.pl <> 0 and not exists (
            select 1 from app.entries e join app.entry_lines l on l.entry_id = e.id and l.account_id = h.account_id
             where e.stock_trade_id = t.id and e.kind = 'valuation' and (e.voided_at is null) = (t.voided_at is null)
               and l.amount = v.pl))
    union all
    select e.id from app.entries e
    join app.entry_lines l on l.entry_id = e.id
    join app.asset_details d on d.account_id = l.account_id and d.asset_kind = 'saham'
    where e.voided_at is null
      and not exists (select 1 from app.stock_trades t join app.stock_holdings h on h.id = t.holding_id
                       where t.id = e.stock_trade_id and h.account_id = l.account_id)
  ) x
  union all
  -- DQ20 trip (S15, 0146): entri hidup bertrip yang bukan pengeluaran biasa (bukan expense, talangan, atau
  -- dompet utama Kantor; K4) atau yang trip-nya bukan trip ruang entri itu. entries_trip_check, FK komposit,
  -- private.assert_entry_shape, dan fungsi tulis (0148) menjaga saat tulis; cek ini menangkap baris yang
  -- lolos jalan lain (UPDATE massal/restore manual). Total trip memakai kelas expense, jadi pelanggaran
  -- di sini akan memasukkan Kantor/talangan ke angka trip.
  select 'DQ20', 'error', count(*)::int from app.entries e
  where e.trip_id is not null and e.voided_at is null
    and (e.kind <> 'expense' or e.reimbursable
         or exists (select 1 from app.entry_lines l join app.accounts a on a.id = l.account_id
                     where l.entry_id = e.id and l.role = 'main' and a.pocket = 'kantor')
         or not exists (select 1 from app.trips t where t.id = e.trip_id and t.space_id = e.space_id))
  union all
  -- DQ21 saldo historis aset (BUG-13, 0158): dompet aset yang saldonya pernah negatif di tanggal lampau
  -- (setoran/tarik atau Cocokkan saldo bertanggal mundur). Hanya saldo sekarang yang dijaga saat tulis
  -- (DQ19a), jadi ini peringatan, bukan galat: catatan lama tetap boleh diisi (keputusan pemilik 2026-12-21).
  -- Saldo berjalan dihitung per tanggal transaksi (total per hari), sehingga urutan dalam satu hari tidak dihitung.
  select 'DQ21', 'warn', count(distinct t.account_id)::int from (
    select l.account_id,
           sum(sum(l.amount)) over (partition by l.account_id order by e.occurred_on) as running
      from app.entry_lines l
      join app.entries e on e.id = l.entry_id and e.voided_at is null
      join app.accounts a on a.id = l.account_id and a.pocket = 'aset'
     group by l.account_id, e.occurred_on
  ) t
  where t.running < 0
  union all
  -- DQ22 (0164) porsi setoran Tujuan Bersama aktif: tepat dua bagian, total persen 100, kedua orang anggota ruang,
  -- tujuan ada di ruang Bersama yang sama. Kueri independen dari fungsi tulis api.set_goal_shares.
  select 'DQ22', 'error', count(*)::int from app.goal_share_plans pl
  where pl.ended_at is null
    and ((select coalesce(sum(p.percent), 0) from app.goal_share_parts p where p.plan_id = pl.id) <> 100
         or (select count(*) from app.goal_share_parts p where p.plan_id = pl.id) <> 2
         or exists (select 1 from app.goal_share_parts p
                    where p.plan_id = pl.id
                      and not exists (select 1 from app.space_members m
                                      where m.space_id = pl.space_id and m.user_id = p.user_id))
         or not exists (select 1 from app.goals g
                        where g.id = pl.goal_id and g.space_id = pl.space_id and g.space_kind = 'shared'))
  union all
  -- DQ23 (0167) penutupan akun yang lewat dari jadwal hapus lebih dari 24 jam dan belum dianonimkan.
  -- DQ jalan 01.00 WIB dan penghapusan 01.29 WIB, jadi akun yang normal tidak menyentuh batas ini.
  select 'DQ23', 'error', count(*)::int from app.account_closures c
  where c.cancelled_at is null and c.anonymized_at is null
    and c.purge_after < app.now() - interval '24 hours'
  union all
  -- DQ24 (0167) kegagalan job malam yang diisolasi per tagihan/per ruang: jumlah tagihan (materialize_bills)
  -- dan ruang (net_worth_snapshot) yang gagal pada run terakhir; run yang tuntas mengosongkannya.
  select 'DQ24', 'error', coalesce(sum(s.value::int), 0)::int from app.settings s
  where s.key in ('gagal_materialize_bills', 'gagal_net_worth_snapshot')
  union all
  -- DQ25 (0170) kesepakatan setoran: tepat dua bagian, keduanya anggota ruang itu.
  select 'DQ25', 'error', count(*)::int from app.space_agreements g
   where (select count(*) from app.space_agreement_parts p where p.agreement_id = g.id) <> 2
      or exists (select 1 from app.space_agreement_parts p
                  where p.agreement_id = g.id
                    and not exists (select 1 from app.space_members m
                                     where m.space_id = g.space_id and m.user_id = p.user_id))
$$;
drop function private.revoke_closing_invites(uuid, boolean);
drop function private.is_closing(uuid);
drop function private.new_shared_space(uuid, uuid, smallint);
drop function private.space_has_content(uuid);
drop table app.separation_notices;
alter table audit.events drop constraint events_event_check;
alter table audit.events add constraint events_event_check check (event in (
  'login_success', 'login_failed', 'logout', 'step_up', 'password_reset_requested', 'password_reset_done', 'factor_added', 'factor_removed', 'recovery_code_used', 'recovery_codes_regenerated', 'session_revoked', 'invitation_created', 'invitation_revoked', 'invitation_declined', 'invitation_accepted', 'space_member_change', 'unfinished_user_purged', 'export', 'space_move', 'entry_purged', 'purge_voided', 'db_manual_access', 'deploy', 'wa_linked', 'wa_unlinked', 'account_deletion_requested', 'account_deletion_cancelled', 'account_closed', 'beta_invite_created', 'beta_invite_revoked', 'signup_mode_changed', 'signup_cap_changed'));
do $$
declare
  r record;
begin
  for r in
    select c.relname from pg_catalog.pg_class c
      join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      join pg_catalog.pg_attribute a on a.attrelid = c.oid and a.attname = 'space_id' and not a.attisdropped
     where n.nspname = 'app' and c.relkind in ('r', 'p') and not c.relispartition
  loop
    execute pg_catalog.format('drop trigger a_space_archived_guard on app.%I', r.relname);
  end loop;
end $$;
drop trigger a_space_close_guard on app.spaces;
drop function private.tg_space_close_guard();
drop function private.tg_space_archived_guard();
drop index app.spaces_one_shared;
create unique index spaces_one_shared on app.spaces (household_id) where kind = 'shared';
alter table app.goal_share_plans drop constraint goal_share_plans_ended_reason_check;
alter table app.goal_share_plans add constraint goal_share_plans_ended_reason_check
  check (ended_reason = any (array['replaced', 'stopped', 'account_closed']));
alter table app.spaces drop constraint spaces_closed_check;
alter table app.spaces drop column closed_reason, drop column closed_by, drop column closed_at;
