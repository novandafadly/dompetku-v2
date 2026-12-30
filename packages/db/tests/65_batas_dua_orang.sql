-- pgTAP: aturan pendaftaran dan batas rumah tangga (0172; pengganti singleton rumah tangga 0004).
--   * database boleh menampung lebih dari satu rumah tangga, tetapi pendaftaran dijaga:
--     mode 'tutup' (bawaan) menolak semua akun baru, mode 'undangan' hanya menerima email yang punya
--     undangan pasangan terbuka atau undangan beta dari pengelola layanan (0173);
--   * batas akun total (max_accounts, bawaan 2) menghitung profil yang belum dianonimkan;
--   * batas dua orang per Bersama dihitung per rumah tangga;
--   * WhatsApp dan harga otomatis mati untuk rumah tangga baru, menyala untuk rumah tangga pertama;
--   * tanggal gajian per ruang: dua rumah tangga boleh berbeda tanggal.
-- 64/66/67 membuka pendaftaran lewat pengaturan yang sama, tanpa mengubah fungsi atau indeks.
-- ID: B1, B2
\set ON_ERROR_STOP 1
begin;
select * from no_plan();

-- ===== Bentuk =====
select is((select count(*) from pg_indexes where schemaname = 'app' and indexname = 'households_singleton'), 0::bigint,
          'indeks households_singleton sudah dibuang (banyak rumah tangga di database)');
select ok(tests.owner_val(null, $d$select pg_get_functiondef('private.tg_user_admission()'::regprocedure)$d$) ~ 'user_limit',
          'trigger tg_user_admission memeriksa user_limit');
select ok(tests.owner_val(null, $d$select pg_get_functiondef('private.tg_user_admission()'::regprocedure)$d$) ~ 'signup_closed',
          'trigger tg_user_admission memeriksa signup_closed');
select ok(tests.owner_val(null, $d$select pg_get_functiondef('private.provision_user(uuid,text,uuid,text,uuid,smallint,smallint)'::regprocedure)$d$) ~ 'private\.live_account_count\(\) >= private\.signup_cap\(\)',
          'provision_user menolak akun di atas batas total (live_account_count >= signup_cap)');
select ok(tests.owner_val(null, $d$select pg_get_functiondef('private.provision_user(uuid,text,uuid,text,uuid,smallint,smallint)'::regprocedure)$d$) ~ 'from app\.space_members m where m\.space_id = v_shared\) >= 2',
          'provision_user menolak anggota ke-3 Bersama (batas dua orang per rumah tangga)');
select ok(tests.owner_val(null, $d$select pg_get_functiondef('api.create_invitation(text,bytea)'::regprocedure)$d$) ~ 's\.household_id = v_hh',
          'create_invitation menghitung batas dua orang per rumah tangga');

-- ===== Default pengaturan =====
select tests.owner_exec(null, $$insert into app.settings (key, value) values ('owner_email', 'novanda@example.test')
  on conflict (key) do update set value = excluded.value$$);
select is(tests.owner_val(null, $$select value from app.settings where key = 'signup_mode'$$), 'tutup', 'signup_mode bawaan = tutup');
select is(tests.owner_val(null, $$select value from app.settings where key = 'max_accounts'$$), '2', 'max_accounts bawaan = 2');

-- Mode tutup tetap menerima owner_email di database kosong (instalasi baru, CI), menolak yang lain.
select throws_ok($$select tests.signup(tests.x(), 'orang@example.test', true, true)$$,
  'DK422', 'signup_closed', 'database kosong, mode tutup: bukan owner_email ditolak');
select lives_ok($$select tests.signup(tests.n(), 'novanda@example.test', true, true)$$,
  'database kosong, mode tutup: owner_email diterima sebagai akun pertama');
select tests.web_exec(tests.n(), $$select api.bootstrap_owner('Novanda')$$);
select is(tests.owner_val(null, $$select wa_enabled::text || price_feed_enabled::text || founding::text from app.households$$), 'truetruetrue',
          'rumah tangga pertama (bootstrap): WhatsApp, harga otomatis, founding menyala');
select is(tests.owner_val(null, $$select count(*) from app.service_admins where email = 'novanda@example.test'$$), '1',
          'pemilik instalasi tercatat sebagai pengelola layanan');

-- ===== Mode tutup menolak semua akun baru =====
select tests.web_exec(tests.n(), $$select api.create_invitation('farida@example.test', pg_catalog.sha256('tok-f'))$$);
select throws_ok($$select tests.signup(tests.f(), 'farida@example.test', true, true)$$,
  'DK422', 'signup_closed', 'mode tutup: email dengan undangan pasangan terbuka tetap ditolak');
-- Undangan beta boleh dikirim saat mode tutup (batas akun dilonggarkan sebentar untuk memesan tempat,
-- lalu dikembalikan ke 2 agar penolakan batas akun total di bawah tetap teruji).
select tests.owner_exec(null, $$update app.settings set value = '10' where key = 'max_accounts'$$);
select tests.web_exec(tests.n(), $$select api.create_beta_invite('putri@example.test', pg_catalog.sha256('beta-p'), 1::smallint)$$);
select tests.owner_exec(null, $$update app.settings set value = '2' where key = 'max_accounts'$$);
select throws_ok($$select tests.signup('44444444-4444-4444-4444-444444444444', 'putri@example.test', true, true)$$,
  'DK422', 'signup_closed', 'mode tutup: email dengan undangan beta terbuka tetap ditolak');

-- ===== Mode undangan =====
select tests.owner_exec(null, $$update app.settings set value = 'undangan' where key = 'signup_mode'$$);
select throws_ok($$select tests.signup(tests.x(), 'orang@example.test', true, true)$$,
  'DK422', 'signup_closed', 'mode undangan: email tanpa undangan atau izin ditolak');
select lives_ok($$select tests.signup(tests.f(), 'farida@example.test', true, true)$$,
  'mode undangan: email dengan undangan pasangan terbuka diterima');
select tests.web_exec(tests.f(), $$select api.accept_invitation(pg_catalog.sha256('tok-f'), 'Farida')$$);
select is(tests.owner_val(null, $$select count(*) from app.profiles$$), '2', 'dua profil (batas akun bawaan = 2)');

-- Batas akun total: izin ada, mode undangan, tetapi akun ke-3 ditolak di pintu masuk dan di provisioning.
select throws_ok($$select tests.signup('44444444-4444-4444-4444-444444444444', 'putri@example.test', true, true)$$,
  'DK422', 'user_limit', 'batas akun total: akun ke-3 ditolak (user_limit) walau punya izin');
select tests.owner_exec(null, $$update app.settings set value = '10' where key = 'max_accounts'$$);
select lives_ok($$select tests.signup('44444444-4444-4444-4444-444444444444', 'putri@example.test', true, true)$$,
  'batas akun dinaikkan: email dengan izin diterima');
select throws_ok($$select tests.signup('55555555-5555-5555-5555-555555555555', 'tanpa@example.test', true, true)$$,
  'DK422', 'signup_closed', 'batas dinaikkan tidak membuka pendaftaran tanpa undangan atau izin');
-- Kode galat sama untuk email terdaftar dan tidak terdaftar: izin untuk email lain bukan alasan penolakan beda.
select throws_ok($$select tests.signup('55555555-5555-5555-5555-555555555555', 'novanda@example.test', true, true)$$,
  'DK422', 'signup_closed', 'email yang sudah terdaftar ditolak dengan kode yang sama seperti email asing (respons seragam)');

-- Rumah tangga kedua lewat undangan beta (redeem_beta_invite), undangan sekali pakai.
select lives_ok($$select tests.web_exec('44444444-4444-4444-4444-444444444444', $q$select api.redeem_beta_invite(pg_catalog.sha256('beta-p'), 'Putri', null, 1::smallint)$q$)$$,
  'rumah tangga kedua dibuat lewat undangan beta pengelola');
select is(tests.owner_val(null, $$select count(*) from app.households$$), '2', 'dua rumah tangga');
select is(tests.owner_val(null, $$select wa_enabled::text || price_feed_enabled::text || founding::text from app.households h
  join app.spaces s on s.household_id = h.id where s.kind = 'personal' and s.owner_user_id = '44444444-4444-4444-4444-444444444444'$$),
  'falsefalsefalse', 'rumah tangga baru: WhatsApp dan harga otomatis mati, bukan founding');
select is(tests.owner_val(null, $$select count(*) from app.signup_grants where used_by = '44444444-4444-4444-4444-444444444444'$$), '1',
          'izin ditandai terpakai oleh akun itu');
select throws_ok($$select tests.web_exec('44444444-4444-4444-4444-444444444444', $q$select api.bootstrap_owner('Putri')$q$)$$,
  'DK422', 'already_provisioned', 'bootstrap kedua oleh akun yang sama ditolak');
select throws_ok($$select tests.web_exec('44444444-4444-4444-4444-444444444444', $q$select api.redeem_beta_invite(pg_catalog.sha256('beta-p'), 'Putri', null, 1::smallint)$q$)$$,
  'DK404', 'invitation_not_found', 'token yang sudah dipakai tidak bisa dipakai lagi');
-- GUC hash token hanya berlaku di transaksi pemakaian; dikosongkan agar kebijakan by_token tidak terbuka di tes ini.
select set_config('app.grant_token_hash', '', true);

-- Bootstrap tanpa izin ditolak sesudah rumah tangga ada (household_exists), email lain tidak jadi pemilik.
select tests.owner_exec(null, $$update app.settings set value = 'tutup' where key = 'signup_mode'$$);
select tests.owner_exec(null, $$update app.settings set value = 'undangan' where key = 'signup_mode'$$);
select tests.web_exec(tests.n(), $$select api.create_beta_invite('ratih@example.test', pg_catalog.sha256('beta-r'), 1::smallint)$$);
select tests.signup('55555555-5555-5555-5555-555555555555', 'ratih@example.test', true, true);
-- Bootstrap tanpa token tidak membuat rumah tangga baru walau undangan beta terbuka (hanya redeem).
select throws_ok($$select tests.web_exec('55555555-5555-5555-5555-555555555555', $q$select api.bootstrap_owner('Ratih')$q$)$$,
  'DK422', 'household_exists', 'bootstrap_owner tanpa token ditolak sesudah rumah tangga ada');
-- Mode berubah ke tutup di antara daftar dan redeem: ditolak, token tidak habis.
select tests.owner_exec(null, $$update app.settings set value = 'tutup' where key = 'signup_mode'$$);
select throws_ok($$select tests.web_exec('55555555-5555-5555-5555-555555555555', $q$select api.redeem_beta_invite(pg_catalog.sha256('beta-r'), 'Ratih', null, 1::smallint)$q$)$$,
  'DK422', 'signup_closed', 'mode tutup: pemakaian undangan beta ditolak');
select is(tests.owner_val(null, $$select count(*) from app.signup_grants where token_hash = pg_catalog.sha256('beta-r') and used_at is null and revoked_at is null$$),
  '1', 'mode tutup tidak menghabiskan token (undangan tetap terbuka)');
select tests.owner_exec(null, $$update app.settings set value = 'undangan' where key = 'signup_mode'$$);

-- ===== Undangan beta hanya dari pengelola layanan =====
select throws_ok($$select tests.web_exec(tests.f(), $q$select api.create_beta_invite('lain@example.test', pg_catalog.sha256('x'), 1::smallint)$q$)$$,
  'DK404', 'not_found', 'bukan pengelola layanan: create_beta_invite ditolak');
select throws_ok($$select tests.web_exec('44444444-4444-4444-4444-444444444444', $q$select api.create_beta_invite('lain@example.test', pg_catalog.sha256('x'), 1::smallint)$q$)$$,
  'DK404', 'not_found', 'pemilik rumah tangga lain bukan pengelola: create_beta_invite ditolak');
select throws_ok($$select tests.web_exec(tests.n(), $q$select api.create_beta_invite('bukan-email', pg_catalog.sha256('x'), 1::smallint)$q$)$$,
  'DK400', 'invalid_argument', 'email undangan tidak valid ditolak');
select is(tests.api_val(tests.f(), $$select count(*) from app.signup_grants$$), '0', 'bukan pengelola: tidak melihat satu baris izin');
select is(tests.api_val(tests.n(), $$select count(*) from app.signup_grants$$)::int > 0, true, 'pengelola melihat izin');

-- ===== Batas dua orang per Bersama (rumah tangga) =====
-- Rumah tangga 1 (N + F) penuh walau batas akun total longgar: undangan ketiga ditolak.
select throws_ok($$select tests.web_exec(tests.n(), $q$select api.create_invitation('ketiga@example.test', pg_catalog.sha256('tok-3'))$q$)$$,
  'DK422', 'user_limit', 'Bersama penuh (dua orang): undangan ketiga ditolak');
-- Rumah tangga 2 (Putri) masih punya satu tempat walau instalasi punya tiga akun: undangan dibuat dan diterima.
select lives_ok($$select tests.web_exec('44444444-4444-4444-4444-444444444444', $q$select api.create_invitation('qori@example.test', pg_catalog.sha256('tok-q'))$q$)$$,
  'rumah tangga lain punya tempat: undangan pasangan dibuat (batas dua orang dihitung per rumah tangga)');
select tests.signup('66666666-6666-6666-6666-666666666666', 'qori@example.test', true, true);
select lives_ok($$select tests.web_exec('66666666-6666-6666-6666-666666666666', $q$select api.accept_invitation(pg_catalog.sha256('tok-q'), 'Qori')$q$)$$,
  'pasangan rumah tangga kedua diterima');
select is(tests.owner_val(null, $$select count(*) from app.profiles$$), '4', 'empat profil di dua rumah tangga');
-- Lapis kedua: undangan terbuka yang lolos (dibuat manual) ke rumah tangga penuh tetap ditolak saat provisioning.
select tests.owner_exec(null, format($$insert into app.invitations (household_id, email, token_hash, created_by, created_at, expires_at)
  select household_id, 'ketiga@example.test', pg_catalog.sha256('tok-3b'), %L, now(), now() + interval '72 hours'
  from app.spaces where id = %L$$, tests.n(), tests.space_id(tests.n(), 'shared')));
select tests.signup('77777777-7777-7777-7777-777777777777', 'ketiga@example.test', true, true);
select throws_ok($$select tests.web_exec('77777777-7777-7777-7777-777777777777', $q$select api.accept_invitation(pg_catalog.sha256('tok-3b'), 'Ketiga')$q$)$$,
  'DK422', 'user_limit', 'provisioning anggota ke-3 Bersama ditolak (user_limit)');
select is(tests.owner_val(null, $$select count(*) from app.profiles$$), '4', 'tetap empat profil');

-- ===== Akun yang sudah dianonimkan membebaskan slot =====
select tests.owner_exec(null, $$update app.settings set value = '4' where key = 'max_accounts'$$);
select throws_ok($$select tests.signup('88888888-8888-8888-8888-888888888888', 'baru@example.test', true, true)$$,
  'DK422', 'user_limit', 'batas 4 penuh: akun ke-5 ditolak');
select tests.owner_exec(null, $$insert into app.account_closures (user_id, requested_at, purge_after, anonymized_at)
  values ('66666666-6666-6666-6666-666666666666', now() - interval '31 days', now() - interval '1 day', now())$$);
select is(tests.owner_val(null, $$select private.live_account_count()$$), '3', 'akun teranonimkan tidak dihitung');
-- Pesanan yang masih terbuka (undangan Ratih dan undangan manual 'ketiga') dilepas dulu agar tempat terhitung.
select tests.web_exec(tests.n(), format($q$select api.revoke_beta_invite(%L)$q$,
  tests.owner_val(null, $$select id from app.signup_grants where token_hash = pg_catalog.sha256('beta-r')$$)));
select tests.owner_exec(null, $$delete from app.invitations where email = 'ketiga@example.test'$$);
select tests.web_exec(tests.n(), $$select api.create_beta_invite('baru@example.test', pg_catalog.sha256('beta-b'), 1::smallint)$$);
select lives_ok($$select tests.signup('88888888-8888-8888-8888-888888888888', 'baru@example.test', true, true)$$,
  'slot yang dibebaskan akun teranonimkan bisa dipakai');

-- ===== WhatsApp dan harga otomatis menurut rumah tangga =====
select throws_ok($$select tests.web_exec('44444444-4444-4444-4444-444444444444', $q$select api.wa_create_link_code()$q$)$$,
  'DK422', 'wa_disabled', 'rumah tangga baru: kode tautan WhatsApp ditolak (wa_disabled)');
select lives_ok($$select tests.web_exec(tests.n(), $q$select api.wa_create_link_code()$q$)$$,
  'rumah tangga pertama: kode tautan WhatsApp tetap jalan');
select tests.owner_exec(null, format($$insert into app.wa_links (user_id, phone_e164, verified_at)
  values (%L, '+6281200000001', now()), (%L, '+6281200000002', now())$$, tests.n(), '44444444-4444-4444-4444-444444444444'));
select is(tests.web_val(null, $$select api.wa_resolve_sender('+6281200000001')$$), tests.n()::text,
          'nomor rumah tangga pertama dikenali bot');
select is(tests.web_val(null, $$select api.wa_resolve_sender('+6281200000002')$$), null,
          'nomor rumah tangga baru diperlakukan seperti nomor asing (WhatsApp mati)');
select tests.owner_exec(null, format($$insert into app.wa_outbox (user_id, kind, for_date, send_after, expires_at)
  values (%L, 'bills', current_date, now(), now() + interval '1 day'), (%L, 'bills', current_date, now(), now() + interval '1 day')$$,
  tests.n(), '44444444-4444-4444-4444-444444444444'));
select is(tests.owner_val(null, $$select string_agg(user_id::text, ',' order by user_id) from app.wa_outbox$$), tests.n()::text,
          'antrean pengingat hanya untuk rumah tangga dengan WhatsApp menyala');

select tests.clock_at('2026-04-08 10:00+07');
select is(tests.web_val('44444444-4444-4444-4444-444444444444',
  format($q$select api.request_price_refresh(%L)$q$, tests.space_id('44444444-4444-4444-4444-444444444444', 'personal'))::text)::jsonb ->> 'status', 'disabled',
  'rumah tangga baru: Perbarui harga = disabled');
-- Harga penyedia diabaikan untuk rumah tangga baru, harga manual tetap tercatat.
select tests.owner_exec(null, format($$insert into app.stock_prices (space_id, ticker, on_date, close, source, status, created_by)
  values (%L, 'BBCA', '2026-04-07', 9000, 'provider', 'ok', null), (%L, 'BBCA', '2026-04-06', 9100, 'manual', 'ok', '44444444-4444-4444-4444-444444444444')$$,
  tests.space_id('44444444-4444-4444-4444-444444444444', 'personal'), tests.space_id('44444444-4444-4444-4444-444444444444', 'personal')));
select is(tests.owner_val(null, format($$select string_agg(source, ',') from app.stock_prices where space_id = %L$$,
  tests.space_id('44444444-4444-4444-4444-444444444444', 'personal'))), 'manual', 'harga penyedia ditolak untuk rumah tangga baru, harga manual tetap');
select tests.owner_exec(null, format($$insert into app.stock_prices (space_id, ticker, on_date, close, source, status, created_by)
  values (%L, 'BBCA', '2026-04-07', 9000, 'provider', 'ok', null)$$, tests.space_id(tests.n(), 'personal')));
select is(tests.owner_val(null, format($$select count(*) from app.stock_prices where space_id = %L and source = 'provider'$$,
  tests.space_id(tests.n(), 'personal'))), '1', 'rumah tangga pertama: harga penyedia tetap masuk');

-- ===== Tanggal gajian per ruang =====
select tests.clock_at('2026-11-10 10:00+07');
select is(tests.web_val(tests.n(), format($q$select api.set_payday_rule(%L, 25::smallint)$q$, tests.space_id(tests.n(), 'personal'))::text)::jsonb ->> 'effective', 'now',
          'ruang tanpa anggaran/tagihan: tanggal gajian berlaku langsung');
select is(tests.web_val('44444444-4444-4444-4444-444444444444', format($q$select api.set_payday_rule(%L, 20::smallint)$q$,
  tests.space_id('44444444-4444-4444-4444-444444444444', 'personal'))::text)::jsonb ->> 'effective', 'now', 'rumah tangga kedua: tanggal gajian 20');
select is(tests.owner_val(null, format($q$select starts_on::text || '..' || ends_on::text from app.pay_period(%L, '2026-11-10')$q$,
  tests.space_id(tests.n(), 'personal'))), '2026-10-23..2026-11-24', 'ruang Novanda (gajian 25): periode 23 Okt..24 Nov');
select is(tests.owner_val(null, format($q$select starts_on::text || '..' || ends_on::text from app.pay_period(%L, '2026-11-10')$q$,
  tests.space_id('44444444-4444-4444-4444-444444444444', 'personal'))), '2026-10-20..2026-11-19',
  'ruang Putri (gajian 20): periode 20 Okt..19 Nov, tidak ikut tanggal Novanda');
select is(tests.owner_val(null, format($q$select label_month::text from app.pay_period(%L, '2026-11-10')$q$,
  tests.space_id('44444444-4444-4444-4444-444444444444', 'personal'))), '2026-11-01', 'label periode ruang Putri = November');
-- Pribadi pasangan mewarisi aturan Bersama saat bergabung; aturan baru Pribadi tidak mengubah Bersama.
select is(tests.owner_val(null, format($q$select payday_rule from app.spaces where id = %L$q$, tests.space_id(tests.f(), 'personal'))), null,
          'Pribadi pasangan mengikuti Bersama yang saat itu belum beraturan (kalender)');
select throws_ok($$select tests.web_exec(tests.n(), format($q$select api.set_payday_rule(%L, 32::smallint)$q$, tests.space_id(tests.n(), 'personal')))$$,
  'DK400', 'invalid_argument', 'tanggal gajian 32 ditolak');
select throws_ok(format($$select tests.web_exec(tests.f(), $q$select api.set_payday_rule(%L, 10::smallint)$q$)$$, tests.space_id(tests.n(), 'personal')),
  'DK404', null, 'bukan anggota ruang: set_payday_rule ditolak');

select * from finish();
rollback;
