-- pgTAP: uji isolasi lintas akun yang MENYAPU skema (bukan daftar tangan), supaya tabel dan fungsi
-- baru otomatis ikut diperiksa. Pelengkap 03_isolasi / 08_ledger_isolasi / 50_foto_struk (daftar
-- tangan per fitur). Dua akun: N (pemilik) dan F (pasangan, anggota Bersama). Batas keras user_limit = 2
-- (trigger user_admission) membuat akun ketiga mustahil di DB ini, jadi "bukan anggota" = F terhadap
-- Pribadi N, N terhadap Pribadi F, dan sesi tanpa konteks user. Bila batas dinaikkan (beta), tambahkan
-- akun ketiga dan ruang Bersama kedua di sini. Yang dibuktikan:
--   A. Setiap tabel app.* yang memuat space_id/user_id: RLS ENABLE + FORCE dan punya policy.
--   B. Setiap fungsi di app/api/private/jobs/audit: search_path tetap.
--   C. Setiap policy UPDATE punya WITH CHECK (policy FOR ALL memakai USING sebagai WITH CHECK).
--   D. Sapuan baca: untuk SEMUA tabel ber-space_id/user_id, web dan api sebagai F melihat 0 baris
--      Pribadi N (dan sebaliknya); tanpa konteks user 0 baris.
--   E. Sapuan tulis: DELETE lintas akun pada semua tabel itu mengenai 0 baris.
--   F. Sapuan fungsi: setiap api.* ber-p_space_id dipanggil sebagai F (ke Pribadi N), N (ke Pribadi F),
--      dan tanpa konteks, dengan argumen lain NULL: harus melempar galat, tidak boleh berhasil.
-- Anggota Bersama memang boleh melihat data Bersama itu (desain); itu diperiksa sebagai kontrol positif.
-- ID: B1, B2, B11, B13
\set ON_ERROR_STOP 1
begin;
select * from no_plan();

select tests.fixture();
select tests.clock_at('2026-03-20 10:00+07');

select tests.space_id(tests.n(), 'personal') as np, tests.space_id(tests.f(), 'personal') as fp,
       tests.space_id(tests.n(), 'shared') as sh \gset

-- Data N (Pribadi) dan Bersama sebagai kanari.
select tests.account(tests.n(), :'np', 'BCA N', 'operasional', 1000000, '2026-01-01') as nacc,
       tests.account(tests.n(), :'sh', 'Kas Bersama', 'operasional', 500000, '2026-01-01') as sacc \gset
select tests.owner_val(null, format($$insert into app.categories (space_id, type, name, icon)
  values (%L, 'expense', 'Makan', 'ForkKnife') returning id$$, :'np')) as ncat \gset
select tests.web_exec(tests.n(), format(
  $q$select api.create_entry(gen_random_uuid(), %L, %L, 'expense', 10000, %L, null, 'rahasia N')$q$,
  :'np', :'nacc', :'ncat'));
select tests.web_exec(tests.n(), format(
  $q$select api.create_entry(gen_random_uuid(), %L, %L, 'expense', 20000, null, null, 'rahasia bersama')$q$,
  :'sh', :'sacc'));
select tests.web_exec(tests.n(), $q$select api.update_user_settings('berdua', true)$q$);
select tests.web_exec(tests.n(), $q$select api.consume_ai_quota('parse')$q$);
select tests.web_exec(tests.f(), $q$select api.update_user_settings('berdua', false)$q$);

-- Tabel yang disapu: semua tabel app.* ber-space_id atau user_id (kolom kunci dipilih per tabel).
create temp table sweep as
select format('%I.%I', n.nspname, c.relname) as t, c.relname as rel, c.oid as toid,
       case when bool_or(a.attname = 'space_id') then 'space_id' else 'user_id' end as keycol
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
 where n.nspname = 'app' and c.relkind in ('r', 'p') and a.attname in ('space_id', 'user_id')
 group by n.nspname, c.relname, c.oid;
select ok((select count(*) from sweep) >= 30, 'penyapu menemukan tabel ber-space_id/user_id (' || (select count(*) from sweep) || ')');

-- ===== A. RLS ENABLE + FORCE + policy di setiap tabel itu =====
select ok((select c.relrowsecurity and c.relforcerowsecurity from pg_class c where c.oid = toid),
          'RLS ENABLE + FORCE: ' || t) from sweep;
-- Pengecualian sah: tabel internal tanpa policy dan tanpa hak web/api/worker (tolak-semua, mis. nw_dirty).
select ok(exists (select 1 from pg_policies p where p.schemaname = 'app' and p.tablename = rel)
          or not (has_table_privilege('dompetku_web', toid, 'select, insert, update, delete')
               or has_table_privilege('dompetku_api', toid, 'select, insert, update, delete')
               or has_table_privilege('dompetku_worker', toid, 'select, insert, update, delete')),
          'punya policy (atau tertutup penuh tanpa hak): ' || t) from sweep;

-- ===== B. search_path tetap pada semua fungsi skema aplikasi =====
select is((select count(*)::int
             from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname in ('app', 'api', 'private', 'jobs', 'audit') and p.prokind = 'f'
              and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')),
          0, 'semua fungsi app/api/private/jobs/audit punya search_path tetap');

-- ===== C. policy UPDATE punya WITH CHECK =====
select is((select count(*)::int from pg_policies
            where schemaname = 'app' and cmd = 'UPDATE' and with_check is null),
          0, 'semua policy FOR UPDATE punya WITH CHECK');

-- ===== D. sapuan baca =====
-- Hak tabel yang ditolak (42501) setara 0 baris terlihat.
create function pg_temp.seen(p_role text, p_uid uuid, p_sql text) returns text
language plpgsql as $$
begin
  return case p_role when 'api' then tests.api_val(p_uid, p_sql) else tests.web_val(p_uid, p_sql) end;
exception when insufficient_privilege then
  return '0';
end $$;
-- Kontrol positif: pemilik melihat barisnya sendiri (kalau seed gagal, "0 baris" di bawah tak berarti).
select ok(tests.web_val(tests.n(), format('select count(*) from %s where space_id = %L', 'app.entries', :'np'))::int > 0,
          'kontrol: N melihat entri Pribadinya');
select ok(tests.web_val(tests.n(), 'select count(*) from app.user_settings')::int > 0, 'kontrol: N melihat pengaturannya');
select ok(tests.web_val(tests.n(), 'select count(*) from app.ai_usage')::int > 0, 'kontrol: N melihat kuota AI-nya');
select is(tests.web_val(tests.f(), format('select count(*) from app.entries where space_id = %L', :'sh')),
          tests.web_val(tests.n(), format('select count(*) from app.entries where space_id = %L', :'sh')),
          'kontrol: F anggota Bersama melihat entri Bersama yang sama dengan N');

-- F -> data N. Tabel ber-space_id: filter ruang Pribadi N; ber-user_id: filter user N.
select is(pg_temp.seen('web', tests.f(), format('select count(*) from %s where %I = %L', t, keycol,
            case keycol when 'space_id' then :'np' else tests.n()::text end)), '0',
          'web/F tidak melihat data Pribadi N: ' || t) from sweep;
select is(pg_temp.seen('api', tests.f(), format('select count(*) from %s where %I = %L', t, keycol,
            case keycol when 'space_id' then :'np' else tests.n()::text end)), '0',
          'api/F tidak melihat data Pribadi N: ' || t) from sweep;
-- N -> data F (arah sebaliknya).
select is(pg_temp.seen('web', tests.n(), format('select count(*) from %s where %I = %L', t, keycol,
            case keycol when 'space_id' then :'fp' else tests.f()::text end)), '0',
          'web/N tidak melihat data Pribadi F: ' || t) from sweep;
-- Tanpa konteks user: 0 baris.
select is(pg_temp.seen('web', null, format('select count(*) from %s', t)), '0',
          'web tanpa konteks 0 baris: ' || t) from sweep where rel <> 'profiles';
select is(pg_temp.seen('api', null, format('select count(*) from %s', t)), '0',
          'api tanpa konteks 0 baris: ' || t) from sweep where rel <> 'profiles';

select tests.web_val(tests.n(), format('select count(*) from app.entries where space_id = %L', :'np')) as n_before \gset

-- ===== E. sapuan tulis lintas akun: F tidak bisa mengubah atau menghapus data N =====
-- Role api punya hak DML (RLS yang menahan); web tidak punya hak tulis sama sekali (42501 atau 0 baris).
create function pg_temp.dml_hits(p_role text, p_uid uuid, p_sql text) returns bigint
language plpgsql as $$
begin
  return case p_role when 'api' then tests.api_exec(p_uid, p_sql) else tests.web_exec(p_uid, p_sql) end;
exception when insufficient_privilege then
  return 0;
end $$;

select is(pg_temp.dml_hits('api', tests.f(),
            format('delete from %s where %I = %L', t, keycol,
                   case keycol when 'space_id' then :'np' else tests.n()::text end)),
          0::bigint, 'api/F DELETE data N mengenai 0 baris: ' || t) from sweep
 where rel not in ('entry_tombstones', 'entry_history');   -- append-only: ditolak trigger, bukan RLS
select is(pg_temp.dml_hits('web', tests.f(),
            format('delete from %s where %I = %L', t, keycol,
                   case keycol when 'space_id' then :'np' else tests.n()::text end)),
          0::bigint, 'web/F DELETE data N mengenai 0 baris: ' || t) from sweep;

-- Data N utuh sesudah semua percobaan di atas.
select is(tests.web_val(tests.n(), format('select count(*) from app.entries where space_id = %L', :'np')), :'n_before',
          'entri Pribadi N utuh');
select is(tests.web_val(tests.n(), 'select count(*) from app.user_settings'), '1', 'pengaturan N utuh');
select is(tests.web_val(tests.n(), 'select count(*) from app.ai_usage')::int > 0, true, 'kuota AI N utuh');

-- ===== F. sapuan fungsi api.* ber-p_space_id =====
-- Panggil dengan p_space_id ruang orang lain dan SEMUA argumen lain NULL (tipe sesuai). Lulus bila
-- fungsi melempar galat (DK404/DK401/validasi) atau hanya mengembalikan NULL/0 baris (fungsi baca
-- INVOKER yang disaring RLS, mis. wa_default_account); gagal bila ada nilai non-NULL yang keluar.
create function pg_temp.probe(p_uid uuid, p_fn oid, p_space uuid) returns text
language plpgsql as $$
declare
  v_name text;
  v_args text;
  v_n bigint;
begin
  select p.proname,
         string_agg(case when a.nm = 'p_space_id' then quote_literal(p_space::text) || '::uuid'
                         else 'null::' || format_type(a.ty, null) end, ', ' order by a.ord)
    into v_name, v_args
    from pg_proc p,
         lateral unnest(p.proargtypes::oid[], p.proargnames) with ordinality as a(ty, nm, ord)
   where p.oid = p_fn
   group by p.proname;
  begin
    v_n := tests.web_val(p_uid, format($f$select count(*) from api.%I(%s) q
      where exists (select 1 from jsonb_each(to_jsonb(q)) j where j.value <> 'null'::jsonb)$f$, v_name, v_args))::bigint;
    return case when v_n = 0 then 'galat' else 'bocor:' || v_n end;
  exception when others then
    return 'galat';
  end;
end $$;

create temp table fn_sweep as
select p.oid as fn, p.proname as name
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'api' and p.prokind = 'f' and 'p_space_id' = any(p.proargnames)
   and p.proargnames[1:p.pronargs] is not null;
select ok((select count(*) from fn_sweep) >= 50, 'penyapu fungsi menemukan api.* ber-p_space_id (' || (select count(*) from fn_sweep) || ')');

select is(pg_temp.probe(tests.f(), fn, :'np'), 'galat', 'api.' || name || ': F ke Pribadi N ditolak') from fn_sweep;
select is(pg_temp.probe(tests.n(), fn, :'fp'), 'galat', 'api.' || name || ': N ke Pribadi F ditolak') from fn_sweep;
select is(pg_temp.probe(null, fn, :'np'), 'galat', 'api.' || name || ': tanpa konteks ditolak') from fn_sweep;

select * from finish();
rollback;
