-- Pemetaan anggaran induk dari pratinjau Sakuvo (0166). Gajian 25, sehingga pada
-- 26 November label periode berjalan sudah Desember. Pembaca dan penulis lama tetap berlaku.
-- ID: B2, B13, T17
begin;
select plan(24);
select tests.fixture();
select tests.clock_at('2026-11-26 10:00+07');
select tests.owner_exec(null, 'update app.households set payday_rule = 25');
select tests.space_id(tests.n(), 'shared') as sh, tests.space_id(tests.n(), 'personal') as np \gset

create function pg_temp.cat(p_space uuid, p_name text) returns uuid language sql as $$
  select tests.owner_val(null, format(
    'select id from app.categories where space_id = %L and name = %L and archived_at is null',
    p_space, p_name))::uuid
$$;
select pg_temp.cat(:'sh', 'Belanja Dapur') as induk, pg_temp.cat(:'sh', 'Sayur & Buah') as sub,
       pg_temp.cat(:'sh', 'Makan di Luar') as baru, pg_temp.cat(:'sh', 'Kontribusi Farida') as gaji,
       pg_temp.cat(:'np', 'Transportasi') as pribadi \gset

create function pg_temp.peta(p_id uuid, p_jumlah bigint, p_pos text,
  p_lama bigint default null, p_wajib boolean default null, p_pos_lama text default null,
  p_label date default '2026-12-01') returns text language plpgsql as $$
begin
  perform tests.web_exec(tests.n(), format(
    'select api.set_mapped_budget(%L, %L, %L, %L, %L, %L, %L, %L)',
    tests.space_id(tests.n(), 'shared'), p_id, p_label, p_jumlah, p_pos, p_lama, p_wajib, p_pos_lama));
  return 'ok';
exception when others then
  return sqlstate || ':' || sqlerrm;
end $$;
create function pg_temp.nilai(p_id uuid) returns text language sql as $$
  select tests.web_val(tests.f(), format(
    $q$select amount || ':' || wajib || ':' || coalesce(allocation_group, '-')
       from app.budgets where category_id = %L and month = '2026-12-01'$q$, p_id))
$$;

select is(pg_temp.peta(:'baru', 500000, 'keinginan', p_label => '2026-11-01'),
  'DK409:conflict', 'label kalender yang sudah berlalu ditolak');
select is(pg_temp.peta(:'baru', 0, 'kebutuhan'), 'DK400:invalid_argument', 'nominal nol ditolak');
select is(pg_temp.peta(:'baru', 1, 'tabungan'), 'DK400:invalid_argument', 'tabungan bukan anggaran belanja');
select is(pg_temp.peta(:'baru', 1, null), 'DK400:invalid_argument', 'pos kosong ditolak');
select is(pg_temp.peta(:'pribadi', 1, 'keinginan'), 'DK404:category_not_found', 'kategori lintas ruang ditolak');
select is(pg_temp.peta(:'gaji', 1, 'keinginan'), 'DK404:category_not_found', 'pendapatan ditolak');
select is(pg_temp.peta(:'sub', 1, 'kebutuhan'), 'DK422:category_not_root', 'tidak memetakan rincian');
select is(pg_temp.peta(:'baru', 500000, 'keinginan'), 'ok', 'buat di label berjalan');
select is(pg_temp.nilai(:'baru'), '500000:false:keinginan', 'baris baru tidak wajib dan terbaca pasangan');
-- ctid, bukan hanya xmin, membedakan UPDATE ulang di dalam transaksi tes yang sama.
select tests.web_val(tests.n(), format('select ctid from app.budgets where category_id = %L', :'baru')) as awal \gset
select is(pg_temp.peta(:'baru', 500000, 'keinginan'), 'ok', 'kirim ulang tanpa menulis');
select is(tests.web_val(tests.n(), format('select ctid from app.budgets where category_id = %L', :'baru')),
  :'awal', 'tidak ada versi baris baru');
select is(pg_temp.peta(:'baru', 1, 'keinginan'), 'DK409:conflict', 'tidak menimpa baris yang baru muncul');
select is(pg_temp.peta(:'baru', 1, 'kebutuhan', 400000, false, 'keinginan'),
  'DK409:conflict', 'nominal awal berubah');
select is(pg_temp.peta(:'baru', 1, 'kebutuhan', 500000, true, 'keinginan'),
  'DK409:conflict', 'wajib awal berubah');
select is(pg_temp.peta(:'baru', 1, 'kebutuhan', 500000, false, null),
  'DK409:conflict', 'pos awal berubah');
select is(pg_temp.nilai(:'baru'), '500000:false:keinginan', 'benturan tidak mengubah baris');

select tests.web_exec(tests.f(), format($$select api.set_budget(%L, %L, '2026-12-01', 600000, true)$$,
  :'sh', :'induk'));
select tests.web_exec(tests.f(), format($$select api.set_budget(%L, %L, '2026-12-01', 400000)$$,
  :'sh', :'sub'));
select is(pg_temp.nilai(:'induk'), '600000:true:-', 'fungsi lama membuat anggaran tanpa pos');
select is(pg_temp.peta(:'induk', 300000, 'kebutuhan', 600000, true),
  'DK422:sub_exceeds_parent', 'jumlah rincian tetap menjadi batas bawah');
select is(pg_temp.peta(:'induk', 700000, 'kebutuhan', 600000, true), 'ok', 'memetakan induk lama');
select is(pg_temp.nilai(:'induk'), '700000:true:kebutuhan', 'wajib tetap terjaga');
select is(pg_temp.nilai(:'sub'), '400000:false:-', 'rincian tidak diubah');
select is(tests.web_val(tests.n(), format('select budget_wajib_remaining from api.safe_to_spend(%L)', :'sh')),
  '700000', 'Aman dipakai mencadangkan induk wajib satu kali');
select tests.web_exec(tests.f(), format('select api.archive_category(%L)', :'baru'));
select is(pg_temp.peta(:'baru', 1, 'kebutuhan', 500000, false, 'keinginan'),
  'DK422:category_archived', 'kategori diarsipkan setelah pratinjau');
select is(pg_temp.nilai(:'baru'), '500000:false:keinginan', 'anggaran arsip masih utuh');
select * from finish();
rollback;
