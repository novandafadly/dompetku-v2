-- Fixture banyak rumah tangga untuk uji isolasi (PR 1 rancangan #131). BUKAN tes sendiri: CI dan
-- pg_prove hanya menjalankan tests/*.sql. Dimuat dengan `\ir support/rumah-tangga.sql` di dalam
-- transaksi tes (semua rollback), sesudah `begin; select plan(...)`.
--
-- Batas dua orang per Bersama dan batas akun tetap berlaku di kode produksi. Fixture ini hanya memakai
-- mekanisme resmi 0172, tanpa melonggarkan fungsi atau indeks:
--   1. app.settings signup_mode = 'undangan' dan max_accounts dinaikkan (pengaturan, bukan perubahan kode),
--   2. rumah tangga baru dibuat lewat undangan beta (api.create_beta_invite oleh pengelola = N) lalu
--      api.redeem_beta_invite (Berdua),
--   3. pasangan lewat api.create_invitation / accept_invitation seperti biasa,
--   4. WhatsApp dan harga otomatis rumah tangga uji dinyalakan (bawaan rumah tangga baru mati) karena
--      tes isolasi memerlukan fitur itu berisi data; perilaku matinya diuji di 65_batas_dua_orang.sql.
-- Semuanya baris data dalam transaksi tes, jadi rollback membersihkan.
--
-- Pemeran (id tetap, supaya hasil bisa direproduksi):
--   rumah tangga 1: N (pemilik) + F (pasangan)   : tests.n(), tests.f()
--   rumah tangga 2: P (pemilik) + Q (pasangan)   : pg_temp.p(), pg_temp.q()
--   rumah tangga 3: S (solo, tanpa pasangan)     : pg_temp.s()
--   tanpa sesi                                   : NULL
\set ON_ERROR_STOP 1

create function pg_temp.p() returns uuid language sql immutable as
  $$ select '44444444-4444-4444-4444-444444444444'::uuid $$;
create function pg_temp.q() returns uuid language sql immutable as
  $$ select '55555555-5555-5555-5555-555555555555'::uuid $$;
create function pg_temp.s() returns uuid language sql immutable as
  $$ select '66666666-6666-6666-6666-666666666666'::uuid $$;

-- Buka pendaftaran untuk fixture: mode undangan dan batas akun cukup besar (pengaturan resmi).
create function pg_temp.buka_pendaftaran() returns void language plpgsql as $$
begin
  perform tests.owner_exec(null, $q$update app.settings set value = 'undangan' where key = 'signup_mode'$q$);
  perform tests.owner_exec(null, $q$update app.settings set value = '20' where key = 'max_accounts'$q$);
end $$;

-- Daftarkan pemilik rumah tangga baru lewat izin pengelola dan, bila diminta, pasangannya.
create function pg_temp.rumah_tangga(p_owner uuid, p_owner_name text, p_partner uuid, p_partner_name text)
returns void language plpgsql as $$
declare
  v_email text := lower(p_owner_name) || '@example.test';
  v_pemail text := lower(p_partner_name) || '@example.test';
  v_tok bytea := pg_catalog.sha256(convert_to('tok-' || p_partner_name, 'UTF8'));
  v_btok bytea := pg_catalog.sha256(convert_to('beta-' || p_owner_name, 'UTF8'));
begin
  -- Undangan beta dari pengelola layanan (Novanda, owner_email instalasi), lalu pemilik mendaftar dan
  -- membuat rumah tangganya (Berdua).
  perform tests.web_exec(tests.n(), format($q$select api.create_beta_invite(%L, %L::bytea, 2::smallint)$q$, v_email, v_btok));
  perform tests.signup(p_owner, v_email, true, true);
  perform tests.web_exec(p_owner, format($q$select api.redeem_beta_invite(%L::bytea, %L, null, 2::smallint)$q$, v_btok, p_owner_name));
  perform set_config('app.grant_token_hash', '', true);
  perform tests.owner_exec(null, format($q$update app.households set wa_enabled = true, price_feed_enabled = true
    where id = (select household_id from app.spaces where kind = 'personal' and owner_user_id = %L)$q$, p_owner));
  if p_partner is not null then
    perform tests.web_exec(p_owner, format($q$select api.create_invitation(%L, %L::bytea)$q$, v_pemail, v_tok));
    perform tests.signup(p_partner, v_pemail, true, true);
    perform tests.web_exec(p_partner, format($q$select api.accept_invitation(%L::bytea, %L)$q$, v_tok, p_partner_name));
    perform set_config('app.invite_token_hash', '', true);
  end if;
end $$;

-- ===== Isi data uji per rumah tangga =====
-- Ruang bersama milik rumah tangga seorang user (tests.space_id memilih ruang Bersama pertama saja).
create function pg_temp.shared(p_uid uuid) returns uuid language sql as $$
  select tests.owner_val(null, format($q$select s.id from app.spaces s
    join app.space_members m on m.space_id = s.id and m.user_id = %L where s.kind = 'shared'$q$, p_uid))::uuid
$$;
create function pg_temp.personal(p_uid uuid) returns uuid language sql as $$
  select tests.owner_val(null, format($q$select id from app.spaces where kind = 'personal' and owner_user_id = %L$q$, p_uid))::uuid
$$;
create function pg_temp.j(p_uid uuid, p_sql text) returns jsonb language sql as $$
  select tests.web_val(p_uid, p_sql)::jsonb
$$;
create function pg_temp.acc(p_uid uuid, p_space uuid, p_name text, p_pocket text, p_asset text default null,
  p_opening bigint default 0, p_type text default 'bank') returns uuid language sql as $$
  select (pg_temp.j(p_uid, format($q$select api.create_account(gen_random_uuid(), %L, %L, %L::app.pocket,
    %L::app.wallet_type, '2026-01-01', %s::bigint, %L)$q$, p_space, p_name, p_pocket,
    case when p_pocket = 'aset' then null else p_type end, p_opening, p_asset)) ->> 'account_id')::uuid
$$;
create function pg_temp.cat(p_uid uuid, p_space uuid, p_name text) returns uuid language sql as $$
  select (pg_temp.j(p_uid, format($q$select api.create_category(gen_random_uuid(), %L, 'expense', %L, 'ForkKnife', null)$q$,
    p_space, p_name)) ->> 'category_id')::uuid
$$;
create function pg_temp.ent(p_uid uuid, p_space uuid, p_acc uuid, p_amount bigint, p_cat uuid, p_desc text,
  p_on date default '2026-03-10', p_kind text default 'expense') returns uuid language sql as $$
  select (pg_temp.j(p_uid, format($q$select api.create_entry(gen_random_uuid(), %L, %L, %L::app.entry_kind, %s::bigint,
    %L, %L::date, %L)$q$, p_space, p_acc, p_kind, p_amount, p_cat, p_on, p_desc)) ->> 'entry_id')::uuid
$$;

create function pg_temp.porsi(a uuid, b uuid) returns text language sql immutable as $$
  select format('[{"user_id": "%s", "amount": 300000}, {"user_id": "%s", "amount": 200000}]', a, b)
$$;

-- Isi satu rumah tangga. Setiap teks yang bisa bocor memuat penanda RAHASIA-<tag>, supaya tes
-- bisa mencarinya di hasil panggilan. Pasangan boleh NULL (rumah tangga solo).
create function pg_temp.seed(p_o uuid, p_r uuid, p_tag text, p_shared boolean default true) returns void language plpgsql as $$
declare
  sp uuid := pg_temp.personal(p_o);
  sh uuid := pg_temp.shared(p_o);
  m  text := 'RAHASIA-' || p_tag;
  mb text := 'BERSAMA-' || p_tag;
  b1 uuid; b2 uuid; tab uuid; kas uuid; emas uuid; sek uuid; tr uuid; sacc uuid;
  c_makan uuid; c_listrik uuid; e1 uuid; e2 uuid; e3 uuid; ct uuid; g uuid; gs uuid; sp_id uuid;
  e4 uuid; pa uuid; ag uuid;
begin
  c_makan := tests.owner_val(null, format($q$select id from app.categories where space_id = %L and name = 'Belanja'$q$, sp))::uuid;
  c_listrik := tests.owner_val(null, format($q$select id from app.categories where space_id = %L and name = 'Listrik & Air'$q$, sh))::uuid;

  -- Dompet: operasional, tabungan, Kas Terpisah, aset (emas, saham), trading; Bersama: Kas Bersama.
  b1 := pg_temp.acc(p_o, sp, 'BCA ' || m, 'operasional', null, 5000000);
  b2 := pg_temp.acc(p_o, sp, 'Dompet ' || m, 'operasional', null, 1000000, 'ewallet');
  tab := pg_temp.acc(p_o, sp, 'Tabungan ' || m, 'tabungan', null, 0);
  kas := pg_temp.acc(p_o, sp, 'Kas ' || m, 'kantor', null, 500000);
  emas := pg_temp.acc(p_o, sp, 'Emas ' || m, 'aset', 'emas', 1000000);
  sek := pg_temp.acc(p_o, sp, 'Sekuritas ' || m, 'aset', 'saham', 0);
  tr := pg_temp.acc(p_o, sp, 'Trading ' || m, 'trading', null, 0);
  if p_shared then sacc := pg_temp.acc(p_o, sh, 'Kas Bersama ' || mb, 'operasional', null, 2000000); end if;

  -- Entri: pengeluaran (dengan lampiran), pemasukan, talangan, transfer, satu yang dibatalkan.
  e1 := pg_temp.ent(p_o, sp, b1, 10000, c_makan, m || ' makan');
  e2 := pg_temp.ent(p_o, sp, b1, 3000000, null, m || ' gaji', '2026-03-05', 'income');
  e3 := pg_temp.ent(p_o, sp, b1, 7000, c_makan, m || ' batal');
  perform tests.web_val(p_o, format($q$select api.void_entry(gen_random_uuid(), %L, 1)$q$, e3));
  perform tests.web_val(p_o, format($q$select api.create_transfer(gen_random_uuid(), %L, %L, %L, 100000, 0, '2026-03-10')$q$, sp, b1, b2));
  perform tests.web_val(p_o, format($q$select api.add_entry_attachment(%L, %L, gen_random_uuid(), 'image/jpeg', 10,
    '\x0102'::bytea, decode('000102030405060708090a0b', 'hex'), decode('000102030405060708090a0b0c0d0e0f', 'hex'), 1::smallint)$q$, sp, e1));

  -- Anggaran, tagihan, kontak + utang, tujuan, trip, hari tanpa jajan, langganan diabaikan.
  perform tests.web_val(p_o, format($q$select api.set_budget(%L, %L, '2026-03-01', 300000, false)$q$, sp, c_makan));
  perform tests.web_val(p_o, format($q$select api.create_bill(gen_random_uuid(), %L, %L, 150000, %L, 20::smallint,
    '2026-03-01', null, %L, 'month', 1::smallint)$q$, sp, 'Internet ' || m, c_makan, b1));
  ct := (pg_temp.j(p_o, format($q$select api.create_contact(gen_random_uuid(), %L, %L)$q$, sp, 'Budi ' || m)) ->> 'contact_id')::uuid;
  perform tests.web_val(p_o, format($q$select api.create_debt(gen_random_uuid(), %L, 'borrowed', 100000, 'baru', %L, null, %L,
    '2026-03-01', %L, %L, false)$q$, sp, ct, b1, 'Utang ' || m, 'catatan ' || m));
  g := (pg_temp.j(p_o, format($q$select api.create_goal(gen_random_uuid(), %L, %L, %L, 1000000, '2027-01-01')$q$,
    sp, tab, 'Dana ' || m)) ->> 'goal_id')::uuid;
  perform tests.web_val(p_o, format($q$select api.create_trip(gen_random_uuid(), %L, %L, '2026-03-05', '2026-03-12', 1000000)$q$,
    sp, 'Trip ' || m));
  perform tests.web_val(p_o, format($q$select api.mark_no_spend_day(%L, '2026-03-09')$q$, sp));
  perform tests.web_val(p_o, format($q$select api.dismiss_subscription(%L, %L, 54000)$q$, sp, 'Netflix ' || m));

  -- Objek pelengkap untuk panggilan "pulihkan/batalkan": entri, utang, tujuan, trip, tagihan yang sudah
  -- dibatalkan atau diarsipkan, dan satu kemunculan tagihan yang dilewati.
  e4 := pg_temp.ent(p_o, sp, b1, 5000, c_makan, m || ' batal-simpan');
  perform tests.web_val(p_o, format($q$select api.void_entry(gen_random_uuid(), %L, 1)$q$, e4));
  perform tests.web_val(p_o, format($q$select api.void_debt(gen_random_uuid(), (api.create_debt(gen_random_uuid(), %L, 'borrowed',
    50000, 'baru', null, %L, %L, '2026-03-01', %L, null, false) ->> 'debt_id')::uuid, false)$q$, sp, 'Wati ' || m, b1, 'Utang batal ' || m));
  perform tests.web_val(p_o, format($q$select api.archive_goal((api.create_goal(gen_random_uuid(), %L, %L, %L, 500000, null) ->> 'goal_id')::uuid)$q$,
    sp, pg_temp.acc(p_o, sp, 'Tabungan2 ' || m, 'tabungan', null, 0), 'Dana arsip ' || m));
  perform tests.web_val(p_o, format($q$select api.archive_trip((api.create_trip(gen_random_uuid(), %L, %L, '2026-02-01', '2026-02-05', null) ->> 'trip_id')::uuid)$q$,
    sp, 'Trip arsip ' || m));
  perform tests.web_val(p_o, format($q$select api.skip_bill_occurrence((select o.id from app.bill_occurrences o
    where o.space_id = %L and o.skipped_at is null order by o.due_on desc limit 1))$q$, sp));
  -- Undangan tertunda hanya mungkin di rumah tangga yang belum penuh (solo).
  if p_shared and p_r is null then
    perform tests.web_val(p_o, format($q$select api.create_invitation(%L, pg_catalog.sha256(convert_to(%L, 'UTF8')))$q$,
      'undang-' || lower(p_tag) || '@example.test', 'undang-' || p_tag));
  end if;

  perform pg_temp.acc(p_o, sp, 'Kosong ' || m, 'operasional', null, 0);
  perform pg_temp.acc(p_o, sp, 'Tabungan4 ' || m, 'tabungan', null, 0);
  perform tests.web_val(p_o, format($q$select api.create_goal(gen_random_uuid(), %L, %L, %L, 50000, null)$q$,
    sp, pg_temp.acc(p_o, sp, 'Tabungan3 ' || m, 'tabungan', null, 100000), 'Dana capai ' || m));
  perform tests.web_val(p_o, format($q$select api.create_entry(gen_random_uuid(), %L, %L, 'expense', 20000, %L, '2026-03-10', %L,
    p_reimbursable => true)$q$, sp, b1, c_makan, m || ' talangan'));

  -- Aset dan saham: nilai ulang, saham berjalan, beli, harga manual.
  perform tests.web_val(p_o, format($q$select api.revalue_asset(gen_random_uuid(), %L, 1200000, '2026-03-12')$q$, emas));
  perform tests.web_val(p_o, format($q$select api.open_stock_holding(p_client_id => gen_random_uuid(), p_account_id => %L,
    p_ticker => 'BBCA', p_shares => 100, p_price => 9000, p_on => '2026-03-01')$q$, sek));
  perform tests.web_val(p_o, format($q$select api.buy_stock(p_client_id => gen_random_uuid(), p_account_id => %L, p_ticker => 'TLKM',
    p_shares => 100, p_price => 3000, p_fee => 0, p_from_account_id => %L, p_on => '2026-03-11', p_allow_negative => false)$q$, sek, b1));
  perform tests.web_val(p_o, format($q$select api.set_stock_price(gen_random_uuid(), %L, 'BBCA', '2026-03-12', 9500)$q$, sp));
  perform tests.web_val(p_o, format($q$select api.void_stock_trade(gen_random_uuid(), (api.buy_stock(p_client_id => gen_random_uuid(),
    p_account_id => %L, p_ticker => 'BMRI', p_shares => 10, p_price => 5000, p_fee => 0, p_from_account_id => %L,
    p_on => '2026-03-11', p_allow_negative => false) ->> 'trade_id')::uuid, false)$q$, sek, b1));

  perform tests.web_val(p_o, format($q$select api.purge_entry(%L, 2)$q$, e3));
  -- Permintaan harga hanya jalan di hari bursa: pindah ke Rabu 8 April 2026 sebentar.
  perform tests.clock_at('2026-04-08 10:00+07');
  perform tests.web_val(p_o, format($q$select api.request_price_refresh(%L)$q$, sp));
  perform tests.clock_at('2026-03-20 10:00+07');
  perform tests.web_exec(p_o, format($q$insert into app.product_events (user_id, event) values (%L, 'catat_dibuka')$q$, p_o));

  -- WhatsApp: kode tautan, nomor terhubung, pesan masuk, preferensi pengingat, antrean keluar.
  perform tests.web_val(p_o, $q$select api.wa_create_link_code()$q$);
  perform tests.owner_exec(null, format($q$insert into app.wa_links (user_id, phone_e164, verified_at)
    values (%L, %L, now())$q$, p_o, '+6281' || lpad((abs(hashtext(p_tag)) % 1000000000)::text, 9, '0')));
  perform tests.web_val(p_o, format($q$select api.wa_claim_message(%L)$q$, 'wamid-' || p_tag));
  perform tests.web_val(p_o, $q$select api.update_wa_reminder_prefs(p_bills_enabled => true)$q$);
  perform tests.worker_val(null, $q$select jobs.wa_enqueue_reminders('bills')$q$);
  perform tests.owner_exec(null, format($q$update app.wa_outbox set status = 'sending', attempts = 1, claimed_at = app.now()
    where user_id = %L$q$, p_o));

  -- Pengingat pintar (0168): preferensi, persetujuan kanal, antrean H-1 in_app (delivered) + email (sending).
  perform tests.clock_at('2026-03-19 10:00+07');
  perform tests.web_val(p_o, $q$select api.update_reminder_prefs(p_timezone => 'Asia/Jakarta')$q$);
  perform tests.web_val(p_o, $q$select api.update_reminder_channel_pref('email', true, false, true)$q$);
  perform tests.worker_val(null, $q$select jobs.enqueue_bill_h1_reminders()$q$);
  perform tests.worker_val(null, $q$select jobs.dispatch_in_app_reminders()$q$);
  perform tests.owner_exec(null, format($q$update app.reminder_deliveries set status = 'sending', attempts = 1, claimed_at = app.now()
    where user_id = %L and channel = 'email'$q$, p_o));
  perform tests.clock_at('2026-03-20 10:00+07');

  -- Pengaturan, kuota AI, batas laju, dan contoh impor CSV (0169).
  perform tests.web_val(p_o, $q$select api.update_user_settings('berdua', true)$q$);
  perform tests.web_val(p_o, $q$select api.consume_ai_quota('parse')$q$);
  perform tests.web_val(p_o, $q$select api.rate_limit_consume('wa_link_code')$q$);
  perform tests.web_val(p_o, format(
    $q$select api.commit_csv_import(gen_random_uuid(), %L::uuid, %L::uuid, encode(pg_catalog.sha256(convert_to(%L, 'UTF8')), 'hex'), 'synthetic',
       jsonb_build_array(jsonb_build_object('row_number', 2, 'kind', 'income', 'amount', 5000, 'occurred_on', '2026-03-15', 'category_id', null, 'description', %L)), false)$q$,
    sp, b1, 'csv-' || p_tag, 'CSV ' || m));

  -- Tanggal gajian: ruang sudah punya anggaran, jadi perubahan berlaku mulai label periode berikutnya.
  perform tests.web_val(p_o, format($q$select api.set_payday_rule(%L, 20::smallint)$q$, sp));

  -- Bersama: pemasukan, patungan + pelunasan, tujuan Bersama berbagi.
  if p_shared then perform pg_temp.ent(p_o, sh, sacc, 20000, c_listrik, mb || ' bersama'); end if;
  if p_shared and p_r is not null then
    gs := pg_temp.acc(p_o, sh, 'Tabungan Bersama ' || mb, 'tabungan', null, 0);
    perform tests.web_val(p_o, format($q$select api.set_goal_shares(
      (api.create_goal(gen_random_uuid(), %L, %L, %L, 1000000, '2027-01-01') ->> 'goal_id')::uuid,
      %L::jsonb, null::uuid, 'goal')$q$, sh, gs, 'Dana bersama ' || mb,
      format('[{"user_id": "%s", "percent": 50}, {"user_id": "%s", "percent": 50}]', p_o, p_r)));
    perform tests.web_val(p_o, format($q$select api.create_split(gen_random_uuid(), %L, %L, 100000, %L, '2026-03-17', %L, null, false)$q$,
      sh, b1, c_listrik, 'Listrik ' || mb));
    pa := pg_temp.acc(p_r, pg_temp.personal(p_r), 'Dompet pasangan ' || mb, 'operasional', null, 1000000);
    perform tests.web_val(p_r, format($q$select api.settle_split(gen_random_uuid(), %L, %L, 20000, '2026-03-17')$q$, sh, pa));
    -- Satu pelunasan sudah diterima pemilik, satu lagi menunggu; satu tagihan patungan lagi dibatalkan.
    perform tests.web_val(p_o, format($q$select api.receive_settlement(gen_random_uuid(), (select s.id from app.settlements s
      where s.space_id = %L and s.received_entry_id is null limit 1), %L, '2026-03-18')$q$, sh, b1));
    perform tests.web_val(p_r, format($q$select api.settle_split(gen_random_uuid(), %L, %L, 10000, '2026-03-18')$q$, sh, pa));
    perform tests.web_val(p_o, format($q$select api.void_split(gen_random_uuid(), (api.create_split(gen_random_uuid(), %L, %L, 50000, %L,
      '2026-03-18', %L, null, false) ->> 'split_id')::uuid)$q$, sh, b1, c_listrik, 'Listrik batal ' || mb));
    -- Review berdua (0170): satu kesepakatan berlaku (usul pemilik, setuju pasangan) dan satu usulan terbuka.
    ag := (pg_temp.j(p_o, format($q$select api.propose_agreement(%L, '2026-03-01', %L::jsonb, %L)$q$,
      sh, pg_temp.porsi(p_o, p_r), 'Sepakat ' || mb)) ->> 'agreement_id')::uuid;
    perform tests.web_val(p_r, format($q$select api.approve_agreement(%L)$q$, ag));
    perform tests.web_val(p_r, format($q$select api.propose_agreement(%L, '2026-03-01', %L::jsonb, %L, null::uuid, %L)$q$,
      sh, pg_temp.porsi(p_o, p_r), 'Usulan ' || mb, ag));
  end if;
end $$;

-- ===== Peta id uji: (aktor, kunci) -> nilai =====
-- Kunci dipakai penyapu fungsi untuk mengisi argumen berdasarkan NAMA argumen api.*. Id Pribadi
-- diambil dari aktor itu sendiri, id Bersama dari rumah tangganya (p_house = pemilik rumah tangga).
create temp table idm (actor text, k text, v text, primary key (actor, k));
create function pg_temp.put(p_actor text, p_k text, p_sql text) returns void language plpgsql as $$
declare v text;
begin
  v := tests.owner_val(null, p_sql);
  if v is not null then insert into idm values (p_actor, p_k, v); end if;
end $$;
create function pg_temp.mkids(p_actor text, p_uid uuid, p_house uuid, p_partner uuid, p_tag text, p_house_tag text) returns void
language plpgsql as $$
declare
  sp uuid := pg_temp.personal(p_uid);
  sh uuid := pg_temp.shared(p_house);
  m text := 'RAHASIA-' || p_tag;
  mh text := 'BERSAMA-' || p_house_tag;
begin
  perform pg_temp.put(p_actor, 'user', format('select %L', p_uid));
  perform pg_temp.put(p_actor, 'partner', format('select %L', p_partner));
  perform pg_temp.put(p_actor, 'space', format('select %L', sp));
  perform pg_temp.put(p_actor, 'shared', format('select %L', sh));
  perform pg_temp.put(p_actor, 'account', format($q$select id from app.accounts where space_id = %L and name = 'BCA ' || %L$q$, sp, m));
  perform pg_temp.put(p_actor, 'account2', format($q$select id from app.accounts where space_id = %L and name = 'Dompet ' || %L$q$, sp, m));
  perform pg_temp.put(p_actor, 'tab', format($q$select id from app.accounts where space_id = %L and name = 'Tabungan ' || %L$q$, sp, m));
  perform pg_temp.put(p_actor, 'kas', format($q$select id from app.accounts where space_id = %L and name = 'Kas ' || %L$q$, sp, m));
  perform pg_temp.put(p_actor, 'emas', format($q$select id from app.accounts where space_id = %L and name = 'Emas ' || %L$q$, sp, m));
  perform pg_temp.put(p_actor, 'saham', format($q$select id from app.accounts where space_id = %L and name = 'Sekuritas ' || %L$q$, sp, m));
  perform pg_temp.put(p_actor, 'trading', format($q$select id from app.accounts where space_id = %L and name = 'Trading ' || %L$q$, sp, m));
  perform pg_temp.put(p_actor, 'sacc', format($q$select id from app.accounts where space_id = %L and name = 'Kas Bersama ' || %L$q$, sh, mh));
  perform pg_temp.put(p_actor, 'category', format($q$select id from app.categories where space_id = %L and name = 'Belanja'$q$, sp));
  perform pg_temp.put(p_actor, 'category_free', format($q$select id from app.categories where space_id = %L and name = 'Hiburan' and parent_id is null$q$, sp));
  perform pg_temp.put(p_actor, 'category_shared', format($q$select id from app.categories where space_id = %L and name = 'Listrik & Air'$q$, sh));
  perform pg_temp.put(p_actor, 'entry', format($q$select id from app.entries where space_id = %L and description = %L || ' makan'$q$, sp, m));
  perform pg_temp.put(p_actor, 'entry_voided', format($q$select id from app.entries where space_id = %L and description = %L || ' batal-simpan'$q$, sp, m));
  perform pg_temp.put(p_actor, 'bill', format($q$select id from app.bills where space_id = %L and name = 'Internet ' || %L$q$, sp, m));
  perform pg_temp.put(p_actor, 'occurrence', format($q$select o.id from app.bill_occurrences o join app.bills b on b.id = o.bill_id
    where b.space_id = %L and b.name = 'Internet ' || %L and o.skipped_at is null and o.entry_id is null order by o.due_on limit 1$q$, sp, m));
  perform pg_temp.put(p_actor, 'occurrence_skipped', format($q$select o.id from app.bill_occurrences o join app.bills b on b.id = o.bill_id
    where b.space_id = %L and b.name = 'Internet ' || %L and o.skipped_at is not null limit 1$q$, sp, m));
  perform pg_temp.put(p_actor, 'contact', format($q$select id from app.contacts where space_id = %L and name = 'Budi ' || %L$q$, sp, m));
  perform pg_temp.put(p_actor, 'debt', format($q$select id from app.debts where space_id = %L and title = 'Utang ' || %L$q$, sp, m));
  perform pg_temp.put(p_actor, 'debt_voided', format($q$select id from app.debts where space_id = %L and title = 'Utang batal ' || %L$q$, sp, m));
  perform pg_temp.put(p_actor, 'goal', format($q$select id from app.goals where space_id = %L and name = 'Dana ' || %L$q$, sp, m));
  perform pg_temp.put(p_actor, 'goal_archived', format($q$select id from app.goals where space_id = %L and name = 'Dana arsip ' || %L$q$, sp, m));
  perform pg_temp.put(p_actor, 'goal_shared', format($q$select id from app.goals where space_id = %L and name = 'Dana bersama ' || %L$q$, sh, mh));
  perform pg_temp.put(p_actor, 'plan', format($q$select p.id from app.goal_share_plans p join app.goals g on g.id = p.goal_id
    where g.space_id = %L and g.name = 'Dana bersama ' || %L and p.ended_at is null order by p.set_at desc limit 1$q$, sh, mh));
  perform pg_temp.put(p_actor, 'trip', format($q$select id from app.trips where space_id = %L and name = 'Trip ' || %L$q$, sp, m));
  perform pg_temp.put(p_actor, 'trip_archived', format($q$select id from app.trips where space_id = %L and name = 'Trip arsip ' || %L$q$, sp, m));
  perform pg_temp.put(p_actor, 'attachment', format($q$select id from app.entry_attachments where space_id = %L limit 1$q$, sp));
  perform pg_temp.put(p_actor, 'trade', format($q$select id from app.stock_trades where space_id = %L and voided_at is null order by created_at limit 1$q$, sp));
  perform pg_temp.put(p_actor, 'agreement', format($q$select id from app.space_agreements where space_id = %L and approved_at is null and ended_at is null$q$, sh));
  perform pg_temp.put(p_actor, 'agreement_agreed', format($q$select id from app.space_agreements where space_id = %L and approved_at is not null and ended_at is null$q$, sh));
  perform pg_temp.put(p_actor, 'split', format($q$select id from app.splits where space_id = %L and voided_at is null limit 1$q$, sh));
  perform pg_temp.put(p_actor, 'settlement', format($q$select id from app.settlements where space_id = %L and voided_at is null and received_entry_id is null limit 1$q$, sh));
  perform pg_temp.put(p_actor, 'settlement_received', format($q$select id from app.settlements where space_id = %L and voided_at is null and received_entry_id is not null limit 1$q$, sh));
  perform pg_temp.put(p_actor, 'split_voided', format($q$select id from app.splits where space_id = %L and voided_at is not null limit 1$q$, sh));
  perform pg_temp.put(p_actor, 'trade_voided', format($q$select id from app.stock_trades where space_id = %L and voided_at is not null limit 1$q$, sp));
  perform pg_temp.put(p_actor, 'account_empty', format($q$select id from app.accounts where space_id = %L and name = 'Kosong ' || %L$q$, sp, m));
  perform pg_temp.put(p_actor, 'tab_free', format($q$select id from app.accounts where space_id = %L and name = 'Tabungan4 ' || %L$q$, sp, m));
  perform pg_temp.put(p_actor, 'goal_reached', format($q$select id from app.goals where space_id = %L and name = 'Dana capai ' || %L$q$, sp, m));
  perform pg_temp.put(p_actor, 'entry_talangan', format($q$select id from app.entries where space_id = %L and description = %L || ' talangan'$q$, sp, m));
  perform pg_temp.put(p_actor, 'tag', format('select %L', p_tag));
  perform pg_temp.put(p_actor, 'outbox', format($q$select id from app.wa_outbox where user_id = %L order by id limit 1$q$, p_uid));
  perform pg_temp.put(p_actor, 'delivery_in_app', format($q$select id from app.reminder_deliveries where user_id = %L and channel = 'in_app' and status = 'delivered' order by id limit 1$q$, p_uid));
  perform pg_temp.put(p_actor, 'delivery_sending', format($q$select id from app.reminder_deliveries where user_id = %L and channel = 'email' and status = 'sending' order by id limit 1$q$, p_uid));
  perform pg_temp.put(p_actor, 'import_batch', format($q$select id from app.import_batches where space_id = %L order by id limit 1$q$, sp));
  perform pg_temp.put(p_actor, 'invitation', format($q$select i.id from app.invitations i join app.spaces s on s.household_id = i.household_id and s.kind = 'shared'
    where s.id = %L and i.used_at is null and i.revoked_at is null limit 1$q$, sh));
end $$;

-- ===== Penyapu fungsi api.* =====
-- Nama argumen -> kunci peta id. Argumen uuid yang namanya tidak ada di sini (dan bukan p_client_id)
-- membuat tes GAGAL: fungsi baru wajib didaftarkan di sini, bukan terlewat.
create temp table argmap (arg text primary key, k text not null);
insert into argmap values
  ('p_space_id', 'space'), ('p_to_space_id', 'shared'),
  ('p_account_id', 'account'), ('p_from_account', 'account'), ('p_from_account_id', 'account'),
  ('p_to_account', 'account2'), ('p_to_account_id', 'account2'), ('p_kas_account_id', 'kas'),
  ('p_from_kas_account_id', 'kas'),
  ('p_category_id', 'category'), ('p_parent_id', 'category'),
  ('p_entry_id', 'entry'), ('p_entry_ids', 'entry'), ('p_occurrence_id', 'occurrence'),
  ('p_bill_id', 'bill'), ('p_contact_id', 'contact'), ('p_debt_id', 'debt'), ('p_goal_id', 'goal'),
  ('p_trip_id', 'trip'), ('p_split_id', 'split'), ('p_settlement_id', 'settlement'),
  ('p_attachment_id', 'attachment'), ('p_trade_id', 'trade'), ('p_invitation_id', 'invitation'),
  ('p_to_user', 'partner'), ('p_expected_plan', 'plan'), ('p_share_version', 'plan'),
  ('p_before_entry', 'entry'), ('p_before_id', 'split'), ('p_id', 'outbox'),
  ('p_delivery_id', 'delivery_in_app'),
  ('p_agreement_id', 'agreement'), ('p_expected_open', 'agreement'), ('p_expected_agreed', 'agreement_agreed'),
  ('p_batch_id', 'import_batch');

-- Nilai bawaan argumen non-id menurut nama, lalu menurut tipe. Hanya ada untuk membuat panggilan SAH;
-- bila sebuah fungsi butuh nilai khusus, tambahkan di tabel ovr (per fungsi dan argumen).
create temp table pdef (arg text primary key, expr text not null);
insert into pdef values
  ('p_amount', '1000'), ('p_principal', '1000'), ('p_value', '1100000'), ('p_close', '9500'),
  ('p_price', '1000'), ('p_shares', '1'), ('p_fee', '0'), ('p_tax', '0'), ('p_target_balance', '4000000'),
  ('p_target_amount', '1000000'), ('p_budget_amount', '1000000'), ('p_opening_balance', '0'),
  ('p_month', $$'2026-03-01'$$), ('p_from_month', $$'2026-03-01'$$), ('p_to_month', $$'2026-04-01'$$),
  ('p_label_month', $$'2026-03-01'$$), ('p_basis', $$'gajian'$$), ('p_count', '3'), ('p_limit', '10'),
  ('p_days', '30'), ('p_hour', '12'), ('p_adjust_pct', '0'), ('p_expected_version', '1'),
  ('p_goal_version', '1'), ('p_byte_size', '10'), ('p_key_version', '1'), ('p_day_of_month', '20'),
  ('p_on', $$'2026-03-10'$$), ('p_today', $$'2026-03-20'$$), ('p_through', $$'2026-03-31'$$),
  ('p_from', $$'2026-03-01'$$), ('p_to', $$'2026-03-31'$$), ('p_occurred_on', $$'2026-03-10'$$),
  ('p_opened_on', $$'2026-03-01'$$), ('p_starts_on', $$'2026-03-05'$$), ('p_ends_on', $$'2026-03-12'$$),
  ('p_target_on', $$'2027-01-01'$$),
  ('p_allow_negative', 'false'), ('p_reimbursable', 'false'), ('p_confirm_spike', 'false'),
  ('p_keep_description', 'false'), ('p_wajib', 'false'),
  ('p_name', $$'Uji'$$), ('p_description', $$'uji'$$), ('p_feature', $$'parse'$$),
  ('p_bucket', $$'wa_link_code'$$), ('p_via', $$'web'$$), ('p_ticker', $$'BBCA'$$),
  ('p_mime_type', $$'image/jpeg'$$), ('p_ciphertext', $$'\x0102'::bytea$$),
  ('p_iv', $$decode('000102030405060708090a0b', 'hex')$$),
  ('p_auth_tag', $$decode('000102030405060708090a0b0c0d0e0f', 'hex')$$);

create temp table kunci_hilang (actor text, k text, fn text, arg text, primary key (actor, k, fn, arg));
-- Pengganti nilai per (fungsi, argumen): 'key:<kunci>' = ambil dari peta id, selain itu ekspresi SQL.
create temp table ovr (fn text, arg text, expr text not null, primary key (fn, arg));

-- Ekspresi SQL satu argumen. p_use = aktor pemilik nilai (aktor sendiri, atau korban untuk argumen yang ditukar).
create function pg_temp.val(p_use text, p_fn text, p_arg text, p_type text) returns text
language plpgsql as $body$
declare
  v_expr text;
  v_key text;
  v_val text;
begin
  select o.expr into v_expr from ovr o where o.fn = p_fn and o.arg = p_arg;
  if v_expr like 'key:%' then
    v_key := substr(v_expr, 5);
  elsif v_expr is not null then
    return replace(replace(replace(v_expr, '{user}', coalesce((select i.v from idm i where i.actor = p_use and i.k = 'user'), '')),
      '{partner}', coalesce((select i.v from idm i where i.actor = p_use and i.k = 'partner'), '')),
      '{tag}', coalesce((select i.v from idm i where i.actor = p_use and i.k = 'tag'), ''));
  else
    select a.k into v_key from argmap a where a.arg = p_arg;
  end if;
  if v_key is not null then
    select i.v into v_val from idm i where i.actor = p_use and i.k = v_key;
    if v_val is null then
      -- Aktor ini tidak punya objek itu: dicatat, panggilan memakai NULL (tidak boleh dianggap bukti).
      insert into kunci_hilang values (p_use, v_key, p_fn, p_arg) on conflict do nothing;
      return format('null::%s', p_type);
    end if;
    return case when p_type = 'uuid[]' then format('array[%L]::uuid[]', v_val) else format('%L::%s', v_val, p_type) end;
  end if;
  if p_arg = 'p_client_id' then return 'gen_random_uuid()'; end if;
  select d.expr into v_expr from pdef d where d.arg = p_arg;
  if v_expr is not null then return format('(%s)::%s', v_expr, p_type); end if;
  return case
    when p_type = 'uuid' then 'null::uuid'
    when p_type in ('bigint', 'integer', 'smallint') then format('1::%s', p_type)
    when p_type = 'text' then $$'x'$$
    when p_type = 'date' then $$'2026-03-10'::date$$
    when p_type = 'boolean' then 'false'
    when p_type = 'jsonb' then $$'[]'::jsonb$$
    when p_type = 'bytea' then $$'\x00'::bytea$$
    when p_type like 'timestamp%' then 'null::timestamptz'
    else format('(select e.enumlabel from pg_enum e where e.enumtypid = %L::regtype order by e.enumsortorder limit 1)::%s', p_type, p_type)
  end;
end $body$;

-- Argumen uuid yang tidak punya padanan di peta id (dan bukan p_client_id): fungsi baru yang belum didaftarkan.
create function pg_temp.argumen_tak_dikenal() returns setof text language sql as $$
  select p.proname || '.' || a.nm
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace and n.nspname = 'api',
         lateral unnest(p.proargnames[1:p.pronargs], p.proargtypes::oid[]) as a(nm, ty)
   where p.prokind = 'f' and format_type(a.ty, null) in ('uuid', 'uuid[]') and a.nm <> 'p_client_id'
     and not exists (select 1 from argmap m where m.arg = a.nm)
     and not exists (select 1 from ovr o where o.fn = p.proname and o.arg = a.nm)
   order by 1
$$;

-- Tulis SQL panggilan. p_swap = nama argumen yang diambil dari p_vic (korban); lainnya milik p_own.
-- p_mode 'hasil': isi hasil sebagai jsonb teks; 'bocor': hitung baris yang memuat nilai non-NULL.
create function pg_temp.callsql(p_fn oid, p_own text, p_swap text, p_vic text, p_mode text) returns text
language plpgsql as $$
declare
  v_name text; v_void boolean; v_args text;
begin
  select p.proname, p.prorettype = 'void'::regtype,
         string_agg(a.nm || ' => ' || pg_temp.val(case when a.nm = p_swap then p_vic else p_own end, p.proname, a.nm,
                    format_type(a.ty, null)), ', ' order by a.ord)
    into v_name, v_void, v_args
    from pg_proc p
    left join lateral unnest(p.proargnames[1:p.pronargs], p.proargtypes::oid[]) with ordinality as a(nm, ty, ord) on true
   where p.oid = p_fn
   group by p.proname, p.prorettype;
  v_args := coalesce(v_args, '');
  if v_void then
    return format('select (api.%I(%s))::text', v_name, v_args);
  elsif p_mode = 'bocor' then
    return format($f$select count(*) || '/' || count(*) filter (where to_jsonb(q)::text like '%%RAHASIA-%%') from api.%I(%s) q
      where exists (select 1 from jsonb_each(to_jsonb(q)) j where j.value <> 'null'::jsonb)$f$, v_name, v_args);
  else
    return format($f$select coalesce(jsonb_agg(to_jsonb(q))::text, '[]') from api.%I(%s) q$f$, v_name, v_args);
  end if;
end $$;

-- Jalankan sebagai p_uid. p_keep = false: efek tulis dibatalkan (subtransaksi). Hasil: 'ok:<teks>' atau 'err:<sqlstate>:<pesan>'.
create function pg_temp.coba(p_uid uuid, p_sql text, p_keep boolean, p_role text default 'web') returns text
language plpgsql as $$
declare v text; v_state text; v_msg text; v_det text;
begin
  begin
    if p_role = 'api' then v := tests.api_val(p_uid, p_sql); else v := tests.web_val(p_uid, p_sql); end if;
    if not p_keep then raise exception using errcode = 'XX999', message = 'batalkan'; end if;
    return 'ok:' || coalesce(v, '');
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text, v_det = pg_exception_detail;
    if v_state = 'XX999' and not p_keep then return 'ok:' || coalesce(v, ''); end if;
    return 'err:' || v_state || ':' || v_msg || coalesce(':' || v_det, '');
  end;
end $$;


-- Nilai khusus per fungsi supaya panggilan SAH milik sendiri benar-benar jalan (kontrol positif).
insert into ovr values
  ('add_entry_attachment', 'p_attachment_id', 'gen_random_uuid()'),
  ('archive_account', 'p_account_id', 'key:account_empty'),
  ('buy_stock', 'p_account_id', 'key:saham'), ('open_stock_holding', 'p_account_id', 'key:saham'),
  ('open_stock_holding', 'p_ticker', $$'GOTO'$$),
  ('sell_stock', 'p_account_id', 'key:saham'), ('preview_sell', 'p_account_id', 'key:saham'),
  ('stock_overview', 'p_account_id', 'key:saham'), ('revalue_asset', 'p_account_id', 'key:emas'),
  ('complete_goal', 'p_goal_id', 'key:goal_reached'),
  ('create_account', 'p_asset_kind', 'null::text'),
  ('create_bill', 'p_repeat_unit', $$'month'$$), ('create_bill', 'p_repeat_every', '1::smallint'),
  ('create_category', 'p_icon', $$'ForkKnife'$$), ('create_category', 'p_type', $$'expense'::app.category_type$$),
  ('create_debt', 'p_direction', $$'borrowed'$$), ('create_debt', 'p_mode', $$'baru'$$),
  ('create_debt', 'p_contact_name', 'null::text'),
  ('create_entry', 'p_kind', $$'expense'::app.entry_kind$$),
  ('create_goal', 'p_account_id', 'key:tab_free'),
  ('create_reimbursement', 'p_entry_id', 'key:entry_talangan'),
  ('set_talangan_kas', 'p_entry_id', 'key:entry_talangan'),
  ('create_split', 'p_space_id', 'key:shared'), ('create_split', 'p_category_id', 'key:category_shared'),
  ('create_split', 'p_shares', 'null::jsonb'),
  ('export_entries', 'p_via', $$'csv'$$),
  ('move_entry_to_space', 'p_account_id', 'key:sacc'), ('move_entry_to_space', 'p_category_id', 'key:category_shared'),
  ('preview_goal_shares', 'p_goal_id', 'key:goal_shared'),
  ('preview_goal_shares', 'p_parts', $$'[{"user_id": "{user}", "percent": 50}, {"user_id": "{partner}", "percent": 50}]'::jsonb$$),
  ('preview_goal_shares', 'p_start', $$'goal'$$),
  ('set_goal_shares', 'p_goal_id', 'key:goal_shared'),
  ('set_goal_shares', 'p_parts', $$'[{"user_id": "{user}", "percent": 50}, {"user_id": "{partner}", "percent": 50}]'::jsonb$$),
  ('set_goal_shares', 'p_start', $$'goal'$$),
  ('purge_entry', 'p_entry_id', 'key:entry_voided'), ('purge_entry', 'p_expected_version', '2'),
  ('restore_entry', 'p_entry_id', 'key:entry_voided'), ('restore_entry', 'p_expected_version', '2'),
  ('receive_settlement', 'p_occurred_on', $$'2026-03-18'::date$$),
  ('void_receipt', 'p_settlement_id', 'key:settlement_received'),
  ('restore_debt', 'p_debt_id', 'key:debt_voided'), ('restore_split', 'p_split_id', 'key:split_voided'),
  ('restore_stock_trade', 'p_trade_id', 'key:trade_voided'),
  ('set_mapped_budget', 'p_group', $$'kebutuhan'$$), ('set_mapped_budget', 'p_expected_amount', 'null::bigint'),
  ('set_mapped_budget', 'p_expected_wajib', 'null::boolean'), ('set_mapped_budget', 'p_expected_group', 'null::text'),
  ('settle_split', 'p_space_id', 'key:shared'),
  ('shared_activity', 'p_space_id', 'key:shared'), ('shared_activity', 'p_before_entry', 'null::uuid'),
  ('shared_balances', 'p_space_id', 'key:shared'),
  ('split_history', 'p_space_id', 'key:shared'), ('split_history', 'p_before_id', 'null::uuid'),
  ('update_category', 'p_icon', $$'ForkKnife'$$),
  ('update_goal', 'p_share_version', 'null::uuid'),
  ('update_user_settings', 'p_space_mode', 'null::text'), ('update_user_settings', 'p_fur', 'null::text'),
  ('wa_finish_message', 'p_message_id', $$'wamid-{tag}'$$),
  ('wa_unlink', 'p_via', $$'app'$$),
  ('stop_goal_shares', 'p_goal_id', 'key:goal_shared'), ('stop_goal_shares', 'p_expected_plan', 'key:plan'),
  ('create_invitation', 'p_email', $$'undangan-{tag}@example.test'$$),
  ('create_invitation', 'p_token_hash', $$decode(repeat('ab', 32), 'hex')$$),
  ('resend_invitation', 'p_email', $$'undangan-{tag}@example.test'$$),
  ('resend_invitation', 'p_token_hash', $$decode(repeat('cd', 32), 'hex')$$),
  ('set_mapped_budget', 'p_month', $$'2026-03-01'::date$$),
  ('create_split', 'p_trip_id', 'null::uuid'), ('create_transfer', 'p_shared_note', 'null::text'),
  ('revalue_asset', 'p_on', $$'2026-03-20'::date$$),
  ('shared_activity', 'p_before_version', 'null::integer'), ('split_history', 'p_before_on', 'null::date'),
  ('update_category', 'p_parent_id', 'null::uuid'), ('update_user_settings', 'p_kas_terpisah_aktif', 'null::boolean'),
  ('set_mapped_budget', 'p_category_id', 'key:category_free'),
  ('wa_finish_message', 'p_status', $$'recorded'$$), ('wa_outbox_finish', 'p_status', $$'skipped'$$),
  ('reminder_claim', 'p_channel', $$'email'$$),
  ('reminder_finish', 'p_id', 'key:delivery_sending'),
  ('reminder_finish', 'p_status', $$'skipped'$$),
  ('reminder_finish', 'p_code', $$'disabled'$$),
  ('update_reminder_prefs', 'p_timezone', $$'Asia/Jakarta'$$),
  ('update_reminder_prefs', 'p_quiet_start', $$time '21:00'$$),
  ('update_reminder_prefs', 'p_quiet_end', $$time '08:00'$$),
  ('update_reminder_prefs', 'p_max_per_day', '3'),
  ('update_reminder_channel_pref', 'p_channel', $$'email'$$),
  ('update_reminder_channel_pref', 'p_enabled', 'true'),
  ('update_reminder_channel_pref', 'p_consent', 'true'),
  ('review_money', 'p_space_id', 'key:shared'), ('review_category_changes', 'p_space_id', 'key:shared'),
  ('space_agreement', 'p_space_id', 'key:shared'), ('review_prompt', 'p_space_id', 'key:shared'),
  ('shared_money_change', 'p_space_id', 'key:shared'),
  ('propose_agreement', 'p_space_id', 'key:shared'),
  ('propose_agreement', 'p_parts', $$'[{"user_id": "{user}", "amount": 1000}, {"user_id": "{partner}", "amount": null}]'::jsonb$$),
  ('commit_csv_import', 'p_file_hash', $$encode(pg_catalog.sha256(convert_to('csv-baru-{tag}', 'UTF8')), 'hex')$$),
  ('commit_csv_import', 'p_source_format', $$'synthetic'$$),
  ('commit_csv_import', 'p_items', $$'[{"row_number":2,"kind":"income","amount":1000,"occurred_on":"2026-03-10","category_id":null,"description":"CSV uji"}]'::jsonb$$),
  ('csv_import_plan', 'p_items', $$'[{"row_number":2,"kind":"income","amount":1000,"occurred_on":"2026-03-10","category_id":null,"description":"CSV uji"}]'::jsonb$$),
  ('find_csv_import_by_hash', 'p_file_hash', $$encode(pg_catalog.sha256(convert_to('csv-{tag}', 'UTF8')), 'hex')$$);

create function pg_temp.w() returns uuid language sql immutable as
  $$ select '77777777-7777-7777-7777-777777777777'::uuid $$;
create function pg_temp.uid_of(p_actor text) returns uuid language sql immutable as $$
  select case p_actor when 'N' then tests.n() when 'F' then tests.f() when 'P' then pg_temp.p()
    when 'Q' then pg_temp.q() when 'S' then pg_temp.s() when 'W' then pg_temp.w() end
$$;
