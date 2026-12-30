-- pgTAP: undangan beta, pemesanan tempat, layar pengelola dan tanggal gajian (0173).
--   * api.create_beta_invite / revoke / resend / beta_invite_peek / redeem_beta_invite;
--   * tempat dipesan: undangan beta (1 atau 2), tempat pasangan rumah tangga "Berdua", undangan pasangan;
--   * layar pengelola: hanya app.service_admins, selain itu DK404 not_found;
--   * periode gajian: tidak ada label kosong/terbalik/bercelah/tumpang tindih untuk semua pasangan aturan,
--     dan aturan yang tidak berubah menghasilkan periode yang sama dengan rumus 0172.
-- ID: B1, B2, Z1
\set ON_ERROR_STOP 1
begin;
select * from no_plan();
select tests.fixture();

-- fixture(): Novanda (pengelola) dan Farida satu rumah tangga; mode undangan dibuka, batas dinaikkan ke 5.
select tests.owner_exec(null, $$update app.settings set value = 'undangan' where key = 'signup_mode'$$);
select tests.owner_exec(null, $$update app.settings set value = '5' where key = 'max_accounts'$$);

-- ===== Layar pengelola: hanya pengelola =====
select is(tests.web_val(tests.n(), $$select api.admin_signup_overview()$$)::jsonb,
  '{"mode":"undangan","max_accounts":5,"used":2,"reserved":0,"available":3}'::jsonb, 'ringkasan: 2 akun, tanpa pesanan, 3 tempat');
select throws_ok($$select tests.web_exec(tests.f(), $q$select api.admin_signup_overview()$q$)$$, 'DK404', 'not_found', 'bukan pengelola: ringkasan = tidak ditemukan');
select throws_ok($$select tests.web_exec(tests.f(), $q$select * from api.admin_list_signup_invites()$q$)$$, 'DK404', 'not_found', 'bukan pengelola: daftar = tidak ditemukan');
select throws_ok($$select tests.web_exec(tests.f(), $q$select api.admin_set_signup_mode('tutup')$q$)$$, 'DK404', 'not_found', 'bukan pengelola: ubah mode ditolak');
select throws_ok($$select tests.web_exec(tests.f(), $q$select api.admin_set_max_accounts(9)$q$)$$, 'DK404', 'not_found', 'bukan pengelola: ubah batas ditolak');
select throws_ok($$select tests.web_exec(tests.f(), $q$select api.revoke_beta_invite(gen_random_uuid())$q$)$$, 'DK404', 'not_found', 'bukan pengelola: cabut ditolak');
select throws_ok($$select tests.web_exec(tests.f(), $q$select api.resend_beta_invite(gen_random_uuid(), pg_catalog.sha256('x'))$q$)$$, 'DK404', 'not_found', 'bukan pengelola: kirim ulang ditolak');
select throws_ok($$select tests.web_exec(null, $q$select api.admin_signup_overview()$q$)$$, 'DK401', 'unauthenticated', 'tanpa sesi: ringkasan ditolak');

-- ===== Pesanan tempat =====
select tests.web_exec(tests.n(), $$select api.create_beta_invite('ani@example.test', pg_catalog.sha256('t-ani'), 2::smallint)$$);
select is(tests.web_val(tests.n(), $$select api.admin_signup_overview()$$)::jsonb ->> 'reserved', '2', 'undangan Berdua memesan 2 tempat');
select throws_ok($$select tests.web_exec(tests.n(), $q$select api.create_beta_invite('budi@example.test', pg_catalog.sha256('t-budi'), 2::smallint)$q$)$$,
  'DK422', 'user_limit', 'tempat tinggal 1: undangan Berdua ditolak');
select lives_ok($$select tests.web_exec(tests.n(), $q$select api.create_beta_invite('budi@example.test', pg_catalog.sha256('t-budi'), 1::smallint)$q$)$$,
  'tempat tinggal 1: undangan Sendiri diterima');
select is(tests.web_val(tests.n(), $$select api.admin_signup_overview()$$)::jsonb ->> 'available', '0', 'semua tempat terpesan');
select throws_ok($$select tests.web_exec(tests.n(), $q$select api.create_beta_invite('cici@example.test', pg_catalog.sha256('t-cici'), 1::smallint)$q$)$$,
  'DK422', 'user_limit', 'penuh: undangan baru ditolak');
select throws_ok($$select tests.web_exec(tests.n(), $q$select api.create_beta_invite('farida@example.test', pg_catalog.sha256('t-far'), 1::smallint)$q$)$$,
  'DK422', 'email_registered', 'email yang sudah terdaftar tidak bisa diundang');
select throws_ok($$select tests.web_exec(tests.n(), $q$select api.create_beta_invite('ani@example.test', pg_catalog.sha256('t-ani'), 3::smallint)$q$)$$,
  'DK400', 'invalid_argument', 'pilihan 3 ditolak');
select throws_ok($$select tests.web_exec(tests.n(), $q$select api.create_beta_invite('ani@example.test', 'abc'::bytea, 1::smallint)$q$)$$,
  'DK400', 'invalid_argument', 'hash token bukan 32 byte ditolak');

-- ===== Peek (pra-login): layar sama untuk semua keadaan buruk =====
select is(tests.web_val(null, $$select api.beta_invite_peek(pg_catalog.sha256('t-ani'))$$)::jsonb - 'expires_at',
  '{"email":"ani@example.test","seats":2,"signup_open":true,"pair_possible":true}'::jsonb, 'peek token sah: email, pilihan, pendaftaran terbuka, Berdua mungkin');
select throws_ok($$select tests.web_exec(null, $q$select api.beta_invite_peek(pg_catalog.sha256('tidak-ada'))$q$)$$, 'DK404', 'invitation_not_found', 'peek token salah');
select tests.owner_exec(null, $$update app.signup_grants set created_at = app.now() - interval '8 days', expires_at = app.now() - interval '1 minute' where email = 'budi@example.test'$$);
select throws_ok($$select tests.web_exec(null, $q$select api.beta_invite_peek(pg_catalog.sha256('t-budi'))$q$)$$, 'DK404', 'invitation_not_found', 'peek token kedaluwarsa = pesan sama');
select is(tests.web_val(tests.n(), $$select api.admin_signup_overview()$$)::jsonb ->> 'reserved', '2', 'undangan kedaluwarsa melepas tempatnya');
select tests.owner_exec(null, $$update app.signup_grants set expires_at = app.now() + interval '7 days' where email = 'budi@example.test'$$);
select is(tests.web_val(tests.n(), $$select (api.create_beta_invite('ani@example.test', pg_catalog.sha256('t-ani2'), 2::smallint) -> 'invite_id') is not null$$), 'true', 'buat ulang untuk email sama menggantikan yang terbuka');
select throws_ok($$select tests.web_exec(null, $q$select api.beta_invite_peek(pg_catalog.sha256('t-ani'))$q$)$$, 'DK404', 'invitation_not_found', 'token lama mati setelah diganti');
select is(tests.web_val(null, $$select api.beta_invite_peek(pg_catalog.sha256('t-ani2'))$$)::jsonb ->> 'seats', '2', 'token baru hidup');
select is(tests.web_val(tests.n(), $$select api.admin_signup_overview()$$)::jsonb ->> 'reserved', '3', 'penggantian tidak menggandakan pesanan (2 + 1)');
-- masa berlaku 7 hari
select is(tests.owner_val(null, $$select (expires_at - created_at)::text from app.signup_grants where token_hash = pg_catalog.sha256('t-ani2')$$), '7 days', 'berlaku 7 hari');
-- hanya hash yang tersimpan
select is(tests.owner_val(null, $$select count(*) from app.signup_grants where token_hash = 't-ani2'::bytea$$), '0', 'token mentah tidak tersimpan');

-- Cabut dan kirim ulang
select tests.web_exec(tests.n(), format($q$select api.revoke_beta_invite(%L)$q$, tests.owner_val(null, $$select id from app.signup_grants where token_hash = pg_catalog.sha256('t-budi')$$)));
select throws_ok($$select tests.web_exec(null, $q$select api.beta_invite_peek(pg_catalog.sha256('t-budi'))$q$)$$, 'DK404', 'invitation_not_found', 'token dicabut = pesan sama');
select is(tests.web_val(tests.n(), $$select api.admin_signup_overview()$$)::jsonb ->> 'reserved', '2', 'pencabutan melepas tempat');
select throws_ok($$select tests.web_exec(tests.n(), format($q$select api.revoke_beta_invite(%L)$q$, tests.owner_val(null, $d$select id from app.signup_grants where token_hash = pg_catalog.sha256('t-budi')$d$)))$$,
  'DK404', 'invitation_not_found', 'mencabut yang sudah dicabut = tidak ditemukan');
select is(tests.web_val(tests.n(), format($q$select api.resend_beta_invite(%L, pg_catalog.sha256('t-ani3')) ->> 'email'$q$,
  tests.owner_val(null, $$select id from app.signup_grants where token_hash = pg_catalog.sha256('t-ani2')$$))), 'ani@example.test', 'kirim ulang: email sama');
select throws_ok($$select tests.web_exec(null, $q$select api.beta_invite_peek(pg_catalog.sha256('t-ani2'))$q$)$$, 'DK404', 'invitation_not_found', 'kirim ulang mematikan tautan lama');
select is(tests.web_val(null, $$select api.beta_invite_peek(pg_catalog.sha256('t-ani3'))$$)::jsonb ->> 'seats', '2', 'tautan baru hidup dengan pilihan sama');
select is(tests.web_val(tests.n(), $$select api.admin_signup_overview()$$)::jsonb ->> 'reserved', '2', 'kirim ulang tidak menggandakan pesanan');
select is(tests.web_val(tests.n(), $$select count(*)::int from api.admin_list_signup_invites() where status = 'open'$$), '1', 'daftar: satu terbuka');
select is(tests.web_val(tests.n(), $$select string_agg(status, ',' order by status) from api.admin_list_signup_invites()$$), 'open,revoked,revoked,revoked', 'daftar: status terbuka/dicabut');

-- ===== Pemakaian =====
select tests.signup('aaaaaaaa-0000-0000-0000-00000000000a', 'ani@example.test', true, true);
select throws_ok($$select tests.web_exec('aaaaaaaa-0000-0000-0000-00000000000a', $q$select api.redeem_beta_invite(pg_catalog.sha256('t-ani3'), 'Ani', 32::smallint, 2::smallint)$q$)$$,
  'DK400', 'invalid_argument', 'gajian 32 ditolak');
select throws_ok($$select tests.web_exec('aaaaaaaa-0000-0000-0000-00000000000a', $q$select api.redeem_beta_invite(pg_catalog.sha256('t-ani3'), 'Ani', null, 5::smallint)$q$)$$,
  'DK400', 'invalid_argument', 'pilihan 5 ditolak');
select throws_ok($$select tests.web_exec('aaaaaaaa-0000-0000-0000-00000000000a', $q$select api.redeem_beta_invite(pg_catalog.sha256('salah'), 'Ani', null, 2::smallint)$q$)$$,
  'DK404', 'invitation_not_found', 'token salah');
-- email akun lain dari email undangan
-- Akun lain (punya undangan sendiri) mencoba memakai token Ani.
select tests.owner_exec(null, $$insert into app.signup_grants (email, created_by, created_at, expires_at, token_hash, seats)
  select 'orang@example.test', created_by, app.now(), app.now() + interval '7 days', pg_catalog.sha256('t-orang'), 1
  from app.signup_grants where token_hash = pg_catalog.sha256('t-ani3')$$);
select tests.signup('bbbbbbbb-0000-0000-0000-00000000000b', 'orang@example.test', true, true);
select throws_ok($$select tests.web_exec('bbbbbbbb-0000-0000-0000-00000000000b', $q$select api.redeem_beta_invite(pg_catalog.sha256('t-ani3'), 'Orang', null, 2::smallint)$q$)$$,
  'DK422', 'invitation_email_mismatch', 'email akun beda dari email undangan ditolak');
select is(tests.owner_val(null, $$select count(*) from app.signup_grants where token_hash = pg_catalog.sha256('t-ani3') and used_at is null and revoked_at is null$$), '1', 'penolakan tidak menghabiskan token');
select tests.owner_exec(null, $$update app.signup_grants set revoked_at = app.now() where token_hash = pg_catalog.sha256('t-orang')$$);
-- mode tutup
select tests.owner_exec(null, $$update app.settings set value = 'tutup' where key = 'signup_mode'$$);
select is(tests.web_val(null, $$select api.beta_invite_peek(pg_catalog.sha256('t-ani3'))$$)::jsonb ->> 'signup_open', 'false', 'peek: mode tutup terbaca');
select throws_ok($$select tests.web_exec('aaaaaaaa-0000-0000-0000-00000000000a', $q$select api.redeem_beta_invite(pg_catalog.sha256('t-ani3'), 'Ani', null, 2::smallint)$q$)$$,
  'DK422', 'signup_closed', 'mode tutup: pemakaian ditolak');
select is(tests.owner_val(null, $$select count(*) from app.signup_grants where token_hash = pg_catalog.sha256('t-ani3') and used_at is null$$), '1', 'mode tutup tidak menghabiskan token');
select tests.owner_exec(null, $$update app.settings set value = 'undangan' where key = 'signup_mode'$$);
-- berhasil: Berdua dengan gajian 25
select is(tests.web_val('aaaaaaaa-0000-0000-0000-00000000000a', $$select api.redeem_beta_invite(pg_catalog.sha256('t-ani3'), 'Ani', 25::smallint, 2::smallint) ? 'household_id'$$), 'true', 'pemakaian berhasil');
select is(tests.owner_val(null, $$select count(*) from app.profiles$$), '3', 'tiga profil');
select is(tests.owner_val(null, $$select h.partner_seat_reserved::text || ':' || (select count(*) from app.space_members m join app.spaces s on s.id = m.space_id where s.household_id = h.id and s.kind = 'shared')
  from app.households h join app.spaces s on s.household_id = h.id where s.owner_user_id = 'aaaaaaaa-0000-0000-0000-00000000000a'$$), 'true:1', 'Berdua: tempat pasangan dipesan, baru satu anggota');
select is(tests.owner_val(null, $$select string_agg(payday_rule::text, ',') from app.spaces s join app.space_members m on m.space_id = s.id where m.user_id = 'aaaaaaaa-0000-0000-0000-00000000000a'$$), '25,25', 'gajian 25 di Pribadi dan Bersama');
select is(tests.web_val(tests.n(), $$select api.admin_signup_overview()$$)::jsonb, '{"mode":"undangan","max_accounts":5,"used":3,"reserved":1,"available":1}'::jsonb, 'ringkasan sesudah pemakaian: 3 akun + 1 tempat pasangan');
select throws_ok($$select tests.web_exec('aaaaaaaa-0000-0000-0000-00000000000a', $q$select api.redeem_beta_invite(pg_catalog.sha256('t-ani3'), 'Ani', null, 2::smallint)$q$)$$,
  'DK404', 'invitation_not_found', 'token terpakai tidak bisa dipakai lagi');
select throws_ok($$select tests.web_exec(null, $q$select api.beta_invite_peek(pg_catalog.sha256('t-ani3'))$q$)$$, 'DK404', 'invitation_not_found', 'peek token terpakai = pesan sama');
-- undangan pasangan memakai tempat yang sudah dipesan, tanpa pemeriksaan kapasitas tambahan
select tests.owner_exec(null, $$update app.settings set value = '4' where key = 'max_accounts'$$);
select is(tests.web_val('aaaaaaaa-0000-0000-0000-00000000000a', $$select (api.create_invitation('pasangan-ani@example.test', pg_catalog.sha256('t-pas')) -> 'invitation_id') is not null$$), 'true', 'undangan pasangan Berdua tidak ditolak walau batas penuh');
select is(tests.web_val(tests.n(), $$select api.admin_signup_overview()$$)::jsonb ->> 'reserved', '1', 'undangan pasangan tidak menghitung tempat dua kali');
select tests.signup('cccccccc-0000-0000-0000-00000000000c', 'pasangan-ani@example.test', true, true);
select lives_ok($$select tests.web_exec('cccccccc-0000-0000-0000-00000000000c', $q$select api.accept_invitation(pg_catalog.sha256('t-pas'), 'Pasangan')$q$)$$, 'pasangan bergabung');
select is(tests.web_val(tests.n(), $$select api.admin_signup_overview()$$)::jsonb, '{"mode":"undangan","max_accounts":4,"used":4,"reserved":0,"available":0}'::jsonb, 'sesudah pasangan bergabung: tempat dipesan = 0');
select is(tests.owner_val(null, $$select count(*) from app.households where partner_seat_reserved$$), '0', 'tanda tempat pasangan dibersihkan');
select throws_ok($$select tests.web_exec(tests.n(), $q$select api.admin_set_max_accounts(3)$q$)$$, 'DK422', 'cap_below_usage', 'batas di bawah pemakaian (4) ditolak');
select lives_ok($$select tests.web_exec(tests.n(), $q$select api.admin_set_max_accounts(8)$q$)$$, 'batas dinaikkan');
select lives_ok($$select tests.web_exec(tests.n(), $q$select api.admin_set_signup_mode('tutup')$q$)$$, 'mode ditutup');
select is(tests.owner_val(null, $$select value from app.settings where key = 'signup_mode'$$), 'tutup', 'mode tersimpan');
select throws_ok($$select tests.web_exec(tests.n(), $q$select api.admin_set_signup_mode('terbuka')$q$)$$, 'DK400', 'invalid_argument', 'mode asing ditolak');
select tests.owner_exec(null, $$update app.settings set value = 'undangan' where key = 'signup_mode'$$);

-- Sendiri tidak memesan tempat pasangan; undangan pasangan nanti memesan 1 dan wajib muat
select tests.web_exec(tests.n(), $$select api.create_beta_invite('dodi@example.test', pg_catalog.sha256('t-dodi'), 1::smallint)$$);
select tests.signup('dddddddd-0000-0000-0000-00000000000d', 'dodi@example.test', true, true);
select is(tests.web_val('dddddddd-0000-0000-0000-00000000000d', $$select api.redeem_beta_invite(pg_catalog.sha256('t-dodi'), 'Dodi', null, 1::smallint) ? 'household_id'$$), 'true', 'Sendiri berhasil');
select is(tests.owner_val(null, $$select partner_seat_reserved::text from app.households h join app.spaces s on s.household_id = h.id where s.owner_user_id = 'dddddddd-0000-0000-0000-00000000000d' limit 1$$), 'false', 'Sendiri: tanpa tempat pasangan');
select is(tests.owner_val(null, $$select payday_rule from app.spaces s where s.owner_user_id = 'dddddddd-0000-0000-0000-00000000000d'$$), null, 'gajian kosong = bulan kalender');
select is(tests.web_val(tests.n(), $$select api.admin_signup_overview()$$)::jsonb ->> 'available', '3', 'tempat tersisa 3 (batas 8, 5 akun)');

-- Berdua diminta sesudah tempat habis: seats_unavailable, tanpa setengah jadi
select tests.owner_exec(null, $$update app.settings set value = '6' where key = 'max_accounts'$$);
select tests.web_exec(tests.n(), $$select api.create_beta_invite('eka@example.test', pg_catalog.sha256('t-eka'), 1::smallint)$$);
select tests.signup('eeeeeeee-0000-0000-0000-00000000000e', 'eka@example.test', true, true);
select throws_ok($$select tests.web_exec('eeeeeeee-0000-0000-0000-00000000000e', $q$select api.redeem_beta_invite(pg_catalog.sha256('t-eka'), 'Eka', null, 2::smallint)$q$)$$,
  'DK422', 'seats_unavailable', 'Berdua tanpa tempat kedua = seats_unavailable');
select is(tests.owner_val(null, $$select count(*) from app.profiles where user_id = 'eeeeeeee-0000-0000-0000-00000000000e'$$), '0', 'tidak ada profil setengah jadi');
select is(tests.owner_val(null, $$select count(*) from app.signup_grants where token_hash = pg_catalog.sha256('t-eka') and used_at is null$$), '1', 'token tetap utuh');
select is(tests.web_val('eeeeeeee-0000-0000-0000-00000000000e', $$select api.redeem_beta_invite(pg_catalog.sha256('t-eka'), 'Eka', null, 1::smallint) ? 'household_id'$$), 'true', 'jatuh ke Sendiri berhasil dengan token yang sama');

-- Audit: meta tanpa email
select is(tests.owner_val(null, $$select count(*) from audit.events where event in ('beta_invite_created', 'beta_invite_revoked', 'signup_mode_changed', 'signup_cap_changed')
  and meta::text ~ '@'$$), '0', 'audit pengelola tanpa email');
select cmp_ok(tests.owner_val(null, $$select count(*) from audit.events where event = 'beta_invite_created'$$)::int, '>=', 4, 'audit mencatat pembuatan undangan');
select throws_ok($$select tests.web_exec(tests.n(), $q$select audit.log('beta_invite_created')$q$)$$, 'DK422', 'audit_event_reserved', 'web tidak bisa memalsukan peristiwa audit pengelola');
select is(tests.owner_val(null, $$select count(*) from pg_proc where proname = 'create_signup_grant'$$), '0', 'create_signup_grant (0172) sudah dibuang');

-- ===== Tanggal gajian: tanpa label kosong, terbalik, bercelah, atau tumpang tindih =====
-- Satu ruang uji; untuk setiap pasangan aturan lama a -> baru b (1..31 dan kosong) dan setiap label
-- perubahan, semua label sekitarnya diperiksa: awal <= akhir, label berikutnya mulai sehari sesudah akhir,
-- dan hari pertama serta terakhir tiap label dipetakan pay_period ke label itu.
select tests.owner_exec(null, $f$
create function pg_temp.scan_periods(p_space uuid, p_user uuid, p_changes date[]) returns table (bad bigint, combos bigint)
language plpgsql as $b$
declare
  v_bad bigint := 0; v_combos bigint := 0;
  a int; b int; v_x date; v_l date; v_prev_end date; v_cur record; v_chk record;
  v_ra smallint; v_rb smallint;
begin
  for a in 0..31 loop
    for b in 0..31 loop
      v_ra := nullif(a, 0); v_rb := nullif(b, 0);
      if v_rb is null then continue; end if; -- perubahan ke kosong tidak didukung set_payday_rule (rule 1..31)
      foreach v_x in array p_changes loop
        v_combos := v_combos + 1;
        update app.spaces set payday_rule = v_ra where id = p_space;
        delete from app.space_payday_changes where space_id = p_space;
        insert into app.space_payday_changes (space_id, effective_label, rule, created_by) values (p_space, v_x, v_rb, p_user);
        v_prev_end := null;
        for v_l in select (v_x + (i || ' month')::interval)::date from generate_series(-2, 3) i loop
          select * into v_cur from app.period_of_label(p_space, v_l);
          if v_cur.starts_on > v_cur.ends_on then v_bad := v_bad + 1; end if;
          if v_prev_end is not null and v_cur.starts_on <> v_prev_end + 1 then v_bad := v_bad + 1; end if;
          select * into v_chk from app.pay_period(p_space, v_cur.starts_on);
          if v_chk.label_month <> v_l then v_bad := v_bad + 1; end if;
          select * into v_chk from app.pay_period(p_space, v_cur.ends_on);
          if v_chk.label_month <> v_l then v_bad := v_bad + 1; end if;
          v_prev_end := v_cur.ends_on;
        end loop;
      end loop;
    end loop;
  end loop;
  return query select v_bad, v_combos;
end $b$$f$);
select tests.owner_exec(null, format($q$create temp table scan_res as select * from pg_temp.scan_periods(%L, %L,
  array['2026-03-01','2026-06-01','2026-08-01','2026-11-01','2027-01-01','2027-05-01']::date[])$q$, tests.space_id(tests.n(), 'personal'), tests.n()));
select is(tests.owner_val(null, 'select bad from scan_res'), '0', 'semua pasangan aturan 1..31 x 1..31, enam label perubahan: tanpa label kosong, terbalik, bercelah, atau tumpang tindih');
select is(tests.owner_val(null, 'select combos from scan_res'), '5952', 'pemindaian mencakup 32 x 31 x 6 kombinasi (kontrol positif: pemindaian benar-benar jalan)');
-- Kasus yang gagal di 0172: 31 -> 1 sejak label 2027-01 (awal 1 Jan 2027 diundur ke 31 Des oleh libur Tahun Baru).
select tests.owner_exec(null, format($q$update app.spaces set payday_rule = 31 where id = %L; delete from app.space_payday_changes where space_id = %L;
  insert into app.space_payday_changes values (%L, '2027-01-01', 1, %L)$q$, tests.space_id(tests.n(), 'personal'), tests.space_id(tests.n(), 'personal'),
  tests.space_id(tests.n(), 'personal'), tests.n()));
select is(tests.owner_val(null, format($q$select starts_on::text || '..' || ends_on::text from app.period_of_label(%L, '2027-01-01')$q$, tests.space_id(tests.n(), 'personal'))),
  '2026-12-31..2026-12-31', 'label 2027-01 sesudah 31 -> 1: satu hari, tidak terbalik');
select is(tests.owner_val(null, format($q$select starts_on::text || '..' || ends_on::text from app.period_of_label(%L, '2027-02-01')$q$, tests.space_id(tests.n(), 'personal'))),
  '2027-01-01..2027-01-31', 'label 2027-02 sesudahnya tersambung tanpa celah');

-- Aturan tetap: hasil sama persis dengan rumus 0172 (awal = gajian efektif bulan sebelumnya, akhir = gajian efektif bulan ini - 1).
select tests.owner_exec(null, format($q$delete from app.space_payday_changes where space_id = %L$q$, tests.space_id(tests.n(), 'personal')));
select tests.owner_exec(null, $f$
create function pg_temp.scan_constant(p_space uuid) returns bigint
language plpgsql as $b$
declare
  v_bad bigint := 0; r int; i int; v_l date; v_cur record; v_s date; v_e date;
begin
  for r in 0..31 loop
    update app.spaces set payday_rule = nullif(r, 0) where id = p_space;
    for i in 0..35 loop
      v_l := (date '2026-01-01' + (i || ' month')::interval)::date;
      select * into v_cur from app.period_of_label(p_space, v_l);
      if r = 0 then
        v_s := v_l; v_e := (v_l + interval '1 month')::date - 1;
      else
        v_s := app.effective_payday(r::smallint, (v_l - interval '1 month')::date);
        v_e := app.effective_payday(r::smallint, v_l) - 1;
      end if;
      if v_cur.starts_on <> v_s or v_cur.ends_on <> v_e then v_bad := v_bad + 1; end if;
    end loop;
  end loop;
  return v_bad;
end $b$$f$);
select is(tests.owner_val(null, format($q$select pg_temp.scan_constant(%L)$q$, tests.space_id(tests.n(), 'personal'))), '0',
  'aturan tidak berubah (kosong dan 1..31, 36 bulan): periode sama persis dengan rumus 0172');

-- Menyalin perilaku set_payday_rule: rule berubah dan efeknya terbaca
select is(tests.web_val(tests.n(), format($q$select api.payday_rule_info(%L) ->> 'can_change'$q$, tests.space_id(tests.n(), 'personal'))), 'true', 'anggota ruang boleh mengubah (aturan satu tempat: may_set_payday)');
select throws_ok(format($$select tests.web_exec(tests.f(), $q$select api.payday_rule_info(%L)$q$)$$, tests.space_id(tests.n(), 'personal')), 'DK404', null, 'bukan anggota: info gajian ditolak');
select is(tests.web_val(tests.n(), format($q$select api.set_payday_rule(%L, 15::smallint) ->> 'effective'$q$, tests.space_id(tests.n(), 'personal'))), 'now', 'tanpa anggaran/tagihan: berlaku langsung');
select is(tests.web_val(tests.n(), format($q$select api.payday_rule_info(%L) ->> 'rule'$q$, tests.space_id(tests.n(), 'personal'))), '15', 'info: aturan 15');

select * from finish();
rollback;
