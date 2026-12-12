-- migrate:up
-- Pengaturan pengguna (docs/design/pengaturan-bingkai.md): mode ruang Sendiri/Berdua dan saklar
-- Kas Terpisah. Expand-only: satu tabel dan dua fungsi; image web lama tidak membaca tabel ini.
--
-- - app.user_settings: satu baris per pengguna, RLS ENABLE + FORCE milik sendiri; tulis hanya lewat
--   api.update_user_settings (DEFINER). Baris dibuat saat pertama kali disimpan; sebelum itu
--   api.get_user_settings mengembalikan bawaan yang dihitung (bukan baris).
-- - Bawaan: space_mode = 'berdua' bila ruang Bersama pengguna punya lebih dari satu anggota, selain itu
--   'sendiri'; kas_terpisah_aktif = true bila pengguna punya dompet kantor yang belum diarsipkan.
--   Jadi pengguna yang sudah ada tidak berubah perilakunya; tanpa backfill baris.
-- - Sendiri ditolak selama pasangan sudah menjadi anggota Bersama (partner_exists).
-- - Mematikan Kas Terpisah ditolak selama masih ada dompet kas aktif (kas_in_use): arsipkan dulu.
--   Data tidak pernah dihapus oleh pengaturan ini.

create table app.user_settings (
  user_id            uuid primary key references auth."user" (id) on delete restrict,
  space_mode         text not null check (space_mode in ('sendiri', 'berdua')),
  kas_terpisah_aktif boolean not null,
  updated_at         timestamptz not null default now()
);

alter table app.user_settings enable row level security;
alter table app.user_settings force row level security;
create policy own_read on app.user_settings for select to dompetku_web, dompetku_api
  using (user_id = app.current_user_id());
create policy own_write on app.user_settings for all to dompetku_api
  using (user_id = app.current_user_id())
  with check (user_id = app.current_user_id());

grant select on app.user_settings to dompetku_web, dompetku_api, dompetku_auditor;
grant insert, update on app.user_settings to dompetku_api;

-- Nilai sekarang (tersimpan, atau bawaan terhitung) untuk satu pengguna. Fungsi app.* dipakai bersama
-- oleh api.get_user_settings (INVOKER) dan api.update_user_settings (DEFINER).
create function app.user_settings_for(p_uid uuid)
returns table (space_mode text, kas_terpisah_aktif boolean)
language sql stable set search_path = '' as $$
  select coalesce(s.space_mode,
           case when exists (select 1
                               from app.space_members m
                               join app.spaces sp on sp.id = m.space_id and sp.kind = 'shared'
                              where m.user_id = p_uid
                                and (select count(*) from app.space_members m2
                                      where m2.space_id = m.space_id) > 1)
                then 'berdua' else 'sendiri' end),
         coalesce(s.kas_terpisah_aktif,
           exists (select 1
                     from app.accounts a
                     join app.spaces sp on sp.id = a.space_id and sp.kind = 'personal'
                    where sp.owner_user_id = p_uid and a.pocket = 'kantor'
                      and a.archived_at is null))
    from (select 1) one
    left join app.user_settings s on s.user_id = p_uid
$$;

grant execute on function app.user_settings_for(uuid) to dompetku_web, dompetku_api;

create function api.get_user_settings()
returns table (space_mode text, kas_terpisah_aktif boolean)
language plpgsql stable set search_path = '' as $$
declare
  v_uid uuid := app.current_user_id();
begin
  if v_uid is null then
    raise exception using errcode = 'DK401', message = 'unauthenticated';
  end if;
  return query select * from app.user_settings_for(v_uid);
end $$;

-- NULL = tidak diubah. Idempoten secara alami (upsert nilai yang sama).
create function api.update_user_settings(p_space_mode text default null,
                                         p_kas_terpisah_aktif boolean default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid  uuid := private.require_user();
  v_mode text;
  v_kas  boolean;
begin
  if p_space_mode is not null and p_space_mode not in ('sendiri', 'berdua') then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'space_mode';
  end if;
  -- Nilai sekarang (tersimpan atau bawaan) sebagai dasar perubahan sebagian.
  select g.space_mode, g.kas_terpisah_aktif into v_mode, v_kas from app.user_settings_for(v_uid) g;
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
  insert into app.user_settings (user_id, space_mode, kas_terpisah_aktif, updated_at)
  values (v_uid, v_mode, v_kas, app.now())
  on conflict (user_id) do update
    set space_mode = excluded.space_mode,
        kas_terpisah_aktif = excluded.kas_terpisah_aktif,
        updated_at = excluded.updated_at;
  return jsonb_build_object('space_mode', v_mode, 'kas_terpisah_aktif', v_kas);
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
drop function api.update_user_settings(text, boolean);
drop function api.get_user_settings();
drop function app.user_settings_for(uuid);
drop table app.user_settings;
