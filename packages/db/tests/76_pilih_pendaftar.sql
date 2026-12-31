-- pgTAP: layar "Pilih pendaftar" (0176): daftar tunggu beta -> undangan beta source 'waitlist'.
--   * hanya pengelola layanan (halaman = api.admin_waitlist, aksi = api.create_waitlist_invite);
--   * jumlah tempat diambil dari daftar tunggu di server, bukan dari argumen;
--   * status: ready / registered / invited; batas tempat; satu undangan terbuka per alamat;
--   * undangan kedaluwarsa tak menghalangi undangan baru; kirim ulang mempertahankan source;
--   * audit tanpa alamat email; baris daftar tunggu tetap ada sesudah diundang.
-- ID: B1, B2
\set ON_ERROR_STOP 1
begin;
select * from no_plan();
select tests.fixture();

select tests.owner_exec(null, $$update app.settings set value = 'undangan' where key = 'signup_mode'$$);
select tests.owner_exec(null, $$update app.settings set value = '5' where key = 'max_accounts'$$);
select tests.owner_exec(null, $$insert into beta.waitlist(email, source, seats, consented_at, confirmed_at, consent_version) values
  ('a@example.test', 'sakuvo', 2, app.now() - interval '4 days', app.now() - interval '3 days', 'v1'),
  ('b@example.test', 'sakuvo', 1, app.now() - interval '3 days', app.now() - interval '2 days', 'v1'),
  ('c@example.test', 'berdua', 1, app.now() - interval '2 days', app.now() - interval '1 day', 'v1'),
  ('d@example.test', 'berdua', 2, app.now() - interval '2 days', app.now() - interval '12 hours', 'v1'),
  ('farida@example.test', 'langsung', 1, app.now() - interval '5 days', app.now() - interval '4 days', 'v1')$$);

-- ===== Hanya pengelola =====
select throws_ok($$select tests.web_exec(tests.f(), $q$select api.admin_waitlist()$q$)$$, 'DK404', 'not_found', 'bukan pengelola: daftar = tidak ditemukan');
select throws_ok($$select tests.web_exec(null, $q$select api.admin_waitlist()$q$)$$, 'DK401', 'unauthenticated', 'tanpa sesi: daftar ditolak');
select throws_ok($$select tests.web_exec(tests.f(), $q$select api.create_waitlist_invite('a@example.test', pg_catalog.sha256('x'))$q$)$$, 'DK404', 'not_found', 'bukan pengelola: kirim ditolak');
select is(tests.owner_val(null, $$select count(*) from app.signup_grants where email = 'a@example.test'$$), '0', 'penolakan tidak membuat undangan');
select throws_ok($$select tests.web_exec(tests.f(), $q$select * from private.waitlist_for_admin()$q$)$$, '42501', null, 'pembaca daftar tunggu tidak bisa dipanggil langsung oleh web');

-- ===== Daftar =====
select is(tests.web_val(tests.n(), $$select api.admin_waitlist() ->> 'free'$$), '3', 'sisa tempat: batas 5 dikurangi 2 akun');
select is(tests.web_val(tests.n(), $$select string_agg(r ->> 'email' || ':' || (r ->> 'status'), ',' order by ord)
  from jsonb_array_elements(api.admin_waitlist() -> 'rows') with ordinality t(r, ord)$$),
  'farida@example.test:registered,a@example.test:ready,b@example.test:ready,c@example.test:ready,d@example.test:ready',
  'paling lama dikonfirmasi dulu; alamat yang sudah punya akun bertanda registered');
select is(tests.web_val(tests.n(), $$select api.admin_waitlist() -> 'rows' -> 1 ->> 'seats'$$), '2', 'pilihan Berdua tampil dari daftar tunggu');

-- ===== Kirim: tempat dari daftar tunggu =====
select is(tests.web_val(tests.n(), $$select api.create_waitlist_invite('a@example.test', pg_catalog.sha256('w-a')) ->> 'seats'$$), '2', 'tempat = 2 dari daftar tunggu (bukan dari argumen)');
select is(tests.owner_val(null, $$select source || ':' || seats from app.signup_grants where token_hash = pg_catalog.sha256('w-a')$$), 'waitlist:2', 'source waitlist membedakan dari undangan manual');
select is(tests.owner_val(null, $$select (expires_at - created_at)::text from app.signup_grants where token_hash = pg_catalog.sha256('w-a')$$), '7 days', 'berlaku 7 hari');
select is(tests.web_val(tests.n(), $$select api.admin_waitlist() ->> 'free'$$), '1', 'undangan Berdua memesan 2 tempat');
select is(tests.web_val(tests.n(), $$select r ->> 'status' from jsonb_array_elements(api.admin_waitlist() -> 'rows') r where r ->> 'email' = 'a@example.test'$$), 'invited', 'yang sudah diundang tidak bisa dipilih lagi');
select throws_ok($$select tests.web_exec(tests.n(), $q$select api.create_waitlist_invite('a@example.test', pg_catalog.sha256('w-a2'))$q$)$$, 'DK422', 'invite_open', 'dua undangan terbuka untuk satu alamat ditolak');
select is(tests.owner_val(null, $$select count(*) from app.signup_grants where email = 'a@example.test' and used_at is null and revoked_at is null$$), '1', 'tetap satu undangan terbuka');
select throws_ok($$select tests.web_exec(tests.n(), $q$select api.create_waitlist_invite('zzz@example.test', pg_catalog.sha256('w-z'))$q$)$$, 'DK422', 'not_on_waitlist', 'alamat di luar daftar tunggu ditolak');
select throws_ok($$select tests.web_exec(tests.n(), $q$select api.create_waitlist_invite('farida@example.test', pg_catalog.sha256('w-f'))$q$)$$, 'DK422', 'email_registered', 'alamat yang sudah punya akun ditolak');
select throws_ok($$select tests.web_exec(tests.n(), $q$select api.create_waitlist_invite('b@example.test', 'abc'::bytea)$q$)$$, 'DK400', 'invalid_argument', 'hash token bukan 32 byte ditolak');
select throws_ok($$select tests.web_exec(tests.n(), $q$select api.create_waitlist_invite('d@example.test', pg_catalog.sha256('w-d'))$q$)$$, 'DK422', 'user_limit', 'Berdua tidak muat di 1 tempat tersisa');
select lives_ok($$select tests.web_exec(tests.n(), $q$select api.create_waitlist_invite('B@Example.Test ', pg_catalog.sha256('w-b'))$q$)$$, 'Sendiri muat; huruf besar dan spasi dinormalkan');
select throws_ok($$select tests.web_exec(tests.n(), $q$select api.create_waitlist_invite('c@example.test', pg_catalog.sha256('w-c'))$q$)$$, 'DK422', 'user_limit', 'penuh: tempat berikutnya ditolak');
select is(tests.web_val(tests.n(), $$select api.admin_waitlist() ->> 'free'$$), '0', 'semua tempat terpesan');
select is(tests.owner_val(null, $$select count(*) from beta.waitlist$$), '5', 'baris daftar tunggu tetap ada sesudah diundang');

-- ===== Kedaluwarsa, kirim ulang =====
select tests.owner_exec(null, $$update app.signup_grants set created_at = app.now() - interval '8 days', expires_at = app.now() - interval '1 minute' where email = 'a@example.test'$$);
select is(tests.web_val(tests.n(), $$select r ->> 'status' from jsonb_array_elements(api.admin_waitlist() -> 'rows') r where r ->> 'email' = 'a@example.test'$$), 'ready', 'undangan kedaluwarsa: bisa dipilih lagi');
select is(tests.web_val(tests.n(), $$select api.admin_waitlist() ->> 'free'$$), '2', 'kedaluwarsa melepas tempatnya');
select lives_ok($$select tests.web_exec(tests.n(), $q$select api.create_waitlist_invite('a@example.test', pg_catalog.sha256('w-a3'))$q$)$$, 'undangan baru untuk alamat dengan undangan kedaluwarsa tak terbentur indeks unik');
select is(tests.owner_val(null, $$select count(*) from app.signup_grants where email = 'a@example.test' and used_at is null and revoked_at is null$$), '1', 'hanya yang baru terbuka');
select is(tests.web_val(tests.n(), format($q$select api.resend_beta_invite(%L, pg_catalog.sha256('w-a4')) ->> 'email'$q$,
  tests.owner_val(null, $$select id from app.signup_grants where token_hash = pg_catalog.sha256('w-a3')$$))), 'a@example.test', 'kirim ulang jalan');
select is(tests.owner_val(null, $$select source from app.signup_grants where token_hash = pg_catalog.sha256('w-a4')$$), 'waitlist', 'kirim ulang mempertahankan source waitlist');

-- ===== Audit tanpa email =====
select cmp_ok(tests.owner_val(null, $$select count(*) from audit.events where event = 'beta_invite_created' and meta ->> 'via' = 'waitlist'$$)::int, '>=', 3, 'audit mencatat undangan dari daftar tunggu');
select is(tests.owner_val(null, $$select count(*) from audit.events where meta::text like '%example.test%'$$), '0', 'audit tidak pernah memuat alamat email');

-- ===== Tamu tidak bisa menebus tanpa hash yang sah =====
select throws_ok($$select tests.web_exec(null, $q$select api.beta_invite_peek(pg_catalog.sha256('w-a'))$q$)$$, 'DK404', 'invitation_not_found', 'token yang sudah diganti tidak berlaku');
select is(tests.web_val(null, $$select api.beta_invite_peek(pg_catalog.sha256('w-a4')) ->> 'seats'$$), '2', 'token kirim ulang hidup, tempat 2');

select * from finish();
rollback;
