-- Harga sementara dan permintaan "Perbarui harga" (0160; S14 Task 8 lanjutan).
-- app.stock_prices.provisional: harga berjalan saat bursa buka; ditimpa penutupan penyedia, tidak menimpa penutupan
-- dan tidak menimpa harga manual; hanya sumber penyedia yang boleh sementara. jobs.price_ingest(p_on, p_rows,
-- p_provisional, p_scope): 'all' semua ruang pemegang, 'claimed' hanya ruang dengan permintaan yang diklaim.
-- api.request_price_refresh: no_holdings, market_closed (akhir pekan, app.holidays), rate_limited 15 menit per ruang
-- (satu sumber SQL), queued; hanya anggota ruang. api.price_refresh_status (INVOKER baca). jobs.price_request_claim /
-- price_request_finish: hanya worker; tanpa ruang dan pemohon di keluaran.
-- ID: T11, B24
begin;
select plan(53);
select tests.fixture();
-- Selasa 2026-03-17, 10:00 WIB (bursa buka; 18-24 Maret 2026 libur Nyepi/Idulfitri di app.holidays).
select tests.clock_at('2026-03-17 10:00+07');

select tests.space_id(tests.n(), 'personal') as np, tests.space_id(tests.f(), 'personal') as fp,
       tests.space_id(tests.n(), 'shared') as sh \gset

create function pg_temp.sek(p_uid uuid, p_space uuid) returns uuid
language sql as $$
  select (tests.web_val(p_uid, format($q$select api.create_account(gen_random_uuid(), %L, 'Sekuritas', 'aset', null,
    '2026-01-01', 0, 'saham')$q$, p_space))::jsonb ->> 'account_id')::uuid
$$;
select pg_temp.sek(tests.n(), :'np') as nsek, pg_temp.sek(tests.f(), :'fp') as fsek \gset
create function pg_temp.open(p_uid uuid, p_acc uuid, p_ticker text) returns uuid
language sql as $$
  select (tests.web_val(p_uid, format($q$select api.open_stock_holding(gen_random_uuid(), %L, %L, 100, 1000, '2026-03-01')$q$,
    p_acc, p_ticker))::jsonb ->> 'trade_id')::uuid
$$;
select pg_temp.open(tests.n(), :'nsek', 'BBCA'), pg_temp.open(tests.n(), :'nsek', 'TLKM'),
       pg_temp.open(tests.f(), :'fsek', 'BBCA'), pg_temp.open(tests.f(), :'fsek', 'ASII');

create function pg_temp.ingest(p_on text, p_rows text, p_prov boolean, p_scope text) returns text
language sql as $$
  select tests.worker_val(null, format($q$select jobs.price_ingest(%L::date, %L::jsonb, %L::boolean, %L)$q$,
    p_on, p_rows, p_prov, p_scope))
$$;
create function pg_temp.row(p_space uuid, p_ticker text, p_on date) returns text
language sql as $$
  select tests.owner_val(null, format($q$select close || ':' || source || ':' || status || ':' || provisional
    from app.stock_prices where space_id = %L and ticker = %L and on_date = %L$q$, p_space, p_ticker, p_on))
$$;
create function pg_temp.err(p_sql text, p_uid uuid default null, p_role text default 'worker') returns text
language plpgsql as $$
declare v_s text; v_m text; v_d text;
begin
  if p_role = 'web' then perform tests.web_val(p_uid, p_sql); else perform tests.worker_val(p_uid, p_sql); end if;
  return 'ok';
exception when others then
  get stacked diagnostics v_s = returned_sqlstate, v_m = message_text, v_d = pg_exception_detail;
  return v_s || ':' || v_m || ':' || coalesce(v_d, '');
end $$;
create function pg_temp.req(p_uid uuid, p_space uuid) returns text
language sql as $$
  select tests.web_val(p_uid, format($q$select api.request_price_refresh(%L)$q$, p_space))
$$;

-- ===== Skema =====
select col_default_is('app', 'stock_prices', 'provisional', 'false', 'provisional bawaan false');
select throws_ok(format($$select tests.owner_exec(null, $q$insert into app.stock_prices (space_id, ticker, on_date, close,
    source, status, created_by, provisional) values (%L, 'BBCA', '2026-03-02', 1000, 'manual', 'ok', %L, true)$q$)$$, :'np', tests.n()),
  '23514', null, 'harga manual tidak boleh sementara');
select is((select c.relrowsecurity::text || ':' || c.relforcerowsecurity::text from pg_class c
           join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'app' and c.relname = 'price_refresh_requests'),
  'true:true', 'permintaan perbarui: RLS ENABLE + FORCE');
select col_is_pk('app', 'price_refresh_requests', 'space_id', 'satu permintaan per ruang');

-- ===== jobs.price_ingest sementara =====
select is(pg_temp.ingest('2026-03-17', '[{"ticker": "BBCA", "close": 1300}, {"ticker": "TLKM", "close": 3400},
    {"ticker": "ASII", "close": 5000}]', true, 'all')::jsonb,
  '{"ok": 4, "held": 0, "rejected": 0, "skipped": 0}'::jsonb, 'harga sementara ditulis ke semua ruang pemegang [T11]');
select is(pg_temp.row(:'np', 'BBCA', '2026-03-17'), '1300:provider:ok:true', 'baris sementara bertanda provisional');
select is(pg_temp.ingest('2026-03-17', '[{"ticker": "BBCA", "close": 1310}]', true, 'all')::jsonb ->> 'ok', '2',
  'harga sementara menimpa harga sementara');
select is(pg_temp.row(:'np', 'BBCA', '2026-03-17'), '1310:provider:ok:true', 'nilai sementara terbaru');
select is(pg_temp.ingest('2026-03-17', '[{"ticker": "BBCA", "close": 1320}]', false, 'all')::jsonb ->> 'ok', '2',
  'penutupan menimpa harga sementara');
select is(pg_temp.row(:'np', 'BBCA', '2026-03-17'), '1320:provider:ok:false', 'baris menjadi penutupan (bukan sementara)');
select is(pg_temp.ingest('2026-03-17', '[{"ticker": "BBCA", "close": 1400}]', true, 'all')::jsonb,
  '{"ok": 0, "held": 0, "rejected": 0, "skipped": 2}'::jsonb, 'harga sementara tidak menimpa penutupan penyedia');
select is(pg_temp.row(:'np', 'BBCA', '2026-03-17'), '1320:provider:ok:false', 'penutupan tetap');
select is(pg_temp.ingest('2026-03-17', '[{"ticker": "BBCA", "close": 1321}]', false, 'all')::jsonb ->> 'ok', '2',
  'penutupan berikutnya menimpa penutupan (run 19:30 mengisi ulang)');
select tests.web_val(tests.n(), format($q$select api.set_stock_price(gen_random_uuid(), %L, 'TLKM', '2026-03-17', 3500)$q$, :'np'));
select is(pg_temp.ingest('2026-03-17', '[{"ticker": "TLKM", "close": 3450}]', true, 'all')::jsonb,
  '{"ok": 0, "held": 0, "rejected": 0, "skipped": 1}'::jsonb, 'harga sementara tidak menimpa harga manual');
select is(tests.owner_val(null, format($q$select provisional::text from app.stock_prices
    where space_id = %L and ticker = 'TLKM' and on_date = '2026-03-17'$q$, :'np')), 'false', 'baris manual tidak pernah sementara');
select is(pg_temp.ingest('2026-03-17', '[{"ticker": "ASII", "close": 9999}]', true, 'all')::jsonb ->> 'held', '0',
  'sementara memakai validator yang sama: ASII 5.000 sebelumnya pada hari sama, pembanding hari sebelumnya tidak ada = ok');
select is(pg_temp.err($q$select jobs.price_ingest('2026-03-17', '[]', null, 'all')$q$), 'DK400:invalid_argument:scope',
  'provisional kosong ditolak');
select is(pg_temp.err($q$select jobs.price_ingest('2026-03-17', '[]', true, 'semua')$q$), 'DK400:invalid_argument:scope',
  'cakupan tidak dikenal ditolak');
select is(pg_temp.err($q$select jobs.price_ingest('2026-03-17', '[]', true, null)$q$), 'DK400:invalid_argument:scope',
  'cakupan kosong ditolak');
select is(tests.worker_val(null, $q$select jobs.price_ingest('2026-03-17', '[{"ticker": "BBCA", "close": 1330}]')::text$q$)::jsonb ->> 'ok',
  '2', 'versi 2 argumen 0143 tetap bekerja (penutupan semua ruang)');
select is(pg_temp.row(:'np', 'BBCA', '2026-03-17'), '1330:provider:ok:false', 'versi 2 argumen menulis penutupan');

-- ===== api.request_price_refresh =====
select is(pg_temp.req(tests.n(), :'sh')::jsonb ->> 'status', 'no_holdings', 'ruang tanpa lembar: no_holdings');
select is(pg_temp.req(tests.n(), :'np')::jsonb, '{"status": "queued"}'::jsonb, 'permintaan masuk antrean [T11]');
select is(tests.owner_val(null, format($q$select requested_by = %L and claimed_at is null and processed_at is null
    from app.price_refresh_requests where space_id = %L$q$, tests.n(), :'np')), 'true', 'baris permintaan: pemohon, belum diklaim');
select is(pg_temp.req(tests.n(), :'np')::jsonb ->> 'status', 'rate_limited', 'permintaan kedua < 15 menit ditolak');
select is((pg_temp.req(tests.n(), :'np')::jsonb ->> 'retry_after')::int, 900, 'detik tersisa = 900 pada jam yang sama');
select is(pg_temp.err(format($q$select api.request_price_refresh(%L)$q$, :'np'), tests.f(), 'web'), 'DK404:space_not_found:',
  'pasangan tidak bisa meminta di Pribadi Novanda [B24]');
select is(pg_temp.err(format($q$select api.request_price_refresh(%L)$q$, :'np'), tests.x(), 'web'), 'DK404:space_not_found:',
  'Luar ditolak');
select is(pg_temp.err(format($q$select api.request_price_refresh(%L)$q$, :'np'), null, 'web'), 'DK401:unauthenticated:',
  'tanpa sesi ditolak');
select is(pg_temp.req(tests.f(), :'fp')::jsonb ->> 'status', 'queued', 'ruang pasangan punya antrean sendiri');
select is(tests.web_val(tests.f(), format($q$select count(*) from app.price_refresh_requests where space_id = %L$q$, :'np')), '0',
  'pasangan tidak membaca permintaan ruang lain (RLS) [B24]');

-- Status
select is(tests.web_val(tests.n(), format($q$select pending::text || ':' || (next_allowed_at = timestamptz '2026-03-17 10:15+07')::text
    from api.price_refresh_status(%L)$q$, :'np')), 'true:true', 'status: tertunda, boleh lagi 15 menit kemudian');
select is(tests.web_val(tests.n(), format($q$select provisional_on::text from api.price_refresh_status(%L)$q$, :'np')), null,
  'tanpa baris sementara yang ok: provisional_on kosong (hari ini sudah penutupan)');
select pg_temp.ingest('2026-03-17', '[{"ticker": "BBCA", "close": 1331}]', true, 'all');
select is(tests.web_val(tests.n(), format($q$select provisional_on::text from api.price_refresh_status(%L)$q$, :'np')), null,
  'sementara tidak menimpa penutupan, jadi penanda tetap kosong');

-- Klaim dan cakupan 'claimed'
select is(tests.worker_val(null, $q$select string_agg(ticker, ',' order by ticker collate "C") from jobs.price_request_claim()$q$),
  'ASII,BBCA,TLKM', 'klaim mengembalikan kode unik ruang yang meminta (dua ruang)');
select is(tests.owner_val(null, format($q$select (claimed_at is not null)::text from app.price_refresh_requests where space_id = %L$q$, :'np')),
  'true', 'permintaan ditandai diklaim');
select is(pg_temp.ingest('2026-03-16', '[{"ticker": "ASII", "close": 5100}]', true, 'claimed')::jsonb ->> 'ok', '1',
  'cakupan claimed menulis ruang yang meminta');
select tests.owner_exec(null, format($q$update app.price_refresh_requests set processed_at = now() where space_id = %L$q$, :'fp'));
select is(pg_temp.ingest('2026-03-16', '[{"ticker": "BBCA", "close": 1100}]', true, 'claimed')::jsonb,
  '{"ok": 1, "held": 0, "rejected": 0, "skipped": 0}'::jsonb,
  'claimed hanya ruang dengan klaim aktif: Farida sudah selesai, hanya Novanda ditulis [B24]');
select is(tests.owner_val(null, format($q$select count(*) from app.stock_prices where space_id = %L and on_date = '2026-03-16'$q$, :'fp')),
  '1', 'ruang tanpa klaim aktif tidak ikut (hanya ASII dari run pertama)');
select is(tests.worker_val(null, $q$select jobs.price_request_pending()::text$q$), 'false',
  'diklaim dan masih berjalan: tidak dihitung tertunda');
select tests.owner_exec(null, format($q$update app.price_refresh_requests set claimed_at = now() - interval '11 minutes'
  where space_id = %L$q$, :'np'));
select is(tests.worker_val(null, $q$select jobs.price_request_pending()::text$q$), 'true',
  'klaim basi (> 10 menit tanpa selesai) dihitung tertunda lagi');
select is(tests.worker_val(null, $q$select count(*) from jobs.price_request_claim()$q$), '2', 'klaim ulang yang basi mengembalikan kodenya (BBCA, TLKM)');
select is(tests.worker_val(null, $q$select jobs.price_request_finish()::text$q$), '1', 'selesai menutup yang diklaim');
select is(tests.worker_val(null, $q$select jobs.price_request_pending()::text$q$), 'false', 'tanpa permintaan tertunda: pending false');
select is(tests.worker_val(null, $q$select count(*) from jobs.price_request_claim()$q$), '0', 'tanpa permintaan tertunda: klaim kosong');
select is(pg_temp.ingest('2026-03-16', '[{"ticker": "TLKM", "close": 3300}]', true, 'claimed')::jsonb ->> 'ok', '0',
  'claimed tanpa klaim aktif tidak menulis apa pun');

-- Batas waktu dan jam tutup
select tests.clock_at('2026-03-17 10:16+07');
select is(pg_temp.req(tests.n(), :'np')::jsonb ->> 'status', 'queued', 'sesudah 15 menit boleh meminta lagi');
select is(tests.web_val(tests.n(), format($q$select pending::text from api.price_refresh_status(%L)$q$, :'np')), 'true',
  'permintaan baru kembali tertunda');
select tests.clock_at('2026-03-14 10:00+07');
select is(pg_temp.req(tests.n(), :'np')::jsonb ->> 'status', 'market_closed', 'Sabtu: market_closed');
select tests.clock_at('2026-03-18 10:00+07');
select is(pg_temp.req(tests.n(), :'np')::jsonb ->> 'status', 'market_closed', 'cuti bersama di app.holidays: market_closed');

-- Hak
select throws_ok($$select tests.web_val(tests.n(), 'select count(*) from jobs.price_request_claim()')$$, '42501', null,
  'web tidak bisa mengklaim permintaan');
select throws_ok($$select tests.api_val(tests.n(), 'select jobs.price_request_finish()')$$, '42501', null,
  'api tidak bisa menutup permintaan');
select throws_ok($$select tests.web_val(tests.n(), $q$select jobs.price_ingest('2026-03-17', '[]', true, 'all')$q$)$$, '42501', null,
  'web tidak bisa memanggil price_ingest baru');

select * from finish();
rollback;
