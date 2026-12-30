-- Smart Import CSV (Issue #136, migrasi 0169):
-- 1. Skema, RLS ENABLE + FORCE, hak peran (web baca sendiri/ruang, api tulis lewat fungsi, auditor baca).
-- 2. Saldo awal Rp1.000.000 + debit Rp25.000 + kredit Rp100.000 => Rp1.075.000.
-- 3. Idempotensi stabil (client_id sama) & pencegahan duplikat berkas identik (file_hash sama) => saldo tetap Rp1.075.000.
-- 4. Transfer antar-dompet dalam impor memakai api.create_transfer (bukan pengeluaran+pemasukan ganda).
-- 5. Kegagalan di tengah kelompok (1 item tidak sah) membatalkan seluruh kelompok secara atomik (0 entri tercipta).
-- 6. Pembatalan kelompok impor (api.void_csv_import) mengembalikan saldo ke Rp1.000.000; impor ulang sesudah
--    batal butuh konfirmasi (p_allow_reimport_voided = true).
-- 7. Entri hasil impor yang sudah diedit memblokir pembatalan massal (DK409:import_batch_modified).
-- 8. Isolasi ruang Pribadi/Bersama (F tidak bisa melihat/membatalkan batch Pribadi N).
-- ID: B13
begin;
select * from no_plan();
select tests.fixture();
select tests.clock_at('2026-05-15 10:00+07');
select tests.space_id(tests.n(), 'personal') as np, tests.space_id(tests.f(), 'personal') as fp,
       tests.space_id(tests.n(), 'shared') as sh \gset

create function pg_temp.raw_err(p_stmt text) returns text
language plpgsql as $$
declare
  v_state text; v_msg text; v_det text;
begin
  execute p_stmt;
  return 'ok';
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text, v_det = pg_exception_detail;
  return v_state || ':' || v_msg || ':' || coalesce(v_det, '');
end $$;
create function pg_temp.err(p_uid uuid, p_sql text) returns text
language sql as $$ select pg_temp.raw_err(format('select tests.web_val(%L, %L)', p_uid, p_sql)) $$;
create function pg_temp.call(p_uid uuid, p_sql text) returns jsonb
language sql as $$ select tests.web_val(p_uid, p_sql)::jsonb $$;
create function pg_temp.cat(p_space uuid, p_type text) returns uuid
language sql as $$
  select tests.owner_val(null, format(
    $q$select id from app.categories where space_id = %L and type = %L::app.category_type and archived_at is null order by name limit 1$q$,
    p_space, p_type))::uuid
$$;
create function pg_temp.bal(p_acc uuid) returns bigint
language sql as $$
  select tests.owner_val(null, format($q$select coalesce(sum(l.amount), 0) from app.entry_lines l join app.entries e on e.id = l.entry_id where l.account_id = %L and e.voided_at is null$q$, p_acc))::bigint
$$;

select tests.account(tests.n(), :'np', 'BCA Utama', 'operasional', 1000000, '2026-05-01') as bca,
       tests.account(tests.n(), :'np', 'Tabungan', 'tabungan', 500000, '2026-05-01') as tab,
       tests.account(tests.f(), :'fp', 'BCA F', 'operasional', 1000000, '2026-05-01') as fbca \gset
select pg_temp.cat(:'np', 'expense') as c_exp, pg_temp.cat(:'np', 'income') as c_inc \gset

-- ===== 1. Skema, RLS, dan hak =====
select set_eq($$
  select c.relname::text from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'app' and c.relname in ('import_batches', 'import_batch_items')
    and c.relkind = 'r' and c.relrowsecurity and c.relforcerowsecurity $$,
  array['import_batches', 'import_batch_items'],
  'tabel impor CSV ber-RLS ENABLE + FORCE');

select throws_ok($$select tests.web_val(tests.n(), 'insert into app.import_batches (space_id, account_id, created_by, client_id, file_hash, source_format, row_count) values (gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), repeat(''a'', 64), ''synthetic'', 1)')$$,
  '42501', null, 'web tidak boleh insert langsung ke app.import_batches');

-- ===== 2. Uji saldo wajib: Rp1.000.000 - Rp25.000 + Rp100.000 = Rp1.075.000 =====
select gen_random_uuid() as cid1, repeat('a', 64) as h1 \gset
select pg_temp.call(tests.n(), format(
  $q$select api.commit_csv_import(%L::uuid, %L::uuid, %L::uuid, %L, 'synthetic', %L::jsonb, false)$q$,
  :'cid1', :'np', :'bca', :'h1',
  jsonb_build_array(
    jsonb_build_object('row_number', 2, 'kind', 'expense', 'amount', 25000, 'occurred_on', '2026-05-10', 'category_id', :'c_exp', 'description', 'Kopi Fiktif'),
    jsonb_build_object('row_number', 3, 'kind', 'income',  'amount', 100000, 'occurred_on', '2026-05-11', 'category_id', :'c_inc', 'description', 'Bonus Fiktif')
  )::text
)) as res1 \gset

select is((:'res1'::jsonb ->> 'status'), 'committed', 'impor pertama committed');
select is((:'res1'::jsonb ->> 'created_count')::int, 2, '2 entri dibuat');
select is((:'res1'::jsonb ->> 'total_debit')::bigint, 25000::bigint, 'total_debit SQL = 25000');
select is((:'res1'::jsonb ->> 'total_credit')::bigint, 100000::bigint, 'total_credit SQL = 100000');
select is((:'res1'::jsonb ->> 'replayed')::boolean, false, 'bukan replay');
select is(pg_temp.bal(:'bca'), 1075000::bigint, 'saldo akhir BCA = Rp1.075.000');

-- ===== 3. Idempotensi stabil (client_id sama) & pencegahan duplikat berkas identik =====
select pg_temp.call(tests.n(), format(
  $q$select api.commit_csv_import(%L::uuid, %L::uuid, %L::uuid, %L, 'synthetic', %L::jsonb, false)$q$,
  :'cid1', :'np', :'bca', :'h1',
  jsonb_build_array(
    jsonb_build_object('row_number', 2, 'kind', 'expense', 'amount', 25000, 'occurred_on', '2026-05-10', 'category_id', :'c_exp', 'description', 'Kopi Fiktif'),
    jsonb_build_object('row_number', 3, 'kind', 'income',  'amount', 100000, 'occurred_on', '2026-05-11', 'category_id', :'c_inc', 'description', 'Bonus Fiktif')
  )::text
)) as res1_replay \gset
select is((:'res1_replay'::jsonb ->> 'replayed')::boolean, true, 'retry client_id sama = replayed true');
select is((:'res1_replay'::jsonb ->> 'batch_id'), (:'res1'::jsonb ->> 'batch_id'), 'batch_id sama');
select is(pg_temp.bal(:'bca'), 1075000::bigint, 'saldo tetap Rp1.075.000 saat retry');

-- Berkas identik (file_hash sama, client_id baru) ke ruang & dompet sama ditolak DK409
select is(pg_temp.err(tests.n(), format(
  $q$select api.commit_csv_import(gen_random_uuid(), %L::uuid, %L::uuid, %L, 'synthetic', %L::jsonb, false)$q$,
  :'np', :'bca', :'h1',
  jsonb_build_array(
    jsonb_build_object('row_number', 2, 'kind', 'expense', 'amount', 25000, 'occurred_on', '2026-05-10', 'category_id', :'c_exp', 'description', 'Kopi Fiktif')
  )::text
)), 'DK409:import_file_duplicate:', 'berkas identik aktif ditolak DK409');
select is(pg_temp.bal(:'bca'), 1075000::bigint, 'saldo tetap Rp1.075.000 setelah penolakan berkas ganda');

-- ===== 4. Isolasi ruang: F tidak bisa melihat atau membatalkan batch Pribadi N =====
select (:'res1'::jsonb ->> 'batch_id')::uuid as b1 \gset
select is(pg_temp.err(tests.f(), format('select api.void_csv_import(%L::uuid)', :'b1')),
  'DK404:not_found:', 'F ditolak membatalkan batch Pribadi N');
select is(pg_temp.err(tests.f(), format('select * from api.list_csv_imports(%L::uuid)', :'np')),
  'DK404:space_not_found:', 'F ditolak membaca daftar impor Pribadi N');

-- ===== 5. Pembatalan kelompok & impor ulang dengan konfirmasi =====
select pg_temp.call(tests.n(), format('select api.void_csv_import(%L::uuid)', :'b1')) as v1 \gset
select is((:'v1'::jsonb ->> 'status'), 'voided', 'batch dibatalkan');
select is((:'v1'::jsonb ->> 'voided_count')::int, 2, '2 entri dibatalkan lewat api.void_entry');
select is(pg_temp.bal(:'bca'), 1000000::bigint, 'saldo kembali persis Rp1.000.000 setelah pembatalan');

-- Impor ulang berkas yang sudah dibatalkan tanpa konfirmasi ditolak DK409:import_previously_voided
select is(pg_temp.err(tests.n(), format(
  $q$select api.commit_csv_import(gen_random_uuid(), %L::uuid, %L::uuid, %L, 'synthetic', %L::jsonb, false)$q$,
  :'np', :'bca', :'h1',
  jsonb_build_array(
    jsonb_build_object('row_number', 2, 'kind', 'expense', 'amount', 25000, 'occurred_on', '2026-05-10', 'category_id', :'c_exp', 'description', 'Kopi Fiktif')
  )::text
)), 'DK409:import_previously_voided:', 'impor ulang berkas yang pernah dibatalkan wajib konfirmasi eksplisit');

-- Dengan p_allow_reimport_voided = true: berhasil!
select pg_temp.call(tests.n(), format(
  $q$select api.commit_csv_import(gen_random_uuid(), %L::uuid, %L::uuid, %L, 'synthetic', %L::jsonb, true)$q$,
  :'np', :'bca', :'h1',
  jsonb_build_array(
    jsonb_build_object('row_number', 2, 'kind', 'expense', 'amount', 25000, 'occurred_on', '2026-05-10', 'category_id', :'c_exp', 'description', 'Kopi Fiktif')
  )::text
)) as res2 \gset
select is((:'res2'::jsonb ->> 'status'), 'committed', 'impor ulang dengan konfirmasi berhasil');
select is(pg_temp.bal(:'bca'), 975000::bigint, 'saldo BCA menjadi Rp975.000');

-- ===== 6. Entri sudah diedit memblokir pembatalan massal (Keputusan #5) =====
select (:'res2'::jsonb ->> 'batch_id')::uuid as b2 \gset
select tests.owner_val(null, format('select entry_id from app.import_batch_items where batch_id = %L limit 1', :'b2')) as e_mod \gset
select pg_temp.call(tests.n(), format(
  $q$select api.update_entry(p_client_id => gen_random_uuid(), p_entry_id => %L::uuid, p_expected_version => 1, p_account_id => %L::uuid, p_amount => 26000::bigint, p_category_id => %L::uuid, p_occurred_on => '2026-05-10'::date, p_description => 'Kopi Diedit', p_reimbursable => false)$q$,
  :'e_mod', :'bca', :'c_exp'));
select is(pg_temp.err(tests.n(), format('select api.void_csv_import(%L::uuid)', :'b2')),
  'DK409:import_batch_modified:', 'pembatalan massal diblokir bila ada transaksi hasil impor yang sudah diedit');

-- ===== 7. Transfer antar-dompet & atomisitas (1 baris gagal = seluruh kelompok batal) =====
select pg_temp.call(tests.n(), format(
  $q$select api.commit_csv_import(gen_random_uuid(), %L::uuid, %L::uuid, %L, 'synthetic', %L::jsonb, false)$q$,
  :'np', :'bca', repeat('b', 64),
  jsonb_build_array(
    jsonb_build_object('row_number', 2, 'kind', 'transfer', 'direction', 'out', 'counter_account_id', :'tab', 'amount', 100000, 'occurred_on', '2026-05-12', 'description', 'Pindah ke Tabungan')
  )::text
)) as res_trf \gset
select is(pg_temp.bal(:'bca'), 874000::bigint, 'transfer keluar mengurangi BCA Rp100.000');
select is(pg_temp.bal(:'tab'), 600000::bigint, 'transfer masuk menambah Tabungan Rp100.000');

-- Atomisitas: baris 1 sah + baris 2 kategori tidak ada -> seluruh kelompok gagal, saldo tidak berubah
select is(pg_temp.err(tests.n(), format(
  $q$select api.commit_csv_import(gen_random_uuid(), %L::uuid, %L::uuid, %L, 'synthetic', %L::jsonb, false)$q$,
  :'np', :'bca', repeat('c', 64),
  jsonb_build_array(
    jsonb_build_object('row_number', 2, 'kind', 'expense', 'amount', 10000, 'occurred_on', '2026-05-13', 'category_id', :'c_exp', 'description', 'Sah'),
    jsonb_build_object('row_number', 3, 'kind', 'expense', 'amount', 10000, 'occurred_on', '2026-05-13', 'category_id', gen_random_uuid(), 'description', 'Kategori Palsu')
  )::text
)), 'DK404:category_not_found:', 'kegagalan di baris ke-2 menggagalkan seluruh transaksi');
select is(pg_temp.bal(:'bca'), 874000::bigint, 'saldo BCA utuh Rp874.000 (0 entri setengah jadi)');

select * from finish();
rollback;
