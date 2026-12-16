-- Pengaturan pengguna (0154; docs/design/pengaturan-bingkai.md): app.user_settings RLS milik sendiri,
-- api.get_user_settings (bawaan terhitung) dan api.update_user_settings (mode ruang Sendiri/Berdua,
-- saklar Kas Terpisah; Sendiri ditolak bila pasangan sudah anggota; mematikan kas ditolak selama
-- masih ada kas aktif). Jam dipatok.
-- ID: B13
begin;
select plan(21);
select tests.fixture();
select tests.clock_at('2026-03-20 10:00+07');

select tests.space_id(tests.n(), 'personal') as np \gset
select tests.account(tests.n(), :'np', 'Kas RT', 'kantor', 10000, '2026-01-01') as kas1 \gset

create function pg_temp.get(p_uid uuid) returns text
language sql as $$
  select tests.web_val(p_uid, $q$select space_mode || ':' || kas_terpisah_aktif from api.get_user_settings()$q$)
$$;
create function pg_temp.fur(p_uid uuid) returns text
language sql as $$
  select tests.web_val(p_uid, $q$select fur from api.get_user_settings()$q$)
$$;
create function pg_temp.upd(p_uid uuid, p_args text) returns jsonb
language sql as $$
  select tests.web_val(p_uid, 'select api.update_user_settings(' || p_args || ')')::jsonb
$$;
create function pg_temp.err(p_uid uuid, p_sql text) returns text
language plpgsql as $$
declare
  v_state text;
  v_msg   text;
begin
  perform tests.web_val(p_uid, p_sql);
  return 'ok';
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
  return v_state || ':' || v_msg;
end $$;

-- ===== Kontrak fungsi =====
select is((select string_agg(p.proname || ' ' || p.prosecdef || ' ' || p.provolatile::text || ' ' || p.proowner::regrole,
                              ',' order by p.proname)
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'api' and p.proname in ('get_user_settings', 'update_user_settings')),
  'get_user_settings false s dompetku_owner,update_user_settings true v dompetku_api',
  'get_user_settings INVOKER STABLE milik owner; update_user_settings DEFINER milik api');
select is(pg_temp.err(null, $$select count(*) from api.get_user_settings()$$),
  'DK401:unauthenticated', 'get_user_settings tanpa pengguna = DK401');
select is(pg_temp.err(null, $$select api.update_user_settings('berdua')$$),
  'DK401:unauthenticated', 'update_user_settings tanpa pengguna = DK401');

-- ===== Bawaan terhitung (belum ada baris) =====
select is(tests.owner_val(null, 'select count(*) from app.user_settings'), '0', 'belum ada baris tersimpan');
select is(pg_temp.get(tests.n()), 'berdua:true', 'bawaan: berdua; punya kas aktif = kas aktif');
select is(pg_temp.get(tests.f()), 'berdua:false', 'bawaan F: berdua, tanpa kas = kas mati');

-- ===== Validasi =====
select is(pg_temp.err(tests.n(), $$select api.update_user_settings('lainnya')$$),
  'DK400:invalid_argument', 'mode asing = DK400');
select is(pg_temp.err(tests.n(), $$select api.update_user_settings('sendiri')$$),
  'DK422:partner_exists', 'Sendiri ditolak selama pasangan masih anggota Bersama');
select is(pg_temp.err(tests.n(), $$select api.update_user_settings(null, false)$$),
  'DK422:kas_in_use', 'mematikan Kas Terpisah ditolak selama ada kas aktif');

-- ===== Perubahan sebagian dan tersimpan =====
select is(pg_temp.upd(tests.n(), $$'berdua', null$$)::text, '{"fur": "jahe", "space_mode": "berdua", "kas_terpisah_aktif": true}',
  'ubah sebagian: NULL = tidak diubah');
select is(tests.owner_val(null, $$select count(*) from app.user_settings where user_id = '11111111-1111-1111-1111-111111111111'$$), '1',
  'baris tersimpan setelah pengaturan pertama');

-- Kas diarsipkan: mematikan boleh, nilai tersimpan menggantikan bawaan.
select tests.owner_exec(null, format($$update app.accounts set archived_at = now() where id = %L$$, :'kas1'));
select is(pg_temp.upd(tests.n(), $$null, false$$)::text, '{"fur": "jahe", "space_mode": "berdua", "kas_terpisah_aktif": false}',
  'kas terarsip: Kas Terpisah boleh dimatikan');
select is(pg_temp.get(tests.n()), 'berdua:false', 'get membaca nilai tersimpan');
select is(pg_temp.upd(tests.n(), $$null, true$$)::text, '{"fur": "jahe", "space_mode": "berdua", "kas_terpisah_aktif": true}',
  'Kas Terpisah boleh dinyalakan lagi');

-- ===== Bulu kucing (0156) =====
select is(pg_temp.fur(tests.n()), 'jahe', 'bulu bawaan = jahe');
select is(pg_temp.err(tests.n(), $$select api.update_user_settings(null, null, 'ungu')$$),
  'DK400:invalid_argument', 'bulu asing = DK400');
select is(pg_temp.upd(tests.n(), $$null, null, 'abu'$$)->>'fur', 'abu', 'bulu bisa diganti, balikan memuat fur');
select is(pg_temp.upd(tests.n(), $$null, false, null$$)->>'fur', 'abu', 'ubah kolom lain tidak menimpa bulu');
select is(pg_temp.fur(tests.f()), 'jahe', 'bulu per pengguna: F tetap jahe');

-- ===== Isolasi =====
select pg_temp.upd(tests.f(), $$'berdua', false$$);
select is(tests.web_val(tests.n(), 'select count(*) from app.user_settings'), '1', 'RLS: N hanya melihat barisnya sendiri [B13]');
select is(tests.web_val(tests.f(), 'select count(*) from app.user_settings'), '1', 'RLS: F hanya melihat barisnya sendiri [B13]');

select * from finish();
rollback;
