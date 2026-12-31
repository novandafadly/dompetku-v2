-- Tujuan Bersama: porsi setoran per orang (0164, PR 1 dari 4, hanya database).
-- Satu rumus (app.goal_share_calc, dipakai goal_shares, preview_goal_shares, set_goal_shares): setoran bersih =
-- kaki utama space_transfer hidup di dompet tujuan yang dicatat orang itu sejak tanggal mulai; uang bersama = saldo
-- dikurangi setoran bersih kedua orang; porsi rupiah = persen x maks(target - uang bersama, 0), sisa Rp1 ke pemilik ruang.
-- Enam contoh pemilik (juta rupiah; target 24 sampai 20 Agu 2027, periode gajian tanggal 25, tanggal uji 10 Jan 2027):
--   saldo | uang bersama | Raka (Novanda) setor/porsi | Nadia (Farida) setor/porsi
--   1) 60:40, dompet berisi 4: 4 | 4 | 0/12 | 0/8
--   2) Raka setor 1,5 dan Nadia 0,6: 6,1 | 4 | 1,5/12 | 0,6/8; kebutuhan bulan ini (8 periode) Raka 1,5 dan Nadia 1,0
--   3) 1 dari Kas Rumah: 7,1 | 5 | 1,5/11,4 | 0,6/7,6
--   4) Nadia ambil 0,2 ke Pribadi: 6,9 | 5 | 1,5/11,4 | 0,4/7,6
--   5) DP 0,5 dibayar dari dompet itu: 6,4 | 4,5 | 1,5/11,7 | 0,4/7,8
--   6) porsi jadi 50:50: 6,4 | 4,5 | 1,5/9,75 | 0,4/9,75
-- Selain itu: dua jumlah yang harus cocok di setiap langkah, pembulatan (24.000.001 dengan 33:67), tanggal mulai
-- ('goal' dan 'today'), transfer bertanggal mundur, batal dan pulihkan, setoran lebih, ambil lebih besar dari setor,
-- porsi 0%, tujuan tanpa tanggal, kebutuhan pasangan NULL dari server, orang luar dan ruang Pribadi, validasi bagian,
-- versi basi (dua orang menyimpan), riwayat versi tidak ditimpa, update_goal cara lama, berhenti, DQ22, purge akun.
-- Konkurensi: 99_konkurensi.sql. ID: T11, B1, B22, I6
begin;
select plan(151);
select tests.fixture();
select tests.clock_at('2027-01-10 10:00+07');
select tests.owner_exec(null, 'update app.spaces set payday_rule = 25');

select tests.space_id(tests.n(), 'personal') as np, tests.space_id(tests.f(), 'personal') as fp,
       tests.space_id(tests.n(), 'shared') as sh \gset
select tests.account(tests.n(), :'np', 'BCA', 'operasional', 30000000, '2026-12-01') as bca,
       tests.account(tests.n(), :'np', 'Tab Pribadi', 'tabungan', 0, '2026-12-01') as ptab,
       tests.account(tests.f(), :'fp', 'BCA Farida', 'operasional', 10000000, '2026-12-01') as fbca,
       tests.account(tests.n(), :'sh', 'Kas Rumah', 'operasional', 50000000, '2026-12-01') as kas,
       tests.account(tests.n(), :'sh', 'Liburan', 'tabungan', 4000000, '2026-12-01') as lib,
       tests.account(tests.n(), :'sh', 'Gadget', 'tabungan', 0, '2026-12-01') as gad,
       tests.account(tests.n(), :'sh', 'Dana Darurat', 'tabungan', 0, '2026-12-01') as dd,
       tests.account(tests.n(), :'sh', 'Kecil', 'tabungan', 0, '2026-12-01') as kec,
       tests.account(tests.n(), :'sh', 'Tarik', 'tabungan', 500000, '2026-12-01') as tar,
       tests.account(tests.n(), :'sh', 'Seratus', 'tabungan', 0, '2026-12-01') as ser,
       tests.account(tests.n(), :'sh', 'Tanpa Porsi', 'tabungan', 0, '2026-12-01') as tp,
       tests.account(tests.f(), :'fp', 'BCA Farida 2', 'operasional', 20000000, '2026-12-01') as fbca2,
       tests.account(tests.n(), :'sh', 'Baru', 'tabungan', 4000000, '2027-01-05') as bar,
       tests.account(tests.n(), :'sh', 'Hampir', 'tabungan', 0, '2026-12-01') as hmp,
       tests.account(tests.n(), :'sh', 'Setor Sendiri', 'tabungan', 0, '2026-12-01') as sst,
       tests.account(tests.n(), :'sh', 'Tengah', 'tabungan', 0, '2026-12-01') as tgh,
       tests.account(tests.n(), :'sh', 'Tanpa Porsi Dua', 'tabungan', 0, '2026-12-01') as tp2 \gset
select tests.owner_val(null, $q$select '11111111-1111-1111-1111-111111111111'$q$) as nid,
       tests.owner_val(null, $q$select '22222222-2222-2222-2222-222222222222'$q$) as fid,
       tests.owner_val(null, $q$select '33333333-3333-3333-3333-333333333333'$q$) as xid \gset
-- Orang luar = akun terautentikasi tanpa profil dan tanpa ruang.
select tests.raw_exec(format($q$insert into auth."user" (id, name, email, "emailVerified", "createdAt", "updatedAt")
  values (%L, 'U', 'x@example.test', true, now(), now())$q$, tests.x()));

create function pg_temp.call(p_uid uuid, p_sql text) returns jsonb
language sql as $$ select tests.web_val(p_uid, p_sql)::jsonb $$;
create function pg_temp.err(p_uid uuid, p_sql text) returns text
language plpgsql as $$
declare v_s text; v_m text; v_d text;
begin
  perform tests.web_val(p_uid, p_sql);
  return 'ok';
exception when others then
  get stacked diagnostics v_s = returned_sqlstate, v_m = message_text, v_d = pg_exception_detail;
  return v_s || ':' || v_m || ':' || coalesce(v_d, '');
end $$;
create function pg_temp.err_owner(p_sql text) returns text
language plpgsql as $$
declare v_s text; v_m text;
begin
  perform tests.owner_exec(null, p_sql);
  return 'ok';
exception when others then
  get stacked diagnostics v_s = returned_sqlstate, v_m = message_text;
  return v_s || ':' || v_m;
end $$;
create function pg_temp.err_role(p_role text, p_uid uuid, p_sql text) returns text
language plpgsql as $$
declare v_s text;
begin
  if p_role = 'web' then perform tests.web_exec(p_uid, p_sql); else perform tests.api_exec(p_uid, p_sql); end if;
  return 'ok';
exception when others then
  get stacked diagnostics v_s = returned_sqlstate;
  return v_s;
end $$;

-- Bagian porsi: jsonb [{user_id, percent}, ...] untuk Novanda (Raka) dan Farida (Nadia).
create function pg_temp.parts(p_n int, p_f int) returns text
language sql as $$
  select format('[{"user_id": "11111111-1111-1111-1111-111111111111", "percent": %s}, {"user_id": "22222222-2222-2222-2222-222222222222", "percent": %s}]', p_n, p_f)
$$;
create function pg_temp.cg(p_acc uuid, p_name text, p_target bigint, p_on date default null,
                           p_space uuid default :'sh', p_uid uuid default tests.n()) returns uuid
language sql as $$
  select (pg_temp.call(p_uid, format($q$select api.create_goal(gen_random_uuid(), %L, %L, %L, %L::bigint, %L::date)$q$,
    p_space, p_acc, p_name, p_target, p_on)) ->> 'goal_id')::uuid
$$;
create function pg_temp.set_sql(p_goal uuid, p_parts text, p_expected uuid, p_start text default 'goal') returns text
language sql as $$
  select format($q$select api.set_goal_shares(%L, %L::jsonb, %L::uuid, %L)$q$, p_goal, p_parts, p_expected, p_start)
$$;
create function pg_temp.setp(p_uid uuid, p_goal uuid, p_parts text, p_expected uuid, p_start text default 'goal') returns jsonb
language sql as $$ select pg_temp.call(p_uid, pg_temp.set_sql(p_goal, p_parts, p_expected, p_start)) $$;
create function pg_temp.plan_of(p_goal uuid) returns uuid
language sql as $$
  select tests.owner_val(null, format($q$select id from app.goal_share_plans where goal_id = %L and ended_at is null$q$, p_goal))::uuid
$$;
create function pg_temp.nplans(p_goal uuid) returns text
language sql as $$
  select tests.owner_val(null, format($q$select count(*) from app.goal_share_plans where goal_id = %L$q$, p_goal))
$$;
-- Ringkasan: saldo|uang bersama|Novanda setor/porsi|Farida setor/porsi (dilihat oleh p_uid).
create function pg_temp.sh(p_uid uuid, p_goal uuid) returns text
language sql as $$
  select tests.web_val(p_uid, format($q$select min(balance) || '|' || min(shared_money) || '|'
      || string_agg((case user_id when '11111111-1111-1111-1111-111111111111' then 'N ' else 'F ' end)
                    || net_deposit || '/' || share_amount, '|' order by (user_id = '11111111-1111-1111-1111-111111111111') desc)
    from api.goal_shares((select space_id from app.goals where id = %L)) where goal_id = %L$q$, p_goal, p_goal))
$$;
-- Kebutuhan bulan ini: Novanda,Farida ('-' = NULL).
create function pg_temp.need(p_uid uuid, p_goal uuid) returns text
language sql as $$
  select tests.web_val(p_uid, format($q$select string_agg(coalesce(need_this_month::text, '-'), ',' order by (user_id = '11111111-1111-1111-1111-111111111111') desc)
    from api.goal_shares((select space_id from app.goals where id = %L)) where goal_id = %L$q$, p_goal, p_goal))
$$;
-- Dua jumlah yang harus cocok + saldo = view saldo: uang bersama + setoran bersih = saldo; uang bersama + porsi = target
-- (kecuali uang bersama melewati target).
create function pg_temp.inv(p_uid uuid, p_goal uuid) returns boolean
language sql as $$
  select tests.web_val(p_uid, format($q$select (min(shared_money) + sum(net_deposit) = min(balance))
      and (min(shared_money) + sum(share_amount) = min(target_amount) or min(shared_money) > min(target_amount))
      and min(balance) = (select p.balance from app.goal_progress p where p.goal_id = %L)
    from api.goal_shares((select space_id from app.goals where id = %L)) where goal_id = %L$q$, p_goal, p_goal, p_goal))::boolean
$$;
-- Sisa porsi | lebih per orang (Novanda;Farida).
create function pg_temp.rem(p_uid uuid, p_goal uuid) returns text
language sql as $$
  select tests.web_val(p_uid, format($q$select string_agg(remaining_share || '/' || over_amount, ';' order by (user_id = '11111111-1111-1111-1111-111111111111') desc)
    from api.goal_shares((select space_id from app.goals where id = %L)) where goal_id = %L$q$, p_goal, p_goal))
$$;
create function pg_temp.xf(p_uid uuid, p_from uuid, p_to uuid, p_amount bigint, p_on date default null) returns uuid
language sql as $$
  select (pg_temp.call(p_uid, format($q$select api.create_transfer(gen_random_uuid(),
      (select space_id from app.accounts where id = %1$L), %1$L, %2$L, %3$s, 0, %4$L::date)$q$,
    p_from, p_to, p_amount, p_on)) ->> 'entry_id')::uuid
$$;
-- Ekspresi atas baris pemanggil sendiri di api.goal_shares (mis. need_this_month).
create function pg_temp.mine(p_uid uuid, p_goal uuid, p_expr text) returns text
language sql as $$
  select tests.web_val(p_uid, format($q$select coalesce((%s)::text, '-') from api.goal_shares((select space_id from app.goals where id = %L))
    where goal_id = %L and user_id = %L$q$, p_expr, p_goal, p_goal, p_uid))
$$;
create function pg_temp.dq22() returns text
language sql as $$
  select tests.worker_val(null, $q$select violations from jobs.dq_reconcile() where check_id = 'DQ22'$q$)
$$;

-- ===== Struktur dan hak =====
select is(tests.owner_val(null, $$select string_agg(c.relname || ':' || c.relrowsecurity || c.relforcerowsecurity, ',' order by c.relname)
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'app' and c.relname in ('goal_share_plans', 'goal_share_parts')$$),
  'goal_share_parts:truetrue,goal_share_plans:truetrue', 'kedua tabel porsi: RLS ENABLE + FORCE');
select is(tests.owner_val(null, $$select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'api' and p.proname = 'update_goal'$$), '1',
  'hanya ada SATU api.update_goal (tanpa overload ambigu)');
select is(tests.owner_val(null, $$select has_function_privilege('dompetku_web', 'api.update_goal(uuid, text, bigint, date, uuid, int)', 'execute')
    and has_function_privilege('dompetku_api', 'api.update_goal(uuid, text, bigint, date, uuid, int)', 'execute')
    and (select pg_get_userbyid(p.proowner) = 'dompetku_api' from pg_proc p where p.oid = 'api.update_goal(uuid, text, bigint, date, uuid, int)'::regprocedure)$$),
  'true', 'update_goal: EXECUTE web dan api, milik dompetku_api seperti sebelumnya');
select is(pg_temp.err_role('web', tests.n(), $$insert into app.goal_share_plans (space_id, goal_id, starts_on, set_by) values (gen_random_uuid(), gen_random_uuid(), '2027-01-01', gen_random_uuid())$$),
  '42501', 'web tidak bisa menulis porsi (hanya baca)');

-- ===== Contoh 1 sampai 6 (tujuan Liburan, target 24 juta sampai 20 Agu 2027) =====
select pg_temp.cg(:'lib', 'Liburan', 24000000, '2027-08-20') as g1 \gset
select is(pg_temp.err(tests.n(), format($$select * from api.preview_goal_shares(%L, %L::jsonb) where user_id is null$$, :'g1', pg_temp.parts(60, 40))), 'ok',
  'preview_goal_shares berjalan sebelum ada porsi');
select is(tests.web_val(tests.n(), format($$select string_agg(user_id::text || ' ' || share_amount, '|' order by user_id) from api.preview_goal_shares(%L, %L::jsonb)$$, :'g1', pg_temp.parts(60, 40))),
  :'nid' || ' 12000000|' || :'fid' || ' 8000000', 'preview 60:40 = contoh 1 (satu rumus, tanpa menulis)');
select is(pg_temp.nplans(:'g1'), '0', 'preview tidak menulis apa pun');
select pg_temp.setp(tests.n(), :'g1', pg_temp.parts(60, 40), null) ->> 'plan_id' as p1 \gset
select is(pg_temp.sh(tests.n(), :'g1'), '4000000|4000000|N 0/12000000|F 0/8000000', 'contoh 1 (dilihat Novanda): 4 | 4 | 0/12 | 0/8');
select is(pg_temp.sh(tests.f(), :'g1'), pg_temp.sh(tests.n(), :'g1'), 'contoh 1: kedua akun melihat angka total yang sama');
select ok(pg_temp.inv(tests.n(), :'g1'), 'contoh 1: uang bersama + setoran bersih = saldo; uang bersama + porsi = target');

select pg_temp.xf(tests.n(), :'bca', :'lib', 1500000) as xr \gset
select pg_temp.xf(tests.f(), :'fbca', :'lib', 600000);
select is(pg_temp.sh(tests.n(), :'g1'), '6100000|4000000|N 1500000/12000000|F 600000/8000000', 'contoh 2: 6,1 | 4 | 1,5/12 | 0,6/8');
select is(pg_temp.sh(tests.f(), :'g1'), pg_temp.sh(tests.n(), :'g1'), 'contoh 2: kedua akun melihat angka total yang sama');
select ok(pg_temp.inv(tests.n(), :'g1'), 'contoh 2: dua jumlah cocok');
select is(pg_temp.need(tests.n(), :'g1'), '1500000,-', 'contoh 2: kebutuhan bulan ini (8 periode) Novanda 1.500.000; baris Farida NULL dari server');
select is(pg_temp.need(tests.f(), :'g1'), '-,1000000', 'contoh 2: Farida 1.000.000 (sisanya bulan ini 400.000 = 1.000.000 - 600.000); baris Novanda NULL');

select pg_temp.xf(tests.n(), :'kas', :'lib', 1000000);
select is(pg_temp.sh(tests.n(), :'g1'), '7100000|5000000|N 1500000/11400000|F 600000/7600000', 'contoh 3: 1 dari Kas Rumah = uang bersama: 7,1 | 5 | 1,5/11,4 | 0,6/7,6');
select ok(pg_temp.inv(tests.n(), :'g1'), 'contoh 3: dua jumlah cocok');

select pg_temp.xf(tests.f(), :'lib', :'fbca', 200000);
select is(pg_temp.sh(tests.n(), :'g1'), '6900000|5000000|N 1500000/11400000|F 400000/7600000', 'contoh 4: Nadia ambil 0,2: 6,9 | 5 | 1,5/11,4 | 0,4/7,6');
select ok(pg_temp.inv(tests.f(), :'g1'), 'contoh 4: dua jumlah cocok (dilihat Farida)');

select tests.web_val(tests.n(), format($$select api.create_entry(gen_random_uuid(), %L, %L, 'expense', 500000, null, '2027-01-10', 'DP hotel')$$, :'sh', :'lib'));
select is(pg_temp.sh(tests.n(), :'g1'), '6400000|4500000|N 1500000/11700000|F 400000/7800000', 'contoh 5: DP 0,5 dari dompet itu: 6,4 | 4,5 | 1,5/11,7 | 0,4/7,8');
select ok(pg_temp.inv(tests.n(), :'g1'), 'contoh 5: dua jumlah cocok');

select is(pg_temp.setp(tests.f(), :'g1', pg_temp.parts(50, 50), :'p1') ->> 'changed', 'true', 'Farida (anggota lain) boleh mengubah porsi, langsung berlaku');
select is(pg_temp.sh(tests.n(), :'g1'), '6400000|4500000|N 1500000/9750000|F 400000/9750000', 'contoh 6: porsi 50:50: 6,4 | 4,5 | 1,5/9,75 | 0,4/9,75');
select is(pg_temp.sh(tests.f(), :'g1'), pg_temp.sh(tests.n(), :'g1'), 'contoh 6: kedua akun melihat angka total yang sama');
select ok(pg_temp.inv(tests.n(), :'g1'), 'contoh 6: dua jumlah cocok');
select is(pg_temp.rem(tests.n(), :'g1'), '8250000/0;9350000/0', 'sisa porsi = porsi - setoran bersih, tanpa lebih');

-- ===== Riwayat: versi lama tidak ditimpa =====
select is(pg_temp.nplans(:'g1'), '2', 'dua versi porsi tersimpan');
select is(tests.owner_val(null, format($$select p.ended_reason || '|' || (p.ended_by = %L) || '|' || (p.set_by = %L)
    || '|' || (select string_agg(x.percent::text, ',' order by x.user_id) from app.goal_share_parts x where x.plan_id = p.id)
   from app.goal_share_plans p where p.id = %L$$, :'fid', :'nid', :'p1')),
  'replaced|true|true|60,40', 'versi 1: berakhir replaced oleh Farida, dibuat Novanda, porsi 60:40 tetap utuh');
select is(tests.owner_val(null, format($$select (p.starts_on = (select (g.created_at at time zone 'Asia/Jakarta')::date from app.goals g where g.id = %L))
    from app.goal_share_plans p where p.id = %L$$, :'g1', pg_temp.plan_of(:'g1'))),
  'true', 'tanggal mulai versi baru diwarisi dari versi sebelumnya (hari tujuan dibuat)');
select is(tests.web_val(tests.n(), format($$select version_no || '|' || (set_by = %L) from api.goal_shares(%L) where goal_id = %L limit 1$$, :'fid', :'sh', :'g1')),
  '2|true', 'goal_shares: nomor versi 2, pengatur terakhir Farida');
select is(pg_temp.err_owner(format($$update app.goal_share_plans set starts_on = starts_on where id = %L$$, :'p1')),
  'DK422:goal_share_immutable', 'versi yang sudah berakhir tidak bisa diubah');
select is(pg_temp.err_role('api', tests.n(), format($$update app.goal_share_plans set starts_on = '2027-01-01' where id = %L$$, pg_temp.plan_of(:'g1'))),
  '42501', 'api tidak punya hak mengubah kolom isi (hanya ended_*)');
select is(pg_temp.err_role('api', tests.n(), format($$update app.goal_share_parts set percent = 99 where plan_id = %L$$, :'p1')),
  '42501', 'bagian porsi tidak bisa diubah api');
select is(pg_temp.err_role('api', tests.n(), format($$delete from app.goal_share_plans where id = %L$$, :'p1')),
  '42501', 'versi tidak bisa dihapus api');

-- ===== Setor sama, versi basi, idempoten =====
select is(pg_temp.err(tests.n(), pg_temp.set_sql(:'g1', pg_temp.parts(70, 30), :'p1')), 'DK409:goal_shares_changed:',
  'versi basi (membuka versi 1, sudah diganti): DK409');
select is(pg_temp.err(tests.n(), pg_temp.set_sql(:'g1', pg_temp.parts(70, 30), null)), 'DK409:goal_shares_changed:',
  'dikira belum ada porsi padahal sudah ada: DK409');
select is(pg_temp.nplans(:'g1'), '2', 'penolakan versi basi tanpa efek');
select pg_temp.plan_of(:'g1') as p2 \gset
select is(pg_temp.setp(tests.n(), :'g1', pg_temp.parts(50, 50), :'p2') ->> 'changed', 'false', 'simpan porsi yang sama = tanpa versi baru');
select is(pg_temp.nplans(:'g1'), '2', 'tidak ada versi baru untuk porsi yang sama');
select is(pg_temp.err(tests.n(), pg_temp.set_sql(:'g1', pg_temp.parts(70, 30), gen_random_uuid())), 'DK409:goal_shares_changed:',
  'versi tidak dikenal: DK409');
select is(pg_temp.err(tests.n(), format($$select api.stop_goal_shares(%L, %L)$$, :'g1', :'p1')), 'DK409:goal_shares_changed:',
  'berhenti dengan versi basi: DK409');

-- ===== update_goal: cara lama jalan, penanda versi opsional =====
select is(pg_temp.call(tests.n(), format($$select api.update_goal(%L, 'Liburan', 24000000, '2027-08-20')$$, :'g1')) ->> 'status', 'active',
  'update_goal 4 argumen (web lama) tetap jalan');
select is(pg_temp.call(tests.n(), format($$select api.update_goal(%L, 'Liburan Bali', 24000000, '2027-08-20', %L)$$, :'g1', :'p2')) ->> 'status', 'active',
  'update_goal dengan penanda versi yang sama berhasil');
select is(pg_temp.err(tests.n(), format($$select api.update_goal(%L, 'X', 24000000, '2027-08-20', %L)$$, :'g1', :'p1')), 'DK409:goal_shares_changed:',
  'update_goal dengan penanda versi basi: DK409');
select is(tests.owner_val(null, format($$select name from app.goals where id = %L$$, :'g1')), 'Liburan Bali', 'penolakan tidak mengubah nama tujuan');
select is(pg_temp.err(tests.n(), format($$select api.update_goal(%L, 'X', 24000000, null, gen_random_uuid())$$, pg_temp.cg(:'tp', 'Belum Ada Porsi', 5000000))),
  'DK409:goal_shares_changed:', 'penanda versi untuk tujuan yang belum punya porsi: DK409');
select pg_temp.call(tests.n(), format($$select api.update_goal(%L, 'Liburan Bali', 30000000, '2027-08-20')$$, :'g1'));
select is(pg_temp.sh(tests.n(), :'g1'), '6400000|4500000|N 1500000/12750000|F 400000/12750000',
  'target naik jadi 30 juta: porsi mengikuti (50% x (30 - 4,5) = 12,75 juta)');
select ok(pg_temp.inv(tests.n(), :'g1'), 'target diubah: dua jumlah tetap cocok');
select pg_temp.call(tests.n(), format($$select api.update_goal(%L, 'Liburan Bali', 24000000, '2027-08-20')$$, :'g1'));

-- ===== Batal dan pulihkan =====
select pg_temp.call(tests.n(), format($$select api.void_entry(gen_random_uuid(), %L, (select version from app.entries where id = %L))$$, :'xr', :'xr'));
select is(pg_temp.sh(tests.n(), :'g1'), '4900000|4500000|N 0/9750000|F 400000/9750000', 'setoran Raka dibatalkan: tidak dihitung (setoran 0, saldo turun, uang bersama tetap)');
select ok(pg_temp.inv(tests.n(), :'g1'), 'batal: dua jumlah cocok');
select pg_temp.call(tests.n(), format($$select api.restore_entry(gen_random_uuid(), %L, (select version from app.entries where id = %L))$$, :'xr', :'xr'));
select is(pg_temp.sh(tests.n(), :'g1'), '6400000|4500000|N 1500000/9750000|F 400000/9750000', 'dipulihkan: dihitung lagi');

-- ===== Pembulatan Rp1 ke pemilik ruang =====
select pg_temp.cg(:'gad', 'Gadget', 24000001) as g2 \gset
select pg_temp.setp(tests.n(), :'g2', pg_temp.parts(33, 67), null) ->> 'plan_id' as q1 \gset
select is(pg_temp.sh(tests.n(), :'g2'), '0|0|N 0/7920001|F 0/16080000', 'target 24.000.001, 33:67: sisa Rp1 masuk ke pemilik ruang (Novanda)');
select ok(pg_temp.inv(tests.n(), :'g2'), 'pembulatan: uang bersama + porsi = target');
select is(pg_temp.need(tests.n(), :'g2'), '-,-', 'tanpa tanggal target: kebutuhan bulan ini NULL');
select pg_temp.setp(tests.f(), :'g2', pg_temp.parts(67, 33), :'q1');
select is(pg_temp.sh(tests.n(), :'g2'), '0|0|N 0/16080001|F 0/7920000', 'target 24.000.001, 67:33: Rp1 tetap ke pemilik ruang');
select is(pg_temp.sh(tests.f(), :'g2'), pg_temp.sh(tests.n(), :'g2'), 'pembulatan: kedua akun melihat angka sama');

-- ===== Setoran lebih, ambil lebih besar dari setor, porsi 0% =====
select pg_temp.cg(:'kec', 'Kecil', 1000000) as g5 \gset
select pg_temp.setp(tests.n(), :'g5', pg_temp.parts(50, 50), null);
select pg_temp.xf(tests.n(), :'bca', :'kec', 700000);
select is(pg_temp.sh(tests.n(), :'g5'), '700000|0|N 700000/500000|F 0/500000', 'setoran lebih: porsi pasangan tidak berubah');
select is(pg_temp.rem(tests.n(), :'g5'), '0/200000;500000/0', 'setoran lebih dicatat sebagai lebih (200.000); sisa porsi 0');
select ok(pg_temp.inv(tests.n(), :'g5'), 'setoran lebih: dua jumlah cocok');

select pg_temp.cg(:'tar', 'Tarik', 2000000) as g6 \gset
select pg_temp.setp(tests.n(), :'g6', pg_temp.parts(50, 50), null);
select pg_temp.xf(tests.n(), :'bca', :'tar', 100000);
select pg_temp.xf(tests.n(), :'tar', :'bca', 300000);
select is(pg_temp.sh(tests.n(), :'g6'), '300000|500000|N -200000/750000|F 0/750000',
  'ambil lebih besar dari setor: setoran bersih -200.000 (tidak dipotong), uang bersama tetap 500.000');
select ok(pg_temp.inv(tests.n(), :'g6'), 'ambil lebih besar dari setor: dua jumlah cocok');

select pg_temp.cg(:'ser', 'Seratus', 1000000, '2027-03-20') as g7 \gset
select pg_temp.setp(tests.n(), :'g7', pg_temp.parts(100, 0), null);
select is(pg_temp.sh(tests.n(), :'g7'), '0|0|N 0/1000000|F 0/0', 'porsi 100:0 (0% boleh)');
select is(pg_temp.need(tests.f(), :'g7'), '-,0', 'porsi 0%: kebutuhan bulan ini 0');
select ok(pg_temp.inv(tests.n(), :'g7'), 'porsi 100:0: dua jumlah cocok');

-- ===== Tanggal mulai: today vs goal, transfer bertanggal mundur =====
select pg_temp.cg(:'dd', 'Dana Darurat', 10000000) as g3 \gset
select pg_temp.xf(tests.n(), :'bca', :'dd', 100000, '2027-01-10');
select tests.clock_at('2027-01-12 10:00+07');
select pg_temp.xf(tests.n(), :'bca', :'dd', 50000, '2027-01-11');
select pg_temp.setp(tests.n(), :'g3', pg_temp.parts(50, 50), null, 'today') ->> 'plan_id' as r1 \gset
select is(tests.owner_val(null, format($$select starts_on::text from app.goal_share_plans where id = %L$$, :'r1')), '2027-01-12', 'mulai hari ini = 12 Jan');
select is(pg_temp.sh(tests.n(), :'g3'), '150000|150000|N 0/4925000|F 0/4925000', 'transfer sebelum tanggal mulai tidak dihitung (jadi uang bersama)');
select pg_temp.xf(tests.n(), :'bca', :'dd', 200000, '2027-01-12');
select pg_temp.xf(tests.n(), :'bca', :'dd', 30000, '2027-01-11');
select is(pg_temp.sh(tests.n(), :'g3'), '380000|180000|N 200000/4910000|F 0/4910000', 'transfer bertanggal mundur (sebelum mulai) tidak dihitung (jadi uang bersama); pada tanggal mulai dihitung');
select is(pg_temp.err(tests.n(), pg_temp.set_sql(:'g3', pg_temp.parts(50, 50), :'r1', 'besok')), 'DK400:invalid_argument:start', 'nilai mulai tidak dikenal ditolak');
select is(pg_temp.call(tests.n(), format($$select api.stop_goal_shares(%L, %L)$$, :'g3', :'r1')) ->> 'stopped', 'true', 'berhenti: porsi berakhir');
select is(tests.owner_val(null, format($$select ended_reason from app.goal_share_plans where id = %L$$, :'r1')), 'stopped', 'berakhir dengan alasan stopped');
select is(tests.web_val(tests.n(), format($$select count(*) from api.goal_shares(%L) where goal_id = %L$$, :'sh', :'g3')), '0', 'tanpa porsi aktif: tidak ada baris');
select is(pg_temp.call(tests.n(), format($$select api.stop_goal_shares(%L, null)$$, :'g3')) ->> 'stopped', 'false', 'berhenti lagi = tanpa efek');
select pg_temp.setp(tests.f(), :'g3', pg_temp.parts(50, 50), null, 'goal') ->> 'plan_id' as r2 \gset
select is(pg_temp.sh(tests.n(), :'g3'), '380000|0|N 380000/5000000|F 0/5000000',
  'mulai sejak tujuan dibuat (10 Jan): semua transfer sejak itu dihitung (100.000 + 50.000 + 200.000 + 30.000)');
select ok(pg_temp.inv(tests.n(), :'g3'), 'mulai sejak tujuan dibuat: dua jumlah cocok');
select tests.clock_at('2027-01-10 10:00+07');


-- ===== Kebutuhan bulan ini (rumus: sisa porsi SEKARANG - setoran bersih sebelum awal periode, / periode, naik; tutup sisa tujuan) =====
-- Kasus 1: dompet diisi 4 juta di periode berjalan (5 Jan): porsi 12 juta dan 8 juta, bukan porsi dengan uang bersama awal periode.
select pg_temp.cg(:'bar', 'Baru Diisi', 24000000, '2027-08-20') as g8 \gset
select pg_temp.setp(tests.n(), :'g8', pg_temp.parts(60, 40), null);
select is(pg_temp.need(tests.n(), :'g8'), '1500000,-', 'kasus 1: dompet baru diisi bulan ini: Raka 1.500.000 (bukan 1.800.000)');
select is(pg_temp.need(tests.f(), :'g8'), '-,1000000', 'kasus 1: Nadia 1.000.000 (bukan 1.200.000)');
-- Kasus 2: sisa tujuan membatasi kebutuhan; tujuan tercapai = 0.
select pg_temp.cg(:'hmp', 'Hampir Tercapai', 10000000, '2027-08-20') as g9 \gset
select pg_temp.setp(tests.n(), :'g9', pg_temp.parts(50, 50), null);
select is(pg_temp.need(tests.n(), :'g9'), '625000,-', 'kasus 2: belum ada setoran: Raka 5.000.000 / 8 = 625.000');
select pg_temp.xf(tests.f(), :'fbca2', :'hmp', 9900000);
select is(pg_temp.need(tests.n(), :'g9'), '100000,-', 'kasus 2: Nadia setor 9,9 juta, sisa tujuan 100.000: Raka paling banyak 100.000 (bukan 625.000)');
select pg_temp.xf(tests.f(), :'fbca2', :'hmp', 100000);
select is(pg_temp.need(tests.n(), :'g9'), '0,-', 'kasus 2: tujuan tercapai: Raka 0');
select ok(pg_temp.inv(tests.n(), :'g9'), 'kasus 2: dua jumlah cocok');
-- Setoran sendiri tidak mengecilkan kebutuhan bulan yang sama.
select pg_temp.cg(:'sst', 'Setor Sendiri', 24000000, '2027-08-20') as g10 \gset
select pg_temp.setp(tests.n(), :'g10', pg_temp.parts(50, 50), null);
select is(pg_temp.mine(tests.n(), :'g10', 'need_this_month || ''|'' || period_net || ''|'' || period_remaining'), '1500000|0|1500000',
  'Raka: perlu 1.500.000, setoran periode ini 0, sisa 1.500.000');
select pg_temp.xf(tests.n(), :'bca', :'sst', 700000);
select is(pg_temp.mine(tests.n(), :'g10', 'need_this_month || ''|'' || period_net || ''|'' || period_remaining'), '1500000|700000|800000',
  'setor 700.000: kebutuhan tetap 1.500.000, sisa bulan ini 800.000');
select pg_temp.xf(tests.n(), :'bca', :'sst', 1000000);
select is(pg_temp.mine(tests.n(), :'g10', 'need_this_month || ''|'' || period_net || ''|'' || period_remaining'), '1500000|1700000|0',
  'setor lebih dari kebutuhan: kebutuhan tetap, sisa bulan ini 0');
select is(pg_temp.mine(tests.f(), :'g10', 'need_this_month || ''|'' || period_net || ''|'' || period_remaining'), '1500000|0|1500000',
  'Nadia (porsi sama) tidak terpengaruh setoran Raka');
-- Contoh 2 lengkap (sudah ada di g1 sebelum ada tambahan lain di periode ini; dihitung ulang dari data g1).
select is(pg_temp.mine(tests.f(), :'g1', 'period_net || ''|'' || net_deposit'), '400000|400000', 'g1: Nadia sudah setor bersih 400.000 di periode ini (setelah ambil 200.000)');
-- Angka bulanan hanya untuk pemanggil: baris pasangan NULL untuk semua angka bulanan, di goal_shares dan di preview.
select is(tests.web_val(tests.n(), format($$select count(*) from api.goal_shares(%L) where goal_id = %L and user_id = %L
    and (need_this_month is not null or period_net is not null or period_remaining is not null)$$, :'sh', :'g10', :'fid')), '0',
  'goal_shares: baris pasangan NULL untuk need, setoran periode, dan sisa bulan ini');
select is(tests.web_val(tests.f(), format($$select count(*) from api.goal_shares(%L) where goal_id = %L and user_id = %L
    and (need_this_month is not null or period_net is not null or period_remaining is not null)$$, :'sh', :'g10', :'nid')), '0',
  'goal_shares dilihat Farida: baris Novanda NULL');
select is(tests.web_val(tests.n(), format($$select count(*) from api.preview_goal_shares(%L, %L::jsonb) where user_id = %L
    and (need_this_month is not null or period_net is not null or period_remaining is not null)$$, :'g10', pg_temp.parts(50, 50), :'fid')), '0',
  'preview: baris pasangan NULL untuk semua angka bulanan');
select is(tests.web_val(tests.n(), format($$select need_this_month || '|' || period_net || '|' || period_remaining from api.preview_goal_shares(%L, %L::jsonb) where user_id = %L$$,
    :'g10', pg_temp.parts(50, 50), :'nid')), '1500000|1700000|0', 'preview: angka bulanan pemanggil sama dengan goal_shares');
select is(tests.web_val(tests.n(), format($$select period_starts_on || '|' || period_ends_on from api.goal_shares(%L) where goal_id = %L limit 1$$, :'sh', :'g10')),
  '2026-12-23|2027-01-24', 'awal dan akhir periode gajian berjalan ikut di goal_shares');
select is(tests.web_val(tests.n(), format($$select period_starts_on || '|' || period_ends_on from api.preview_goal_shares(%L, %L::jsonb) limit 1$$, :'g10', pg_temp.parts(50, 50))),
  '2026-12-23|2027-01-24', 'dan di preview');
-- Setor dan diambil terpisah: setor - diambil = setoran bersih.
select is(pg_temp.mine(tests.f(), :'g1', 'total_in || ''/'' || total_out'), '600000/200000', 'g1 Nadia: setor 600.000, diambil 200.000');
select is(pg_temp.mine(tests.n(), :'g6', 'total_in || ''/'' || total_out || ''/'' || net_deposit'), '100000/300000/-200000', 'g6 Raka: setor 100.000, diambil 300.000, bersih -200.000');
select is(tests.web_val(tests.n(), format($$select count(*) from api.goal_shares(%L) where total_in - total_out <> net_deposit$$, :'sh')), '0',
  'setor - diambil = setoran bersih untuk semua baris');
select is(tests.web_val(tests.n(), format($$select count(*) from api.preview_goal_shares(%L, %L::jsonb) where total_in - total_out <> net_deposit$$, :'g1', pg_temp.parts(50, 50))), '0',
  'preview: setor - diambil = setoran bersih');
-- Tanpa tanggal target: kebutuhan dan sisa NULL, setoran periode ini tetap ada untuk pemanggil.
select is(pg_temp.mine(tests.n(), :'g2', 'need_this_month || ''|'' || period_net || ''|'' || period_remaining'), '-', 'tanpa tanggal target: kebutuhan NULL (seluruh ekspresi NULL)');
select is(pg_temp.mine(tests.n(), :'g2', 'period_net'), '0', 'tanpa tanggal target: setoran periode ini tetap terisi untuk pemanggil');
-- Periode berikutnya (10 Feb: 7 periode lagi): sesudah setor lebih dan sesudah setor kurang.
select tests.clock_at('2027-02-10 10:00+07');
select is(pg_temp.mine(tests.n(), :'g10', 'need_this_month || ''|'' || period_net'), '1471429|0',
  'periode berikutnya sesudah setor lebih: (12.000.000 - 1.700.000) / 7 dibulatkan ke atas = 1.471.429');
select is(pg_temp.mine(tests.f(), :'g10', 'need_this_month || ''|'' || period_net'), '1714286|0',
  'periode berikutnya sesudah setor kurang (0): 12.000.000 / 7 = 1.714.286');
select pg_temp.xf(tests.n(), :'sst', :'bca', 300000, '2027-02-10');
select is(pg_temp.mine(tests.n(), :'g10', 'need_this_month || ''|'' || period_net || ''|'' || period_remaining'), '1471429|-300000|1771429',
  'pengambilan di periode ini: setoran periode -300.000, kebutuhan tetap, sisa = kebutuhan + 300.000');
-- Mulai "today" di tengah periode: setoran sebelum tanggal mulai tidak dihitung.
select pg_temp.cg(:'tgh', 'Tengah Periode', 12000000, '2027-08-20') as g11 \gset
select pg_temp.xf(tests.n(), :'bca', :'tgh', 100000, '2027-02-10');
select tests.clock_at('2027-02-15 10:00+07');
select pg_temp.setp(tests.n(), :'g11', pg_temp.parts(50, 50), null, 'today');
select is(pg_temp.mine(tests.n(), :'g11', 'need_this_month || ''|'' || period_net || ''|'' || net_deposit'), '850000|0|0',
  'mulai today di tengah periode: setoran sebelum mulai tidak dihitung; 50% x (12.000.000 - 100.000) / 7 = 850.000');
select pg_temp.xf(tests.n(), :'bca', :'tgh', 200000, '2027-02-15');
select is(pg_temp.mine(tests.n(), :'g11', 'need_this_month || ''|'' || period_net || ''|'' || period_remaining'), '850000|200000|650000',
  'setor sesudah mulai: kebutuhan tetap 850.000, sisa bulan ini 650.000');
select ok(pg_temp.inv(tests.n(), :'g11'), 'mulai today di tengah periode: dua jumlah cocok');
select tests.clock_at('2027-01-10 10:00+07');

-- ===== Penanda versi tujuan (app.goals.version): berlaku juga tanpa porsi, dua orang mengubah bersamaan =====
select is(tests.web_val(tests.n(), format($$select version from app.goals where id = %L$$, :'g9')), tests.web_val(tests.f(), format($$select version from app.goals where id = %L$$, :'g9')),
  'web membaca versi tujuan langsung dari app.goals, sama untuk kedua anggota');
select tests.web_val(tests.n(), format($$select version from app.goals where id = %L$$, :'g9')) as v0 \gset
select is(pg_temp.call(tests.n(), format($$select api.update_goal(%L, 'Hampir Tercapai', 10000000, '2027-08-20', null, %s)$$, :'g9', :'v0')) ->> 'status', 'active',
  'Raka mengubah dengan versi yang dilihat (tujuan sudah punya porsi)');
select is(tests.web_val(tests.n(), format($$select version from app.goals where id = %L$$, :'g9')), (:'v0'::int + 1)::text, 'versi tujuan naik 1 setiap perubahan');
select is(pg_temp.err(tests.f(), format($$select api.update_goal(%L, 'Nama Farida', 12000000, '2027-08-20', null, %s)$$, :'g9', :'v0')), 'DK409:goal_changed:',
  'Farida (membuka versi yang sama) menyimpan sesudahnya: DK409 goal_changed');
select is(tests.owner_val(null, format($$select name || '|' || target_amount from app.goals where id = %L$$, :'g9')), 'Hampir Tercapai|10000000', 'penolakan tanpa efek (nama dan target tidak berubah)');
select pg_temp.cg(:'tp2', 'Belum Ada Porsi', 5000000) as g12 \gset
select tests.web_val(tests.n(), format($$select version from app.goals where id = %L$$, :'g12')) as v1 \gset
select is(pg_temp.call(tests.n(), format($$select api.update_goal(%L, 'Belum Ada Porsi', 5000000, null, null, %s)$$, :'g12', :'v1')) ->> 'status', 'active', 'tujuan tanpa porsi: versi cocok = berhasil');
select is(pg_temp.err(tests.f(), format($$select api.update_goal(%L, 'X', 5000000, null, null, %s)$$, :'g12', :'v1')), 'DK409:goal_changed:', 'tujuan tanpa porsi: versi basi = DK409');
select pg_temp.call(tests.n(), format($$select api.archive_goal(%L)$$, :'g12'));
select is(tests.web_val(tests.n(), format($$select version from app.goals where id = %L$$, :'g12')), (:'v1'::int + 2)::text, 'arsip juga menaikkan versi');
select is(pg_temp.call(tests.n(), format($$select api.update_goal(%L, 'Hampir Tercapai', 10000000, '2027-08-20')$$, :'g9')) ->> 'status', 'active', 'web lama (4 argumen) tetap jalan');
select is(pg_temp.err(tests.n(), format($$select api.update_goal(%L, 'Hampir Tercapai', 10000000, '2027-08-20', null, 1)$$, :'g9')), 'DK409:goal_changed:', 'versi 1 sudah basi');

-- ===== Validasi bagian =====
select is(pg_temp.err(tests.n(), pg_temp.set_sql(:'g1', pg_temp.parts(60, 30), :'p2')), 'DK400:invalid_argument:parts', 'total bukan 100 ditolak');
select is(pg_temp.err(tests.n(), pg_temp.set_sql(:'g1', pg_temp.parts(101, -1), :'p2')), 'DK400:invalid_argument:parts', 'persen di luar 0..100 ditolak');
select is(pg_temp.err(tests.n(), pg_temp.set_sql(:'g1', '[{"user_id": "11111111-1111-1111-1111-111111111111", "percent": 50.5}, {"user_id": "22222222-2222-2222-2222-222222222222", "percent": 49.5}]', :'p2')),
  'DK400:invalid_argument:parts', 'persen pecahan ditolak');
select is(pg_temp.err(tests.n(), pg_temp.set_sql(:'g1', '[{"user_id": "11111111-1111-1111-1111-111111111111", "percent": "50"}, {"user_id": "22222222-2222-2222-2222-222222222222", "percent": 50}]', :'p2')),
  'DK400:invalid_argument:parts', 'persen berupa teks ditolak');
select is(pg_temp.err(tests.n(), pg_temp.set_sql(:'g1', '[{"user_id": "11111111-1111-1111-1111-111111111111", "percent": 100}]', :'p2')),
  'DK400:invalid_argument:parts', 'satu orang saja ditolak');
select is(pg_temp.err(tests.n(), pg_temp.set_sql(:'g1', '[{"user_id": "11111111-1111-1111-1111-111111111111", "percent": 50}, {"user_id": "22222222-2222-2222-2222-222222222222", "percent": 30}, {"user_id": "33333333-3333-3333-3333-333333333333", "percent": 20}]', :'p2')),
  'DK400:invalid_argument:parts', 'tiga orang ditolak');
select is(pg_temp.err(tests.n(), pg_temp.set_sql(:'g1', '[{"user_id": "11111111-1111-1111-1111-111111111111", "percent": 50}, {"user_id": "11111111-1111-1111-1111-111111111111", "percent": 50}]', :'p2')),
  'DK400:invalid_argument:parts', 'orang yang sama dua kali ditolak');
select is(pg_temp.err(tests.n(), pg_temp.set_sql(:'g1', '{"a": 1}', :'p2')), 'DK400:invalid_argument:parts', 'bukan larik ditolak');
select is(pg_temp.err(tests.n(), pg_temp.set_sql(:'g1', '[{"user_id": "bukan-uuid", "percent": 50}, {"user_id": "22222222-2222-2222-2222-222222222222", "percent": 50}]', :'p2')),
  'DK400:invalid_argument:parts', 'user_id bukan uuid ditolak');
select is(pg_temp.err(tests.n(), pg_temp.set_sql(:'g1', '[{"user_id": "11111111-1111-1111-1111-111111111111", "percent": 50}, {"user_id": "33333333-3333-3333-3333-333333333333", "percent": 50}]', :'p2')),
  'DK422:share_members_invalid:', 'orang yang bukan anggota ruang ditolak');
select is(pg_temp.err(tests.n(), format($$select app.goal_share_parts_check(%L, %L::jsonb)$$, :'np', pg_temp.parts(50, 50))),
  'DK422:share_members_invalid:', 'ruang yang anggotanya bukan dua orang ditolak');
select is(pg_temp.nplans(:'g1'), '2', 'semua penolakan tanpa efek');

-- ===== Akses: orang luar, ruang Pribadi, tujuan tidak aktif =====
select is(pg_temp.err(tests.x(), format($$select * from api.goal_shares(%L)$$, :'sh')), 'DK404:space_not_found:', 'orang luar: goal_shares ditolak');
select is(pg_temp.err(tests.x(), pg_temp.set_sql(:'g1', pg_temp.parts(50, 50), :'p2')), 'DK404:goal_not_found:', 'orang luar: set_goal_shares = tujuan tidak ditemukan');
select is(pg_temp.err(tests.x(), format($$select * from api.preview_goal_shares(%L, %L::jsonb)$$, :'g1', pg_temp.parts(50, 50))), 'DK404:goal_not_found:', 'orang luar: preview = tujuan tidak ditemukan');
select is(pg_temp.err(tests.x(), format($$select api.stop_goal_shares(%L, null)$$, :'g1')), 'DK404:goal_not_found:', 'orang luar: stop = tujuan tidak ditemukan');
select is(tests.web_val(tests.x(), 'select count(*) from app.goal_share_plans'), '0', 'orang luar tidak melihat baris porsi');
select pg_temp.cg(:'ptab', 'Pribadi Novanda', 3000000, null, :'np') as gp \gset
select is(pg_temp.err(tests.n(), pg_temp.set_sql(:'gp', pg_temp.parts(50, 50), null)), 'DK422:goal_not_shared:', 'tujuan Pribadi: set ditolak (hanya Tujuan Bersama)');
select is(pg_temp.err(tests.n(), format($$select * from api.preview_goal_shares(%L, %L::jsonb)$$, :'gp', pg_temp.parts(50, 50))), 'DK422:goal_not_shared:', 'tujuan Pribadi: preview ditolak');
select is(pg_temp.err(tests.f(), pg_temp.set_sql(:'gp', pg_temp.parts(50, 50), null)), 'DK404:goal_not_found:', 'tujuan Pribadi pasangan tidak terlihat');
select is(tests.web_val(tests.n(), format($$select count(*) from api.goal_shares(%L)$$, :'np')), '0', 'goal_shares ruang Pribadi: nol baris');
select pg_temp.call(tests.n(), format($$select api.archive_goal(%L)$$, :'g5'));
select is(pg_temp.err(tests.n(), pg_temp.set_sql(:'g5', pg_temp.parts(40, 60), pg_temp.plan_of(:'g5'))), 'DK422:goal_not_active:', 'tujuan diarsip: set ditolak');
select is(tests.web_val(tests.n(), format($$select count(*) from api.goal_shares(%L) where goal_id = %L$$, :'sh', :'g5')), '0', 'tujuan diarsip tidak tampil di goal_shares');
select pg_temp.call(tests.n(), format($$select api.restore_goal(%L)$$, :'g5'));
select is(pg_temp.sh(tests.n(), :'g5'), '700000|0|N 700000/500000|F 0/500000', 'dipulihkan: porsi lama masih ada dan berlaku');

-- ===== Partner tidak pernah melihat kebutuhan bulan ini orang lain =====
select is(tests.web_val(tests.f(), format($$select count(*) from api.goal_shares(%L) where goal_id = %L and user_id = %L and need_this_month is not null$$, :'sh', :'g1', :'nid')),
  '0', 'baris Novanda: kebutuhan NULL bagi Farida (dari server)');
select is(tests.web_val(tests.n(), format($$select count(*) from api.preview_goal_shares(%L, %L::jsonb) where user_id = %L and need_this_month is not null$$, :'g1', pg_temp.parts(50, 50), :'fid')),
  '0', 'preview juga: kebutuhan Farida NULL bagi Novanda');

-- ===== DQ22 =====
select is(pg_temp.dq22(), '0', 'DQ22 = 0 untuk data sah');
select tests.owner_exec(null, format($$delete from app.goal_share_parts where plan_id = %L and user_id = %L$$, pg_temp.plan_of(:'g2'), :'fid'));
select is(pg_temp.dq22(), '1', 'DQ22 = 1 bila porsi aktif tidak lagi dua bagian bertotal 100');
select tests.owner_exec(null, format($$insert into app.goal_share_parts (plan_id, space_id, user_id, percent) values (%L, %L, %L, 33)$$, pg_temp.plan_of(:'g2'), :'sh', :'fid'));
select is(pg_temp.dq22(), '0', 'DQ22 kembali 0 sesudah diperbaiki');

-- ===== Hapus akun: masa tenggang tidak mengubah apa pun; sesudah purge porsi berakhir =====
select is(pg_temp.call(tests.f(), $$select api.request_account_deletion()$$) ->> 'status', 'pending', 'Farida meminta hapus akun');
-- 0175: permintaan hapus akun saat berpasangan membekukan Bersama (arsip) pada hari itu; porsi berakhir space_closed.
select is(tests.owner_val(null, format($$select count(*) from app.goal_share_plans where ended_at is null and space_id = %L$$, :'sh')), '0',
  'masa tenggang: Bersama dibekukan, semua porsi aktif berakhir');
select is(tests.worker_val(null, $$select jobs.purge_closed_accounts()$$), '0', 'sebelum tenggang: purge tidak memproses apa pun');
select tests.clock_at('2027-02-12 10:00+07');
select is(tests.worker_val(null, $$select jobs.purge_closed_accounts()$$), '1', 'sesudah tenggang: akun diproses');
select is(tests.owner_val(null, format($$select count(*) from app.goal_share_plans where ended_at is null and space_id = %L$$, :'sh')), '0',
  'porsi aktif yang memuat Farida semua berakhir');
select is(tests.owner_val(null, format($$select string_agg(distinct ended_reason, ',') from app.goal_share_plans where id = %L$$, :'r2')), 'space_closed',
  'berakhir dengan alasan space_closed (Bersama dibekukan saat permintaan hapus akun)');
select is(tests.owner_val(null, format($$select (ended_by = %L) and (select count(*) from app.goal_share_parts x where x.plan_id = %L) = 2
   from app.goal_share_plans where id = %L$$, :'fid', :'r2', :'r2')), 'true', 'bagian porsi tidak dihapus (riwayat), ended_by = yang meminta hapus akun');
select is(tests.web_val(tests.n(), format($$select count(*) from api.goal_shares(%L)$$, :'sh')), '0', 'goal_shares: tidak ada porsi aktif');
select is(pg_temp.dq22(), '0', 'DQ22 = 0 sesudah purge');

select * from finish();
rollback;
