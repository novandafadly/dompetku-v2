-- Kas Terpisah (0153; docs/design/kas-terpisah-bingkai.md): talangan terikat ke kas
-- (api.set_talangan_kas), pelunasan dari kas = satu entri reimburse atomik dengan kaki counter di
-- kas, api.kas_overview (saldo dan piutang per kas), api.open_reimbursables + kas_account_id,
-- pembersihan kas saat talangan dimatikan, isolasi. Σ pemasukan/pengeluaran Laporan tidak berubah.
-- Semua lewat api.* sebagai role web; jam dipatok 2026-03-20 WIB.
-- ID: B10, I6
begin;
select plan(31);
select tests.fixture();
select tests.clock_at('2026-03-20 10:00+07');

select tests.space_id(tests.n(), 'personal') as np, tests.space_id(tests.f(), 'personal') as fp,
       tests.space_id(tests.n(), 'shared') as sh \gset

select tests.account(tests.n(), :'np', 'BCA', 'operasional', 2000000, '2026-01-01') as bca,
       tests.account(tests.n(), :'np', 'Dana', 'operasional', 0, '2026-01-01') as dana,
       tests.account(tests.n(), :'np', 'Kantor', 'kantor', 1000000, '2026-01-01') as kas1,
       tests.account(tests.n(), :'np', 'Arisan', 'kantor', 50000, '2026-01-01') as kas2,
       tests.account(tests.n(), :'sh', 'Kas Rumah', 'operasional', 300000, '2026-01-01') as rumah,
       tests.account(tests.f(), :'fp', 'BCA Farida', 'operasional', 400000, '2026-01-01') as fbca \gset

create function pg_temp.call(p_uid uuid, p_sql text) returns jsonb
language sql as $$ select tests.web_val(p_uid, p_sql)::jsonb $$;
create function pg_temp.talangan(p_uid uuid, p_acc uuid, p_amount bigint, p_on date default null) returns uuid
language sql as $$
  select tests.web_val(p_uid, format(
    $q$select api.create_entry(gen_random_uuid(), (select space_id from app.accounts where id = %L),
         %L, 'expense', %s, null, %L::date, null, true) ->> 'entry_id'$q$,
    p_acc, p_acc, p_amount, p_on))::uuid
$$;
create function pg_temp.setkas(p_uid uuid, p_entry uuid, p_kas uuid) returns jsonb
language sql as $$
  select tests.web_val(p_uid, format($q$select api.set_talangan_kas(gen_random_uuid(), %L, %L)$q$,
    p_entry, p_kas))::jsonb
$$;
-- create_reimbursement dari kas (argumen ke-7).
create function pg_temp.reimb(p_uid uuid, p_entry uuid, p_acc uuid, p_amount bigint, p_kas uuid) returns jsonb
language sql as $$
  select tests.web_val(p_uid, format(
    $q$select api.create_reimbursement(gen_random_uuid(), %L, %L, %s, null, null, %L)$q$,
    p_entry, p_acc, p_amount, p_kas))::jsonb
$$;
create function pg_temp.pengeluaran(p_space uuid) returns text
language sql as $$
  select tests.web_val(tests.n(), format(
    $q$select pengeluaran || '/' || pemasukan from api.month_summary(%L, '2026-03-01')$q$, p_space))
$$;
create function pg_temp.overview(p_space uuid, p_uid uuid default tests.n()) returns text
language sql as $$
  select tests.web_val(p_uid, format(
    $q$select coalesce(string_agg(name || ':' || balance || ':' || owed || ':' || open_count, ',' order by name), '-')
       from api.kas_overview(%L)$q$, p_space))
$$;

select pg_temp.talangan(tests.n(), :'bca', 200000, '2026-03-12') as t1 \gset
select pg_temp.talangan(tests.n(), :'bca', 30000, '2026-03-13') as t2 \gset
select pg_temp.call(tests.n(), format($$select api.create_entry(gen_random_uuid(), %L, %L, 'expense', 5000)$$,
  :'np', :'bca')) ->> 'entry_id' as biasa \gset

-- ===== Tandai talangan ke kas =====
select is(tests.owner_val(null, format('select kas_account_id::text from app.entries where id = %L', :'t1')), null,
  'talangan baru: kas belum ditentukan');
select pg_temp.setkas(tests.n(), :'t1', :'kas1') as s1 \gset
select is((:'s1'::jsonb) ->> 'version', '2', 'set_talangan_kas menaikkan versi entri');
select is(tests.owner_val(null, format('select kas_account_id::text from app.entries where id = %L', :'t1')),
  :'kas1', 'kas_account_id tersimpan');
select is(tests.owner_val(null, format($$select string_agg(op || ':' || version, ',' order by version)
  from app.entry_history where entry_id = %L$$, :'t1')), 'create:1,update:2', 'set_talangan_kas menulis riwayat update');
select is(tests.web_val(tests.n(), format($$select kas_account_id::text from api.open_reimbursables(%L) where entry_id = %L$$,
  :'np', :'t1')), :'kas1', 'open_reimbursables memuat kas_account_id');
select throws_ok(format($$select pg_temp.setkas(tests.n(), %L, %L)$$, :'t2', :'bca'),
  'DK422', 'not_kas', 'dompet bukan kas ditolak');
select throws_ok(format($$select pg_temp.setkas(tests.n(), %L, %L)$$, :'biasa', :'kas1'),
  'DK422', 'not_reimbursable', 'pengeluaran biasa (bukan talangan) tidak bisa diikat ke kas');
select throws_ok(format($$select pg_temp.setkas(tests.f(), %L, %L)$$, :'t2', :'kas1'),
  'DK404', 'entry_not_found', 'anggota lain tidak bisa mengikat talangan orang lain');
select is((pg_temp.setkas(tests.n(), :'t1', null)) ->> 'version', '3', 'kas dilepas (NULL)');
select pg_temp.setkas(tests.n(), :'t1', :'kas1');

-- ===== Pelunasan dari kas =====
select pg_temp.pengeluaran(:'np') as before_sum \gset
select pg_temp.reimb(tests.n(), :'t1', :'dana', 120000, :'kas1') as r1 \gset
select is((:'r1'::jsonb) ->> 'remaining', '80000', 'pelunasan dari kas: remaining = 80000');
select is(tests.owner_val(null, format($$select string_agg(role || '=' || amount || '@' || account_id, ',' order by role::text desc)
  from app.entry_lines where entry_id = %L$$, (:'r1'::jsonb) ->> 'entry_id')),
  'main=120000@' || :'dana' || ',counter=-120000@' || :'kas1', 'kaki main +di tujuan, kaki counter -di kas');
select is(tests.balance(:'kas1'), 880000::bigint, 'saldo kas berkurang');
select is(tests.balance(:'dana'), 120000::bigint, 'saldo dompet tujuan bertambah');
select is(pg_temp.pengeluaran(:'np'), :'before_sum', 'pelunasan dari kas tidak mengubah pengeluaran/pemasukan Pribadi');
select is(tests.web_val(tests.n(), format($$select string_agg(report_class || ':' || inflow || '/' || outflow, ',' order by report_class)
  from api.period_summary(%L, '2026-03-01', '2026-03-31') where report_class in ('x_reimburse', 'x_kantor')$$, :'np')),
  'x_kantor:0/120000,x_reimburse:120000/0', 'kelas laporan: main x_reimburse, counter x_kantor');
select is(pg_temp.overview(:'np'), 'Arisan:50000:0:0,Kantor:880000:80000:1', 'kas_overview: saldo dan piutang per kas');

-- Penolakan.
select throws_ok(format($$select pg_temp.reimb(tests.n(), %L, %L, 1, %L)$$, :'t1', :'dana', :'bca'),
  'DK422', 'not_kas', 'sumber pelunasan bukan kas ditolak');
select throws_ok(format($$select pg_temp.reimb(tests.n(), %L, %L, 1, %L)$$, :'t1', :'kas2', :'kas1'),
  'DK422', 'kas_to_kas', 'tujuan berupa kas ditolak');
select throws_ok(format($$select pg_temp.reimb(tests.n(), %L, %L, 1, %L)$$, :'t1', :'dana', :'kas2'),
  'DK422', 'kas_mismatch', 'talangan terikat kas1 tidak boleh dilunasi dari kas2');
select throws_ok(format($$select pg_temp.reimb(tests.n(), %L, %L, 1, %L)$$, :'t2', :'rumah', :'kas1'),
  'DK422', 'space_mismatch', 'dompet tujuan beda ruang ditolak');
select pg_temp.setkas(tests.n(), :'t2', :'kas2');
select pg_temp.reimb(tests.n(), :'t2', :'dana', 30000, :'kas2') as r2 \gset
select is(tests.balance(:'kas2'), 20000::bigint, 'kas2 turun 30000');
select pg_temp.talangan(tests.n(), :'bca', 25000, '2026-03-14') as t3 \gset
select pg_temp.setkas(tests.n(), :'t3', :'kas2');
select throws_ok(format($$select pg_temp.reimb(tests.n(), %L, %L, 25000, %L)$$, :'t3', :'dana', :'kas2'),
  'DK422', 'saldo_negatif', 'pelunasan melebihi saldo kas ditolak (20000 < 25000)');

-- Lepas/ganti kas ditolak selama ada pelunasan hidup dari kas lain.
select throws_ok(format($$select pg_temp.setkas(tests.n(), %L, %L)$$, :'t1', :'kas2'),
  'DK422', 'kas_in_use', 'ganti kas ditolak: ada pelunasan hidup dari kas1');
select throws_ok(format($$select pg_temp.setkas(tests.n(), %L, null)$$, :'t1'),
  'DK422', 'kas_in_use', 'lepas kas ditolak: ada pelunasan hidup dari kas1');

-- ===== Batalkan / pulihkan pelunasan =====
select tests.web_val(tests.n(), format($$select api.void_entry(gen_random_uuid(), %L, 1)$$,
  (:'r1'::jsonb) ->> 'entry_id'));
select is(tests.balance(:'kas1'), 1000000::bigint, 'void pelunasan: saldo kas kembali');
select is(tests.balance(:'dana'), 30000::bigint, 'void pelunasan: saldo tujuan kembali (tersisa pelunasan kas2)');
select is(pg_temp.overview(:'np'), 'Arisan:20000:25000:1,Kantor:1000000:200000:1',
  'kas_overview sesudah void: piutang kas1 kembali penuh');
select tests.web_val(tests.n(), format($$select api.restore_entry(gen_random_uuid(), %L, 2)$$,
  (:'r1'::jsonb) ->> 'entry_id'));
select is(tests.balance(:'kas1'), 880000::bigint, 'pulihkan pelunasan: saldo kas berkurang lagi');

-- ===== Talangan dimatikan membersihkan kas; isolasi =====
select tests.web_val(tests.n(), format($$select api.update_entry(gen_random_uuid(), %L, 2, %L, 25000, null, null, null, false)$$,
  :'t3', :'bca'));
select is(tests.owner_val(null, format('select coalesce(kas_account_id::text, ''-'') from app.entries where id = %L', :'t3')),
  '-', 'talangan dimatikan: kas_account_id dibersihkan trigger');
select is(pg_temp.overview(:'fp', tests.f()), '-', 'Farida tidak punya Kas Terpisah');
select throws_ok(format($$select pg_temp.overview(%L, tests.f())$$, :'np'),
  'DK404', 'space_not_found', 'ikhtisar kas ruang orang lain ditolak');

select * from finish();
rollback;
