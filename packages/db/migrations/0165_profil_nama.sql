-- migrate:up
-- Nama panggilan sendiri (halaman Profil): pengguna mengganti `display_name` miliknya. Expand-only:
-- satu fungsi baru, tanpa kolom atau tabel baru, tanpa mengubah fungsi lama, jadi image web
-- sebelum PR ini tetap jalan terhadap skema ini.
--
-- - api.update_profile_name(p_display_name) menimpa `app.profiles.display_name` DAN `initial` milik
--   pemanggil dalam satu pernyataan, supaya keduanya tidak pernah berbeda. `initial` dihitung
--   persis seperti `private.provision_user`: `upper(left(nama, 1))` (satu karakter, aman untuk
--   emoji dan huruf non-ASCII; CHECK tabel mengizinkan 1 sampai 2 karakter).
-- - Pengguna dari `private.require_user()`, tidak pernah dari parameter: tidak ada cara mengubah
--   nama pasangan. RLS `own_update` tidak dipakai (fungsi DEFINER); WHERE user_id = pemanggil.
-- - `payday_day` dan kolom lain tidak disentuh (rancangan BSD api.update_profile menimpa
--   payday_day; di sini sengaja hanya nama).
-- - Nama dirapikan `btrim`, 1 sampai 40 karakter (sama dengan CHECK tabel), tanpa karakter
--   kontrol (baris baru, tab, NUL). Salah = DK400 invalid_argument dengan detail:
--   `display_name_empty` | `display_name_too_long` | `display_name_invalid`.
-- - Profil belum ada (akun belum diprovisi) = DK404 not_found. Akun yang sudah dihapus
--   ("Pengguna terhapus", initial '?') tidak bisa masuk, jadi tidak sampai ke sini.
-- - Tidak ada efek ke uang, ruang, dompet, atau ledger. Nama dibaca langsung dari profil oleh
--   roster Bersama, sapaan Beranda, dan riwayat, jadi perubahan tampil di layar pasangan begitu
--   halamannya dimuat ulang.

create function api.update_profile_name(p_display_name text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid  uuid := private.require_user();
  v_name text := btrim(coalesce(p_display_name, ''));
  v_init text;
begin
  if v_name = '' then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'display_name_empty';
  end if;
  if length(v_name) > 40 then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'display_name_too_long';
  end if;
  if v_name ~ '[[:cntrl:]]' then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'display_name_invalid';
  end if;
  v_init := upper(left(v_name, 1));
  update app.profiles
     set display_name = v_name, initial = v_init, updated_at = app.now()
   where user_id = v_uid;
  if not found then
    raise exception using errcode = 'DK404', message = 'not_found';
  end if;
  return jsonb_build_object('display_name', v_name, 'initial', v_init);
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
drop function api.update_profile_name(text);
