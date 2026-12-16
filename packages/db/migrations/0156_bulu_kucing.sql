-- migrate:up
-- Bulu kucing Pribadi per pengguna (docs/design/meong-tema-kucing.md): pilihan tampilan maskot,
-- disimpan di akun supaya ikut ke semua perangkat. Expand-only terhadap 0154: satu kolom bawaan
-- 'jahe' dan tiga fungsi diganti tanpa mengubah cara panggil lama.
--
-- - app.user_settings.fur: 'jahe' | 'abu' | 'krem' | 'cokelat', bawaan 'jahe' (baris lama ikut).
-- - app.user_settings_for / api.get_user_settings mengembalikan kolom ketiga `fur`. Image web lama
--   memilih kolom bernama (space_mode, kas_terpisah_aktif), jadi tidak terganggu.
-- - api.update_user_settings mendapat argumen ketiga p_fur (bawaan NULL = tidak diubah). Panggilan
--   lama dengan dua argumen tetap jalan; hasil jsonb bertambah kunci `fur` yang diabaikan image lama.
-- - Nilai asing = DK400 invalid_argument (detail fur). Tidak ada efek ke uang, ruang, atau dompet.

alter table app.user_settings
  add column fur text not null default 'jahe'
  check (fur in ('jahe', 'abu', 'krem', 'cokelat'));

drop function api.update_user_settings(text, boolean);
drop function api.get_user_settings();
drop function app.user_settings_for(uuid);

create function app.user_settings_for(p_uid uuid)
returns table (space_mode text, kas_terpisah_aktif boolean, fur text)
language sql stable set search_path = '' as $$
  select coalesce(s.space_mode, 'berdua'),
         coalesce(s.kas_terpisah_aktif,
           exists (select 1
                     from app.accounts a
                     join app.spaces sp on sp.id = a.space_id and sp.kind = 'personal'
                    where sp.owner_user_id = p_uid and a.pocket = 'kantor'
                      and a.archived_at is null)),
         coalesce(s.fur, 'jahe')
    from (select 1) one
    left join app.user_settings s on s.user_id = p_uid
$$;

grant execute on function app.user_settings_for(uuid) to dompetku_web, dompetku_api;

create function api.get_user_settings()
returns table (space_mode text, kas_terpisah_aktif boolean, fur text)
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
                                         p_kas_terpisah_aktif boolean default null,
                                         p_fur text default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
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
drop function api.update_user_settings(text, boolean, text);
drop function api.get_user_settings();
drop function app.user_settings_for(uuid);
alter table app.user_settings drop column fur;

create function app.user_settings_for(p_uid uuid)
returns table (space_mode text, kas_terpisah_aktif boolean)
language sql stable set search_path = '' as $$
  select coalesce(s.space_mode, 'berdua'),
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
