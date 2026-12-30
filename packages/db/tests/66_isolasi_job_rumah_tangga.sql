-- pgTAP: job terjadwal dan banyak rumah tangga (item 7 PR 1 rancangan #131). Memakai fixture yang sama
-- dengan 64_isolasi_rumah_tangga.sql (tiga rumah tangga, batas dua orang dilepas HANYA di transaksi tes).
-- Gangguan disuntikkan lewat trigger yang melempar galat untuk satu rumah tangga, lalu job dijalankan
-- sebagai role worker:
--   - wa_enqueue_reminders: satu pengguna bermasalah tidak menghentikan pengisian untuk yang lain.
--   - materialize_bills dan net_worth_snapshot: terisolasi per tagihan/ruang sejak 0167 (PR 2 #131): satu
--     galat tidak menghentikan job, yang bermasalah tidak setengah jadi, dan job berikutnya memulihkan
--     semuanya begitu gangguan hilang. Rincian lengkap (DQ24, kejar-kejaran) di 67_hapus_akun_tuntas.sql.
--   - price_ingest: vonis harga dihitung per ruang; lonjakan di satu rumah tangga (held) tidak menahan
--     rumah tangga lain, dan harga tidak menyeberang ke ruang yang tidak memegang kode itu.
-- ID: B1, B11
\set ON_ERROR_STOP 1
begin;
select * from no_plan();

select tests.fixture();
select tests.clock_at('2026-03-20 10:00+07');
\ir support/rumah-tangga.sql

-- ===== Pemeran =====
select pg_temp.buka_batas();
select pg_temp.seed(tests.n(), tests.f(), 'N');
select pg_temp.seed(tests.f(), null, 'F', false);
select pg_temp.rumah_tangga(pg_temp.p(), 'Putri', pg_temp.q(), 'Qori');
select pg_temp.seed(pg_temp.p(), pg_temp.q(), 'P');
select pg_temp.seed(pg_temp.q(), null, 'Q', false);
select pg_temp.rumah_tangga(pg_temp.s(), 'Sari', null, null);
select pg_temp.seed(pg_temp.s(), null, 'S');
select tests.owner_exec(null, $$update app.settings set value = 'novanda@example.test' where key = 'owner_email'$$);

-- Gangguan terarah: fungsi pemicu yang melempar galat untuk satu pemilik kunci. Dipasang dan dicabut dengan owner.
create function pg_temp.racun(p_tabel text, p_kolom text, p_nilai uuid) returns void language plpgsql as $$
begin
  perform tests.owner_exec(null, format($q$create or replace function app.tg_racun_uji() returns trigger language plpgsql as
    $f$ begin if new.%I = %L then raise exception using errcode = 'DK500', message = 'racun_uji'; end if; return new; end $f$
    $q$, p_kolom, p_nilai));
  perform tests.owner_exec(null, format($q$create trigger tg_racun_uji before insert on app.%I for each row execute function app.tg_racun_uji()$q$, p_tabel));
end $$;
create function pg_temp.cabut(p_tabel text) returns void language plpgsql as $$
begin
  perform tests.owner_exec(null, format($q$drop trigger tg_racun_uji on app.%I$q$, p_tabel));
end $$;

-- ===== wa_enqueue_reminders =====
select tests.owner_exec(null, $$delete from app.wa_outbox$$);
select tests.owner_exec(null, $$update app.wa_reminder_prefs set bills_enabled = true$$);
select is(tests.owner_val(null, $$select count(*) from app.wa_reminder_prefs p join app.wa_links l on l.user_id = p.user_id where p.bills_enabled$$), '5',
          'wa: lima pengguna terhubung dengan pengingat tagihan menyala di tiga rumah tangga');
select pg_temp.racun('wa_outbox', 'user_id', tests.n());
select lives_ok($$select tests.worker_val(null, $q$select jobs.wa_enqueue_reminders('bills')$q$)$$, 'wa: job selesai walau satu pengguna bermasalah');
select is(tests.owner_val(null, format($$select count(*) from app.wa_outbox where user_id = %L$$, tests.n())), '0', 'wa: pengguna bermasalah (N) tidak mendapat antrean');
select is(tests.owner_val(null, format($$select count(distinct user_id) from app.wa_outbox where user_id in (%L, %L, %L, %L)$$,
          tests.f(), pg_temp.p(), pg_temp.q(), pg_temp.s())), '4', 'wa: pengguna di rumah tangga sendiri dan rumah tangga lain tetap mendapat antrean');
select is(tests.owner_val(null, $$select count(*) from app.wa_outbox o where not exists (select 1 from app.wa_links l where l.user_id = o.user_id)$$), '0',
          'wa: antrean hanya untuk pengguna yang punya tautan sendiri');
select pg_temp.cabut('wa_outbox');
select tests.worker_val(null, $$select jobs.wa_enqueue_reminders('bills')$$);
select is(tests.owner_val(null, format($$select count(*) from app.wa_outbox where user_id = %L$$, tests.n())), '1', 'wa: sesudah gangguan hilang, N juga terisi pada run berikutnya');

-- ===== materialize_bills =====
select tests.owner_exec(null, $$delete from app.bill_occurrences$$);
select is(tests.owner_val(null, $$select count(*) from app.bills where archived_at is null$$), '5', 'tagihan: satu tagihan aktif per pemeran (lima, di tiga rumah tangga)');
select pg_temp.racun('bill_occurrences', 'space_id', pg_temp.personal(tests.n()));
select lives_ok($$select tests.worker_val(null, $q$select jobs.materialize_bills('2026-03-31')$q$)$$,
          'tagihan: satu galat tidak menghentikan job (terisolasi per tagihan)');
select is(tests.owner_val(null, format($$select count(*) from app.bill_occurrences where space_id = %L$$, pg_temp.personal(tests.n()))), '0',
          'tagihan: tagihan yang bermasalah tidak setengah jadi');
select cmp_ok(tests.owner_val(null, $$select count(*) from app.bill_occurrences$$)::int, '>', 0,
          'tagihan: rumah tangga lain tetap mendapat kemunculan');
select pg_temp.cabut('bill_occurrences');
select ok(tests.worker_val(null, $$select jobs.materialize_bills('2026-03-31')$$)::int > 0, 'tagihan: sesudah gangguan hilang, job berikutnya membuat kemunculan');
select is(tests.owner_val(null, $$select count(distinct b.space_id) from app.bill_occurrences o join app.bills b on b.id = o.bill_id$$), '5',
          'tagihan: semua ruang pemilik tagihan terisi, masing-masing hanya untuk tagihannya sendiri');
select is(tests.owner_val(null, $$select count(*) from app.bill_occurrences o join app.bills b on b.id = o.bill_id where o.space_id <> b.space_id$$), '0',
          'tagihan: kemunculan tidak pernah memakai ruang selain milik tagihannya');

-- ===== net_worth_snapshot =====
select tests.owner_exec(null, $$delete from app.net_worth_snapshots$$);
select pg_temp.racun('net_worth_snapshots', 'space_id', pg_temp.personal(tests.n()));
select lives_ok($$select tests.worker_val(null, $q$select jobs.net_worth_snapshot()$q$)$$,
          'kekayaan bersih: satu galat tidak menghentikan job (terisolasi per ruang)');
select is(tests.owner_val(null, format($$select count(*) from app.net_worth_snapshots where space_id = %L$$, pg_temp.personal(tests.n()))), '0',
          'kekayaan bersih: ruang yang bermasalah tidak setengah jadi');
select cmp_ok(tests.owner_val(null, $$select count(*) from app.net_worth_snapshots$$)::int, '>', 0,
          'kekayaan bersih: ruang lain tetap mendapat snapshot');
select pg_temp.cabut('net_worth_snapshots');
select ok(tests.worker_val(null, $$select jobs.net_worth_snapshot()$$)::int > 0, 'kekayaan bersih: sesudah gangguan hilang, job berikutnya membuat snapshot');
select is(tests.owner_val(null, $$select count(distinct s.space_id) from app.net_worth_snapshots s join app.spaces sp on sp.id = s.space_id where sp.kind in ('personal', 'shared')$$) ::int >= 6, true,
          'kekayaan bersih: semua ruang (Pribadi dan Bersama tiga rumah tangga) mendapat snapshot');

-- ===== price_ingest =====
-- N, F, Q, S memegang BBCA dengan harga terakhir 9.500; P dengan harga terakhir 12.000.
select tests.web_val(pg_temp.p(), format($$select api.set_stock_price(gen_random_uuid(), %L, 'BBCA', '2026-03-13', 12000)$$, pg_temp.personal(pg_temp.p())));
select is(tests.worker_val(null, $$select (jobs.price_ingest('2026-03-19', '[{"ticker":"BBCA","close":14000}]'::jsonb, false, 'all') ->> 'held')$$), '4',
          'harga: lonjakan 47% menahan N, F, Q, S (held) tanpa menghentikan P');
select is(tests.owner_val(null, format($$select status from app.stock_prices where space_id = %L and ticker = 'BBCA' and on_date = '2026-03-19'$$, pg_temp.personal(tests.n()))), 'held', 'harga: N held');
select is(tests.owner_val(null, format($$select status from app.stock_prices where space_id = %L and ticker = 'BBCA' and on_date = '2026-03-19'$$, pg_temp.personal(pg_temp.p()))), 'ok', 'harga: P tidak ikut ditahan');
select is(tests.owner_val(null, $$select count(*) from app.stock_prices sp where sp.on_date = '2026-03-19' and not exists (
            select 1 from app.stock_positions p where p.space_id = sp.space_id and p.ticker = sp.ticker and p.shares > 0)$$), '0',
          'harga: harga tidak ditulis ke ruang yang tidak memegang kode itu');
select is(tests.owner_val(null, $$select count(distinct space_id) from app.stock_prices where on_date = '2026-03-19' and ticker = 'BBCA'$$), '5', 'harga: kelima ruang Pribadi pemegang BBCA masing-masing mendapat satu baris harga sendiri');

-- ===== enqueue_bill_h1_reminders & dispatch_in_app_reminders (0168) =====
select tests.clock_at('2026-03-19 10:00+07');
select tests.owner_exec(null, $$delete from app.reminder_deliveries$$);
select pg_temp.racun('reminder_deliveries', 'user_id', tests.n());
select lives_ok($$select tests.worker_val(null, 'select jobs.enqueue_bill_h1_reminders()')$$,
          'pengingat H-1: job penjadwalan selesai walau satu pengguna bermasalah');
select is(tests.owner_val(null, format($$select count(*) from app.reminder_deliveries where user_id = %L$$, tests.n())), '0',
          'pengingat H-1: pengguna bermasalah (N) tidak mendapat antrean');
select is(tests.owner_val(null, format($$select count(distinct user_id) from app.reminder_deliveries where channel = 'in_app' and user_id in (%L, %L, %L, %L)$$,
          tests.f(), pg_temp.p(), pg_temp.q(), pg_temp.s())), '4',
          'pengingat H-1: rumah tangga lain dan pasangan tetap mendapat antrean in_app');
select pg_temp.cabut('reminder_deliveries');
select cmp_ok(tests.worker_val(null, 'select jobs.enqueue_bill_h1_reminders()')::int, '>=', 1,
          'pengingat H-1: sesudah gangguan hilang, N terisi pada run berikutnya');
select is(tests.worker_val(null, 'select jobs.dispatch_in_app_reminders()')::int, 5,
          'pengingat H-1: dispatch mengirim ke semua 5 pengguna di 3 rumah tangga');

-- Pemulihan batas: tidak ada yang bocor keluar transaksi (ditegaskan lagi oleh 65_batas_dua_orang.sql).
select * from finish();
rollback;
