-- Nama panggilan sendiri (0165; halaman Profil): api.update_profile_name menimpa display_name dan
-- initial MILIK PEMANGGIL saja, satu pernyataan, tanpa parameter user_id. Dibuktikan: kontrak fungsi,
-- DK401 tanpa pengguna, rapikan spasi, 1..40 karakter, tanpa karakter kontrol, huruf non-ASCII dan
-- emoji (initial tetap satu karakter dan sama dengan cara private.provision_user menghitungnya),
-- profil pasangan dan payday_day tidak tersentuh, nama baru tampil di roster Bersama untuk pasangan,
-- profil tidak ada = DK404. Jam dipatok.
-- ID: B13
begin;
select plan(25);
select tests.fixture();
select tests.clock_at('2026-03-20 10:00+07');

select tests.space_id(tests.n(), 'shared') as sh \gset

create function pg_temp.upd(p_uid uuid, p_name text) returns jsonb
language sql as $$
  select tests.web_val(p_uid, format('select api.update_profile_name(%L)', p_name))::jsonb
$$;
create function pg_temp.err(p_uid uuid, p_sql text) returns text
language plpgsql as $$
declare
  v_state  text;
  v_msg    text;
  v_detail text;
begin
  perform tests.web_val(p_uid, p_sql);
  return 'ok';
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text, v_detail = pg_exception_detail;
  return v_state || ':' || v_msg || ':' || coalesce(v_detail, '');
end $$;
create function pg_temp.prof(p_uid uuid) returns text
language sql as $$
  select tests.owner_val(null, format(
    'select display_name || ''|'' || initial from app.profiles where user_id = %L', p_uid))
$$;

-- ===== Kontrak fungsi =====
select is((select p.prosecdef || ' ' || p.provolatile::text || ' ' || p.proowner::regrole || ' ' || p.pronargs
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'api' and p.proname = 'update_profile_name'),
  'true v dompetku_api 1',
  'update_profile_name: DEFINER, VOLATILE, milik api, satu argumen (tanpa user_id)');
select is(pg_temp.err(null, $$select api.update_profile_name('Rani')$$),
  'DK401:unauthenticated:', 'tanpa pengguna = DK401');

-- ===== Mengganti nama sendiri =====
select is(pg_temp.prof(tests.n()), 'Novanda|N', 'awal N: nama dan initial dari provisi');
select is(pg_temp.prof(tests.f()), 'Farida|F', 'awal F');
select is(pg_temp.upd(tests.n(), 'Nova'), '{"initial": "N", "display_name": "Nova"}'::jsonb,
  'ganti nama: hasil memuat nama dan initial baru');
select is(pg_temp.prof(tests.n()), 'Nova|N', 'baris profil N berubah');
select is(pg_temp.prof(tests.f()), 'Farida|F', 'profil F (pasangan) tidak tersentuh');
select is(pg_temp.upd(tests.n(), 'rani')::jsonb ->> 'initial', 'R', 'initial selalu huruf kapital');
select is(pg_temp.prof(tests.n()), 'rani|R', 'nama tetap persis seperti diketik, initial kapital');

-- ===== Rapikan spasi, panjang =====
select is(pg_temp.upd(tests.n(), E'  Budi  ')::jsonb ->> 'display_name', 'Budi', 'spasi pinggir dibuang');
select is(pg_temp.err(tests.n(), $$select api.update_profile_name('')$$),
  'DK400:invalid_argument:display_name_empty', 'kosong ditolak');
select is(pg_temp.err(tests.n(), $$select api.update_profile_name('    ')$$),
  'DK400:invalid_argument:display_name_empty', 'hanya spasi ditolak');
select is(pg_temp.err(tests.n(), $$select api.update_profile_name(null)$$),
  'DK400:invalid_argument:display_name_empty', 'NULL ditolak');
select is(pg_temp.upd(tests.n(), repeat('a', 40))::jsonb ->> 'display_name', repeat('a', 40), '40 karakter boleh');
select is(pg_temp.err(tests.n(), format('select api.update_profile_name(%L)', repeat('a', 41))),
  'DK400:invalid_argument:display_name_too_long', '41 karakter ditolak');
select is(pg_temp.err(tests.n(), format('select api.update_profile_name(%L)', E'Ra\nni')),
  'DK400:invalid_argument:display_name_invalid', 'baris baru ditolak');
select is(pg_temp.err(tests.n(), format('select api.update_profile_name(%L)', E'Ra\tni')),
  'DK400:invalid_argument:display_name_invalid', 'tab ditolak');
select is(pg_temp.prof(tests.n()), repeat('a', 40) || '|A', 'penolakan tidak mengubah baris');

-- ===== Non-ASCII dan emoji =====
select is(pg_temp.upd(tests.n(), 'élan')::jsonb ->> 'initial', 'É', 'huruf beraksen: initial satu karakter');
select is(pg_temp.upd(tests.n(), '田中')::jsonb ->> 'initial', '田', 'aksara CJK: initial satu karakter');
select is(pg_temp.upd(tests.n(), '🦊 Rubah')::jsonb ->> 'initial', '🦊', 'emoji di depan: initial satu emoji');
select is(pg_temp.prof(tests.n()), '🦊 Rubah|🦊', 'emoji tersimpan utuh');

-- ===== payday_day tidak ikut berubah =====
select tests.raw_exec(format('update app.profiles set payday_day = 25 where user_id = %L', tests.n()));
select pg_temp.upd(tests.n(), 'Nova');
select is(tests.owner_val(null, format('select payday_day from app.profiles where user_id = %L', tests.n())),
  '25', 'payday_day tidak berubah');

-- ===== Pasangan melihat nama baru di Bersama =====
select is(tests.web_val(tests.f(), format(
    'select display_name from app.space_roster(%L) where user_id = %L', :'sh', tests.n())),
  'Nova', 'F melihat nama baru N di roster Bersama');

-- ===== Profil tidak ada =====
select tests.raw_exec(format('delete from app.profiles where user_id = %L', tests.f()));
select is(pg_temp.err(tests.f(), $$select api.update_profile_name('Rani')$$),
  'DK404:not_found:', 'tanpa baris profil = DK404');

select * from finish();
rollback;
