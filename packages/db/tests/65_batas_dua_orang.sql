-- pgTAP: batas dua orang masih utuh. 64_isolasi_rumah_tangga.sql melepas batas ini hanya di dalam
-- transaksinya sendiri lalu rollback; berkas ini (sesi dan transaksi terpisah, dijalankan sesudahnya)
-- membuktikan tidak ada yang tertinggal: definisi tetap, dan pendaftaran orang ketiga tetap ditolak.
-- ID: B1, B2
\set ON_ERROR_STOP 1
begin;
select * from no_plan();

select tests.fixture();

select is((select count(*) from pg_indexes where schemaname = 'app' and indexname = 'households_singleton'), 1::bigint,
          'indeks households_singleton (satu rumah tangga per instalasi) masih ada');
select ok((select pg_get_indexdef(i.indexrelid) from pg_index i join pg_class c on c.oid = i.indexrelid
            where c.relname = 'households_singleton') ~ 'UNIQUE.*\(\(true\)\)',
          'households_singleton tetap unik atas ((true))');
select ok(tests.owner_val(null, $d$select pg_get_functiondef('private.tg_user_admission()'::regprocedure)$d$) ~ 'user_limit',
          'trigger tg_user_admission masih memeriksa user_limit');
select ok(tests.owner_val(null, $d$select pg_get_functiondef('private.tg_user_admission()'::regprocedure)$d$) ~ 'signup_closed',
          'trigger tg_user_admission masih memeriksa signup_closed');
select ok(tests.owner_val(null, $d$select pg_get_functiondef('private.provision_user(uuid,text,uuid,text)'::regprocedure)$d$) ~ '\(select count\(\*\) from app\.profiles\) >= 2',
          'provision_user masih menolak profil ke-3 (count(app.profiles) >= 2)');
select ok(tests.owner_val(null, $d$select pg_get_functiondef('private.provision_user(uuid,text,uuid,text)'::regprocedure)$d$) ~ 'if exists \(select 1 from app\.households\) then',
          'provision_user masih menolak rumah tangga kedua (if exists households)');

-- Perilaku: dua orang terdaftar (fixture), orang ketiga dan rumah tangga kedua ditolak.
select throws_ok($$select tests.signup(tests.x(), 'orang@example.test', true, true)$$,
  'DK422', 'user_limit', 'user ketiga ditolak saat daftar');
select throws_ok($$select tests.owner_exec(null, $q$insert into app.households (name) values ('Kedua')$q$)$$,
  '23505', null, 'rumah tangga kedua ditolak indeks singleton');
select is(tests.owner_val(null, $$select count(*) from app.profiles$$), '2', 'tetap dua profil');

select * from finish();
rollback;
