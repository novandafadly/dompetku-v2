-- Perbaikan review #156 (migrasi 0169): riwayat sebelum tanggal buka dompet ikut masuk dengan saldo awal
-- dihitung mundur (dan kembali saat dibatalkan), sisi lawan transfer yang sudah tercatat tidak digandakan,
-- saldo minus dan tanggal tidak sah disebut barisnya, purge_space_rows = versi 0168 + dua tabel impor.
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

select tests.account(tests.n(), :'np', 'Dompet Lama', 'operasional', 500000, '2026-05-01') as w1,
       tests.account(tests.n(), :'np', 'Dompet Kecil', 'operasional', 100000, '2026-05-01') as w2,
       tests.account(tests.n(), :'np', 'Dompet Nol', 'operasional', 0, '2026-05-01') as w3,
       tests.account(tests.n(), :'np', 'Dompet Pas', 'operasional', 50000, '2026-05-01') as w4,
       tests.account(tests.n(), :'np', 'Dompet Utama', 'operasional', 500000, '2026-05-01') as wa,
       tests.account(tests.n(), :'np', 'Dompet Lawan', 'operasional', 500000, '2026-05-01') as wb \gset
select pg_temp.cat(:'np', 'expense') as c_exp, pg_temp.cat(:'np', 'income') as c_inc \gset

create function pg_temp.opened(p_acc uuid) returns text
language sql as $$ select tests.owner_val(null, format('select opened_on::text from app.accounts where id = %L', p_acc)) $$;
create function pg_temp.opening(p_acc uuid) returns bigint
language sql as $$
  select coalesce(tests.owner_val(null, format($q$select sum(l.amount) from app.entries e join app.entry_lines l on l.entry_id = e.id
    where e.kind = 'opening_balance' and e.voided_at is null and l.account_id = %L$q$, p_acc))::bigint, 0)
$$;
create function pg_temp.item(p_rn int, p_kind text, p_amount bigint, p_on text, p_cat uuid default null,
                             p_dir text default null, p_counter uuid default null) returns jsonb
language sql as $$
  select jsonb_build_object('row_number', p_rn, 'kind', p_kind, 'amount', p_amount, 'occurred_on', p_on,
                            'category_id', p_cat, 'description', 'Baris ' || p_rn, 'direction', p_dir,
                            'counter_account_id', p_counter)
$$;
-- ===== 1. Riwayat lama: tanggal buka mundur, saldo awal dihitung mundur, saldo sekarang tetap =====
-- Saldo awal Rp500.000 (1 Mei). Baris lama: +200.000 (10 Apr), -50.000 (20 Apr); baris sejak 1 Mei: -30.000.
select jsonb_build_array(
  pg_temp.item(2, 'income', 200000, '2026-04-10', :'c_inc'),
  pg_temp.item(3, 'expense', 50000, '2026-04-20', :'c_exp'),
  pg_temp.item(4, 'expense', 30000, '2026-05-05', :'c_exp'))::text as items1 \gset
select pg_temp.call(tests.n(), format($q$select api.csv_import_plan(%L::uuid, %L::uuid, %L::jsonb)$q$, :'np', :'w1', :'items1')) as plan1 \gset
select is(:'plan1'::jsonb ->> 'opening_status', 'adjust', 'rencana: tanggal buka dimundurkan');
select is(:'plan1'::jsonb ->> 'opened_on_after', '2026-04-10', 'rencana: tanggal buka baru = baris tertua');
select is((:'plan1'::jsonb ->> 'opening_after')::bigint, 350000::bigint, 'rencana: saldo awal baru = 500.000 - (200.000 - 50.000)');
select is(:'plan1'::jsonb ->> 'opened_on_before', '2026-05-01', 'rencana: tanggal buka lama dilaporkan');
select pg_temp.call(tests.n(), format(
  $q$select api.commit_csv_import(gen_random_uuid(), %L::uuid, %L::uuid, %L, 'synthetic', %L::jsonb, false)$q$,
  :'np', :'w1', repeat('1', 64), :'items1')) as r1 \gset
select is(pg_temp.opened(:'w1'), '2026-04-10', 'dompet dibuka 10 Apr');
select is(pg_temp.opening(:'w1'), 350000::bigint, 'saldo awal 350.000');
select is(pg_temp.bal(:'w1'), 470000::bigint, 'saldo sekarang: hanya baris sejak tanggal buka lama yang mengubah (500.000 - 30.000)');
select pg_temp.call(tests.n(), format('select api.void_csv_import(%L::uuid)', (:'r1'::jsonb ->> 'batch_id'))) as v1 \gset
select is(:'v1'::jsonb ->> 'status', 'voided', 'batal impor berhasil');
select is(pg_temp.opened(:'w1'), '2026-05-01', 'batal: tanggal buka kembali 1 Mei');
select is(pg_temp.opening(:'w1'), 500000::bigint, 'batal: saldo awal kembali 500.000');
select is(pg_temp.bal(:'w1'), 500000::bigint, 'batal: saldo kembali 500.000');

-- ===== 2. Saldo awal akan minus: ditolak dengan alasan, tidak ada yang berubah =====
select jsonb_build_array(pg_temp.item(2, 'income', 300000, '2026-04-10', :'c_inc'))::text as items2 \gset
select pg_temp.call(tests.n(), format($q$select api.csv_import_plan(%L::uuid, %L::uuid, %L::jsonb)$q$, :'np', :'w2', :'items2')) as plan2 \gset
select is(:'plan2'::jsonb ->> 'opening_status', 'negative', 'rencana: saldo awal jadi minus dilaporkan');
select is(pg_temp.err(tests.n(), format(
  $q$select api.commit_csv_import(gen_random_uuid(), %L::uuid, %L::uuid, %L, 'synthetic', %L::jsonb, false)$q$,
  :'np', :'w2', repeat('2', 64), :'items2')), 'DK422:import_opening_negative:', 'simpan ditolak: saldo awal akan minus');
select is(pg_temp.opened(:'w2'), '2026-05-01', 'tanggal buka tidak berubah setelah penolakan');
select is(pg_temp.bal(:'w2'), 100000::bigint, 'saldo tidak berubah setelah penolakan');

-- ===== 3. Dompet tanpa saldo awal: saldo awal dibuat, batal membatalkannya =====
select jsonb_build_array(pg_temp.item(2, 'expense', 40000, '2026-04-20', :'c_exp'))::text as items3 \gset
select pg_temp.call(tests.n(), format(
  $q$select api.commit_csv_import(gen_random_uuid(), %L::uuid, %L::uuid, %L, 'synthetic', %L::jsonb, false)$q$,
  :'np', :'w3', repeat('3', 64), :'items3')) as r3 \gset
select is(pg_temp.opening(:'w3'), 40000::bigint, 'saldo awal dibuat 40.000');
select is(pg_temp.bal(:'w3'), 0::bigint, 'saldo sekarang tetap 0');
select pg_temp.call(tests.n(), format('select api.void_csv_import(%L::uuid)', (:'r3'::jsonb ->> 'batch_id'))) as v3 \gset
select is(pg_temp.opening(:'w3'), 0::bigint, 'batal: saldo awal buatan impor dibatalkan');
select is(pg_temp.opened(:'w3'), '2026-05-01', 'batal: tanggal buka kembali');
select is(pg_temp.bal(:'w3'), 0::bigint, 'batal: saldo 0');

-- ===== 4. Saldo awal jadi nol: entri saldo awal dibatalkan, batal memulihkannya =====
select jsonb_build_array(pg_temp.item(2, 'income', 50000, '2026-04-12', :'c_inc'))::text as items4 \gset
select pg_temp.call(tests.n(), format(
  $q$select api.commit_csv_import(gen_random_uuid(), %L::uuid, %L::uuid, %L, 'synthetic', %L::jsonb, false)$q$,
  :'np', :'w4', repeat('4', 64), :'items4')) as r4 \gset
select is(pg_temp.opening(:'w4'), 0::bigint, 'saldo awal 50.000 dinolkan oleh riwayat +50.000');
select is(pg_temp.bal(:'w4'), 50000::bigint, 'saldo sekarang tetap 50.000');
select pg_temp.call(tests.n(), format('select api.void_csv_import(%L::uuid)', (:'r4'::jsonb ->> 'batch_id'))) as v4 \gset
select is(pg_temp.opening(:'w4'), 50000::bigint, 'batal: saldo awal 50.000 pulih');
select is(pg_temp.bal(:'w4'), 50000::bigint, 'batal: saldo 50.000');

-- ===== 5. Batal ditolak bila catatan lain bergantung pada tanggal buka baru =====
select jsonb_build_array(pg_temp.item(2, 'income', 20000, '2026-04-10', :'c_inc'))::text as items5 \gset
select pg_temp.call(tests.n(), format(
  $q$select api.commit_csv_import(gen_random_uuid(), %L::uuid, %L::uuid, %L, 'synthetic', %L::jsonb, false)$q$,
  :'np', :'w1', repeat('5', 64), :'items5')) as r5 \gset
select pg_temp.call(tests.n(), format(
  $q$select api.create_entry(gen_random_uuid(), %L::uuid, %L::uuid, 'expense', 1000, %L::uuid, '2026-04-15', 'Catatan lain', false, false, null)$q$,
  :'np', :'w1', :'c_exp')) as other \gset
select is(pg_temp.err(tests.n(), format('select api.void_csv_import(%L::uuid)', (:'r5'::jsonb ->> 'batch_id'))),
  'DK409:import_opening_in_use:', 'batal ditolak: ada catatan lain sebelum tanggal buka semula');
select is(pg_temp.opened(:'w1'), '2026-04-10', 'tanggal buka tetap setelah penolakan');

-- ===== 6. Dompet lawan belum dibuka pada tanggal baris =====
select jsonb_build_array(pg_temp.item(2, 'transfer', 10000, '2026-04-10', null, 'out', :'wb'))::text as items6 \gset
select pg_temp.call(tests.n(), format($q$select api.csv_import_plan(%L::uuid, %L::uuid, %L::jsonb)$q$, :'np', :'wa', :'items6')) as plan6 \gset
select is((:'plan6'::jsonb -> 'counter_unopened' ->> 'row_number')::int, 2, 'rencana: baris dengan dompet lawan belum dibuka disebut');
select is(pg_temp.err(tests.n(), format(
  $q$select api.commit_csv_import(gen_random_uuid(), %L::uuid, %L::uuid, %L, 'synthetic', %L::jsonb, false)$q$,
  :'np', :'wa', repeat('6', 64), :'items6')), 'DK422:import_counter_not_open:', 'simpan ditolak: dompet lawan belum dibuka');

-- ===== 7. Sisi lawan transfer sudah tercatat: tidak ada kaki kedua =====
select pg_temp.call(tests.n(), format(
  $q$select api.create_entry(gen_random_uuid(), %L::uuid, %L::uuid, 'income', 50000, %L::uuid, '2026-05-10', 'Terima dari Utama', false, false, null)$q$,
  :'np', :'wb', :'c_inc')) as pre7 \gset
select jsonb_build_array(pg_temp.item(2, 'transfer', 50000, '2026-05-10', null, 'out', :'wb'))::text as items7 \gset
select pg_temp.call(tests.n(), format($q$select api.csv_import_plan(%L::uuid, %L::uuid, %L::jsonb)$q$, :'np', :'wa', :'items7')) as plan7 \gset
select is((:'plan7'::jsonb -> 'collapsed' -> 0 ->> 'row_number')::int, 2, 'rencana: sisi lawan sudah tercatat dikenali');
select is(pg_temp.bal(:'wb'), 550000::bigint, 'sebelum impor: lawan 550.000');
select pg_temp.call(tests.n(), format(
  $q$select api.commit_csv_import(gen_random_uuid(), %L::uuid, %L::uuid, %L, 'synthetic', %L::jsonb, false)$q$,
  :'np', :'wa', repeat('7', 64), :'items7')) as r7 \gset
select is(pg_temp.bal(:'wb'), 550000::bigint, 'sisi lawan tidak digandakan (tetap 550.000, bukan 600.000)');
select is(pg_temp.bal(:'wa'), 450000::bigint, 'dompet ini dikurangi 50.000');
select is(tests.owner_val(null, format($q$select count(*) from app.entries e join app.import_batch_items i on i.entry_id = e.id
  where i.batch_id = %L and e.kind = 'transfer'$q$, (:'r7'::jsonb ->> 'batch_id')))::int, 0, 'tidak ada entri transfer dibuat');

-- Kontrol: tanpa sisi lawan tercatat, transfer tetap dibuat utuh.
select jsonb_build_array(pg_temp.item(2, 'transfer', 70000, '2026-05-11', null, 'out', :'wb'))::text as items7b \gset
select pg_temp.call(tests.n(), format(
  $q$select api.commit_csv_import(gen_random_uuid(), %L::uuid, %L::uuid, %L, 'synthetic', %L::jsonb, false)$q$,
  :'np', :'wa', repeat('8', 64), :'items7b')) as r7b \gset
select is(pg_temp.bal(:'wb'), 620000::bigint, 'kontrol: transfer sungguhan menambah dompet lawan');

-- ===== 8. Saldo minus dan tanggal tidak sah disebut barisnya =====
select jsonb_build_array(
  pg_temp.item(2, 'expense', 60000, '2026-05-12', :'c_exp'),
  pg_temp.item(3, 'expense', 60000, '2026-05-13', :'c_exp'))::text as items8 \gset
select pg_temp.call(tests.n(), format($q$select api.csv_import_plan(%L::uuid, %L::uuid, %L::jsonb)$q$, :'np', :'w2', :'items8')) as plan8 \gset
select is((:'plan8'::jsonb -> 'low' ->> 'row_number')::int, 3, 'rencana: baris yang membuat saldo minus disebut (baris 3)');
select is((:'plan8'::jsonb -> 'low' ->> 'balance')::bigint, -20000::bigint, 'rencana: saldo di baris itu -20.000');
select is(pg_temp.err(tests.n(), format(
  $q$select api.commit_csv_import(gen_random_uuid(), %L::uuid, %L::uuid, %L, 'synthetic', %L::jsonb, false)$q$,
  :'np', :'w2', repeat('9', 64), :'items8')), 'DK422:import_balance_negative:', 'simpan ditolak sebelum menulis apa pun');
select is(pg_temp.bal(:'w2'), 100000::bigint, 'saldo utuh setelah penolakan');
select jsonb_build_array(pg_temp.item(5, 'expense', 1000, '1999-12-31', :'c_exp'))::text as items9 \gset
select pg_temp.call(tests.n(), format($q$select api.csv_import_plan(%L::uuid, %L::uuid, %L::jsonb)$q$, :'np', :'w2', :'items9')) as plan9 \gset
select is((:'plan9'::jsonb ->> 'bad_date_row')::int, 5, 'rencana: tanggal terlalu lama disebut barisnya');
select is(pg_temp.err(tests.n(), format(
  $q$select api.commit_csv_import(gen_random_uuid(), %L::uuid, %L::uuid, %L, 'synthetic', %L::jsonb, false)$q$,
  :'np', :'w2', repeat('a', 64), :'items9')), 'DK422:import_date_invalid:', 'simpan ditolak: tanggal tidak sah');

-- ===== 10. Dua impor yang sama-sama memundurkan tanggal buka: batal berurutan B lalu A =====
select tests.account(tests.n(), :'np', 'Dompet Seri', 'operasional', 1000000, '2026-05-01') as ws,
       tests.account(tests.n(), :'np', 'Dompet Manual', 'operasional', 1000000, '2026-05-01') as wm \gset
select jsonb_build_array(pg_temp.item(2, 'expense', 50000, '2026-04-20', :'c_exp'))::text as ita \gset
select jsonb_build_array(pg_temp.item(2, 'expense', 70000, '2026-04-05', :'c_exp'))::text as itb \gset
select pg_temp.call(tests.n(), format(
  $q$select api.commit_csv_import(gen_random_uuid(), %L::uuid, %L::uuid, %L, 'synthetic', %L::jsonb, false)$q$,
  :'np', :'ws', repeat('d', 64), :'ita')) as ra \gset
select pg_temp.call(tests.n(), format(
  $q$select api.commit_csv_import(gen_random_uuid(), %L::uuid, %L::uuid, %L, 'synthetic', %L::jsonb, false)$q$,
  :'np', :'ws', repeat('e', 64), :'itb')) as rb \gset
select is(pg_temp.opening(:'ws'), 1120000::bigint, 'A lalu B: saldo awal 1.120.000');
select is(pg_temp.opened(:'ws'), '2026-04-05', 'A lalu B: dibuka 5 Apr');
select is(pg_temp.err(tests.n(), format('select api.void_csv_import(%L::uuid)', (:'ra'::jsonb ->> 'batch_id'))),
  'DK409:import_opening_in_use:', 'batal A lebih dulu ditolak selama B masih aktif');
select pg_temp.call(tests.n(), format('select api.void_csv_import(%L::uuid)', (:'rb'::jsonb ->> 'batch_id'))) as vb \gset
select is(pg_temp.opening(:'ws'), 1050000::bigint, 'batal B: kembali seperti sesudah A (1.050.000)');
select is(pg_temp.opened(:'ws'), '2026-04-20', 'batal B: dibuka 20 Apr');
select pg_temp.call(tests.n(), format('select api.void_csv_import(%L::uuid)', (:'ra'::jsonb ->> 'batch_id'))) as va \gset
select is(:'va'::jsonb ->> 'status', 'voided', 'batal A sesudah batal B berhasil');
select is(pg_temp.opening(:'ws'), 1000000::bigint, 'batal A: saldo awal kembali 1.000.000');
select is(pg_temp.opened(:'ws'), '2026-05-01', 'batal A: tanggal buka semula');
select is(pg_temp.bal(:'ws'), 1000000::bigint, 'batal A: saldo 1.000.000');

-- Saldo awal diubah manual sesudah impor: batal tetap ditolak.
select pg_temp.call(tests.n(), format(
  $q$select api.commit_csv_import(gen_random_uuid(), %L::uuid, %L::uuid, %L, 'synthetic', %L::jsonb, false)$q$,
  :'np', :'wm', repeat('f', 64), :'ita')) as rm \gset
select tests.owner_val(null, format($q$select e.id::text from app.entries e join app.entry_lines l on l.entry_id = e.id
  where e.kind = 'opening_balance' and e.voided_at is null and l.account_id = %L$q$, :'wm')) as m_open \gset
select tests.owner_val(null, format($q$select version::text from app.entries where id = %L$q$, :'m_open')) as m_ver \gset
select pg_temp.call(tests.n(), format(
  $q$select api.update_entry(p_client_id => gen_random_uuid(), p_entry_id => %L::uuid, p_expected_version => %s, p_account_id => %L::uuid, p_amount => 1111111::bigint, p_category_id => null, p_occurred_on => '2026-04-20'::date, p_description => null, p_reimbursable => false)$q$,
  :'m_open', :'m_ver', :'wm')) as m_upd \gset
select is(pg_temp.opening(:'wm'), 1111111::bigint, 'saldo awal diubah manual');
select is(pg_temp.err(tests.n(), format('select api.void_csv_import(%L::uuid)', (:'rm'::jsonb ->> 'batch_id'))),
  'DK409:import_opening_in_use:', 'saldo awal diubah manual: batal impor tetap ditolak');


-- ===== 9. purge_space_rows: versi 0168 + dua tabel impor, tanpa to_regclass/execute =====
select tests.owner_val(null, $q$select pg_get_functiondef('private.purge_space_rows(uuid)'::regprocedure)$q$) as purge_def \gset
select ok(:'purge_def' !~ 'to_regclass' and :'purge_def' !~ 'using p_space_id',
  'purge_space_rows tanpa pemeriksaan dinamis to_regclass/execute');
select ok(:'purge_def' ~ 'delete from app.import_batch_items' and :'purge_def' ~ 'delete from app.import_batches'
      and :'purge_def' ~ 'delete from app.reminder_deliveries' and :'purge_def' ~ 'entry_attachments ikut terhapus',
  'purge_space_rows: dua tabel impor + pengingat + komentar 0168 dipertahankan');

select * from finish();
rollback;
