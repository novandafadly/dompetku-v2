-- BUG-06 (0162): batas laju per pengguna di DB. api.rate_limit_consume (jendela bergeser, atomik,
-- penolakan tidak dihitung), api.rate_limit_release, isolasi antar pengguna dan antar bucket,
-- bucket asing = DK400, tanpa sesi = DK401, RLS milik sendiri.
-- ID: B13
begin;
select plan(14);
select tests.fixture();
select tests.clock_at('2027-04-10 10:00+07');

create function pg_temp.err(p_uid uuid, p_sql text) returns text
language plpgsql as $$
declare
  v_state text;
  v_msg   text;
  v_det   text;
begin
  perform tests.web_val(p_uid, p_sql);
  return 'ok';
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text, v_det = pg_exception_detail;
  return v_state || ':' || v_msg || ':' || coalesce(v_det, '');
end $$;
create function pg_temp.hit(p_uid uuid, p_bucket text) returns text
language sql as $$ select tests.web_val(p_uid, format($q$select api.rate_limit_consume(%L)$q$, p_bucket)) $$;
create function pg_temp.hits(p_uid uuid, p_n int, p_bucket text) returns text
language sql as $$ select string_agg(pg_temp.hit(p_uid, p_bucket), ',') from generate_series(1, p_n) $$;

select is((select string_agg(p.proname || ' ' || p.prosecdef || ' ' || p.proowner::regrole, ',' order by p.proname)
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'api' and p.proname like 'rate_limit%'),
  'rate_limit_consume true dompetku_api,rate_limit_release true dompetku_api',
  'dua fungsi DEFINER milik api');

select is(pg_temp.err(null, $$select api.rate_limit_consume('export')$$), 'DK401:unauthenticated:', 'tanpa sesi = DK401');
select is(pg_temp.err(tests.n(), $$select api.rate_limit_consume('lain')$$), 'DK400:invalid_argument:bucket', 'bucket asing = DK400');
select is(pg_temp.err(tests.n(), $$select api.rate_limit_release('lain')$$), 'DK400:invalid_argument:bucket', 'release bucket asing = DK400');

-- 10 pertama diizinkan, ke-11 ditolak; penolakan tidak dihitung.
select is(pg_temp.hits(tests.n(), 10, 'export'), 'true,true,true,true,true,true,true,true,true,true', 'export: 10 hit pertama diizinkan');
select is(pg_temp.hit(tests.n(), 'export'), 'false', 'export: ke-11 ditolak');
select is(pg_temp.hit(tests.n(), 'export'), 'false', 'export: tetap ditolak (penolakan tidak dihitung)');
select is(tests.owner_val(null, format($q$select count(*) from app.rate_hits where user_id = %L and bucket = 'export'$q$, tests.n())), '10',
  'hanya 10 baris tersimpan');

-- Isolasi: pengguna lain dan bucket lain punya jatah sendiri.
select is(pg_temp.hit(tests.f(), 'export'), 'true', 'pengguna lain: jatah sendiri');
select is(pg_temp.hit(tests.n(), 'receipt_upload'), 'true', 'bucket lain: jatah sendiri');

-- Release mengembalikan satu jatah.
select is(pg_temp.err(tests.n(), $$select api.rate_limit_release('export')$$), 'ok', 'release berjalan');
select is(pg_temp.hit(tests.n(), 'export'), 'true', 'release membuka satu jatah, hit berikutnya diizinkan lagi');
select is(pg_temp.hit(tests.n(), 'export'), 'false', 'lalu penuh lagi');

-- Jendela bergeser: lewat satu jam jatah pulih.
select tests.clock_at('2027-04-10 11:00:01+07');
select is(pg_temp.hit(tests.n(), 'export'), 'true', 'sesudah satu jam jatah pulih');

select * from finish();
rollback;
