-- pgTAP: isolasi banyak rumah tangga (PR 1 rancangan #131). Pendaftaran produksi tutup; tes ini
-- membuka pendaftaran lewat pengaturan resmi di transaksinya sendiri (support/rumah-tangga.sql) lalu menyiapkan empat
-- rumah tangga yang tidak saling kenal dan membuktikan tidak ada data yang menyeberang:
--   rumah tangga 1: N (pemilik) + F (pasangan); 2: P + Q; 3: S (solo); 4: W (akun dalam masa tenggang
--   hapus); ditambah sesi tanpa pengguna (NULL).
--   A. Fixture: empat rumah tangga ada, setiap tabel/view app.* yang bisa dibaca web/api berisi data
--      (kecuali pengecualian tertulis dengan alasan).
--   B. Tabel: daftar diambil dari katalog. Setiap aktor (web dan api) tidak melihat satu baris pun yang
--      kuncinya (space_id/user_id/household_id) milik rumah tangga lain, termasuk Pribadi pasangan.
--   C. Fungsi: setiap api.* beragumen id dipanggil dengan argumen SAH milik sendiri (kontrol positif harus
--      jalan), lalu satu argumen id ditukar dengan milik orang lain, bergantian per argumen. Lulus bila
--      ditolak atau kosong, tanpa penanda data korban di hasil, dan sidik jari data korban sama sebelum
--      dan sesudah. Argumen id baru yang belum terdaftar membuat tes GAGAL.
--   D. Tanpa sesi: semua fungsi ditolak atau kosong, kecuali yang memang berbasis rahasia (dengan alasan).
-- Aturan pendaftaran dan batas rumah tangga diuji di 65_batas_dua_orang.sql (tanpa pelonggaran apa pun di sini).
-- ID: B1, B2, B11, B13
\set ON_ERROR_STOP 1
begin;
select * from no_plan();

select tests.fixture();
select tests.clock_at('2026-03-20 10:00+07');
\ir support/rumah-tangga.sql

-- ===== Pemeran =====
select pg_temp.buka_pendaftaran();
select pg_temp.seed(tests.n(), tests.f(), 'N');
select pg_temp.seed(tests.f(), null, 'F', false);
select pg_temp.rumah_tangga(pg_temp.p(), 'Putri', pg_temp.q(), 'Qori');
select pg_temp.seed(pg_temp.p(), pg_temp.q(), 'P');
select pg_temp.seed(pg_temp.q(), null, 'Q', false);
select pg_temp.rumah_tangga(pg_temp.s(), 'Sari', null, null);
select pg_temp.seed(pg_temp.s(), null, 'S');
select pg_temp.rumah_tangga(pg_temp.w(), 'Wulan', null, null);
select tests.web_val(pg_temp.w(), 'select api.request_account_deletion()');
-- Snapshot kekayaan bersih, lalu satu entri mundur per rumah tangga supaya hari kotor terisi lagi.
select tests.worker_val(null, 'select jobs.net_worth_snapshot()');
select pg_temp.ent(tests.n(), pg_temp.personal(tests.n()), tests.owner_val(null, format(
  $q$select id from app.accounts where space_id = %L and name = 'BCA RAHASIA-N'$q$, pg_temp.personal(tests.n())))::uuid,
  1000, null, 'RAHASIA-N mundur', '2026-03-02');
select pg_temp.ent(pg_temp.p(), pg_temp.personal(pg_temp.p()), tests.owner_val(null, format(
  $q$select id from app.accounts where space_id = %L and name = 'BCA RAHASIA-P'$q$, pg_temp.personal(pg_temp.p())))::uuid,
  1000, null, 'RAHASIA-P mundur', '2026-03-02');
select pg_temp.mkids('N', tests.n(), tests.n(), tests.f(), 'N', 'N');
select pg_temp.mkids('F', tests.f(), tests.n(), tests.n(), 'F', 'N');
select pg_temp.mkids('P', pg_temp.p(), pg_temp.p(), pg_temp.q(), 'P', 'P');
select pg_temp.mkids('Q', pg_temp.q(), pg_temp.p(), pg_temp.p(), 'Q', 'P');
select pg_temp.mkids('S', pg_temp.s(), pg_temp.s(), null, 'S', 'S');

-- ===== A. Fixture =====
select is(tests.owner_val(null, 'select count(*) from app.households'), '4', 'empat rumah tangga (batas dua orang dilepas hanya di transaksi tes)');
select is(tests.owner_val(null, 'select count(*) from app.profiles'), '6', 'enam pengguna berprofil: N, F, P, Q, S, W');
select is(tests.owner_val(null, 'select count(distinct household_id) from app.spaces'), '4', 'ruang tersebar di empat rumah tangga');
select is(tests.owner_val(null, $q$select count(*) from app.account_closures$q$), '1', 'W dalam masa tenggang hapus akun');

-- Relasi yang disapu: semua tabel dan view app.* yang bisa dibaca web atau api, diambil dari katalog.
-- kelas: space = kunci space_id, user = user_id, household = household_id/id rumah tangga, global = bukan data rumah tangga.
create temp table rel as
select c.relname::text as rel, c.oid as roid,
       case when exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'space_id' and a.attnum > 0 and not a.attisdropped) then 'space_id'
            when exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'user_id' and a.attnum > 0 and not a.attisdropped) then 'user_id'
            when c.relname = 'spaces' then 'id'
            when c.relname = 'households' then 'id'
            when c.relname = 'invitations' then 'household_id' end as keycol
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'app' and c.relkind in ('r', 'p', 'v')
   and (has_table_privilege('dompetku_web', c.oid, 'select') or has_table_privilege('dompetku_api', c.oid, 'select'));
alter table rel add column kelas text;
update rel set kelas = case when keycol in ('space_id') or rel = 'spaces' then 'space'
                            when keycol = 'user_id' then 'user'
                            when keycol is not null then 'household' else 'global' end;
select ok((select count(*) from rel) >= 50, 'katalog: ' || (select count(*) from rel) || ' tabel/view app.* terbaca web atau api');

-- Pengecualian tertulis: relasi yang bukan data rumah tangga.
create temp table rel_global (rel text primary key, alasan text not null);
insert into rel_global values
  ('holidays', 'kalender libur publik (RLS read_all), sama untuk semua rumah tangga'),
  ('settings', 'konfigurasi sistem (env, export_max_rows, owner_email, signup_mode, max_accounts), hak SELECT per kolom, bukan data rumah tangga'),
  ('signup_grants', 'undangan beta (izin rumah tangga baru): RLS admin_only, atau cocok GUC hash token milik fungsi DEFINER (beta_invite_peek/redeem); tanpa kunci rumah tangga; diuji di 65_batas_dua_orang.sql dan 70_undangan_beta.sql');
select is((select string_agg(rel, ',' order by rel) from rel where kelas = 'global' and rel not in (select rel from rel_global)), null,
          'setiap relasi tanpa kunci rumah tangga terdaftar sebagai pengecualian bersalasan');

-- Pengecualian "tabel tanpa data di data uji": hanya S (solo) untuk objek yang butuh dua anggota.
create temp table kosong_sah (rel text, actor text, alasan text not null, primary key (rel, actor));
insert into kosong_sah
select r, 'S', 'rumah tangga solo: tidak ada pasangan untuk patungan, pelunasan, saldo antar-anggota atau pembagian tujuan'
  from unnest(array['splits', 'split_shares', 'settlements', 'member_balances', 'goal_share_plans', 'goal_share_parts',
                    'space_agreements', 'space_agreement_parts']) r;

-- Rumah tangga tiap aktor (untuk kelas household).
create temp table rt as
select a as actor, tests.owner_val(null, format($q$select household_id from app.spaces where id = %L$q$, pg_temp.personal(pg_temp.uid_of(a))))::uuid as hh
  from unnest(array['N', 'F', 'P', 'Q', 'S', 'W']) a;

-- ===== B. Tabel =====
-- Sapuan: untuk tiap aktor, tiap relasi, tiap peran (web, api): jumlah baris terlihat dan jumlah yang kuncinya
-- bukan milik aktor. "Milik aktor" = ruang Pribadi sendiri + ruang Bersama rumah tangganya (space_id), dirinya sendiri
-- (user_id), rumah tangganya (household_id). Pribadi pasangan TIDAK termasuk.
create function pg_temp.sapu_tabel(p_actor text, p_role text) returns table (rel text, kelas text, terlihat bigint, asing bigint)
language plpgsql as $$
declare
  r record; v_uid uuid; v_allowed text; v_set text; v_out text;
begin
  v_uid := case when p_actor = 'NULL' then null else pg_temp.uid_of(p_actor) end;
  for r in select x.rel, x.kelas, x.keycol from pg_temp.rel x order by x.rel loop
    rel := r.rel; kelas := r.kelas;
    if r.kelas = 'global' then continue; end if;
    if p_actor = 'NULL' then
      v_allowed := 'null::uuid[]';
    elsif r.kelas = 'space' then
      v_allowed := format('array[%L, %L]::uuid[]', pg_temp.personal(v_uid), pg_temp.shared(v_uid));
    elsif r.kelas = 'user' then
      v_allowed := format('array[%L]::uuid[]', v_uid);
    else
      v_allowed := format('array[%L]::uuid[]', (select t.hh from rt t where t.actor = p_actor));
    end if;
    v_set := format($q$select count(*) || '/' || count(*) filter (where %I <> all(coalesce(%s, '{}'))) from app.%I$q$, r.keycol, v_allowed, r.rel);
    if p_role = 'web' then
      v_out := pg_temp.coba(v_uid, v_set, true);
    else
      v_out := pg_temp.coba(v_uid, v_set, true, 'api');
    end if;
    if v_out like 'err:%' then
      -- Ditolak (mis. tidak ada hak SELECT) = tidak terlihat sama sekali.
      terlihat := 0; asing := 0;
    else
      terlihat := split_part(substr(v_out, 4), '/', 1)::bigint;
      asing := split_part(substr(v_out, 4), '/', 2)::bigint;
    end if;
    return next;
  end loop;
end $$;

create temp table sapuan as
select a.actor, ro.role, s.rel, s.kelas, s.terlihat, s.asing
  from unnest(array['N', 'F', 'P', 'Q', 'S', 'W', 'NULL']) a(actor)
 cross join unnest(array['web', 'api']) ro(role)
 cross join lateral pg_temp.sapu_tabel(a.actor, ro.role) s;

select is((select count(*) from sapuan), (select count(*) * 14 from rel where kelas <> 'global'),
          'sapuan tabel: setiap relasi x 7 aktor x 2 peran dibaca');
select is((select string_agg(actor || '/' || role || '/' || rel || '=' || asing, ', ' order by actor, role, rel) from sapuan where asing > 0), null,
          'tabel: tidak ada satu baris pun milik rumah tangga lain (atau Pribadi pasangan) terbaca web/api oleh aktor mana pun');
select is((select count(*) from sapuan where actor = 'NULL' and terlihat > 0), 0::bigint, 'tabel: sesi tanpa pengguna tidak membaca satu baris pun');

-- Kontrol positif: sapuan memang melihat data. Tanpa ini, 0 baris asing bisa berarti "tidak melihat apa-apa".
-- Dihitung per aktor dan relasi dengan peran terbaik (beberapa relasi hanya terbaca api, bukan web).
insert into kosong_sah
select r, a, 'baris hanya ada selama akun dalam masa tenggang hapus (hanya W)'
  from unnest(array['N', 'F', 'P', 'Q', 'S']) a, (values ('account_closures'), ('separation_notices')) v(r)
union all
select 'invitations', a, 'undangan rumah tangga penuh sudah diterima dan dibersihkan; hanya S (solo) punya undangan tertunda'
  from unnest(array['N', 'F', 'P', 'Q']) a
union all
select 'wa_link_codes', a, 'kode tautan WhatsApp sekali pakai sudah diklaim dan dihapus; hanya S masih menyimpan satu kode'
  from unnest(array['N', 'F', 'P', 'Q']) a;
select is((select string_agg(s.actor || '/' || s.rel, ', ' order by s.actor, s.rel)
             from (select actor, rel, max(terlihat) as t from sapuan where actor in ('N', 'F', 'P', 'Q', 'S') group by 1, 2) s
            where s.t = 0 and not exists (select 1 from kosong_sah k where k.rel = s.rel and k.actor = s.actor)), null,
          'tabel: aktor sah melihat isi setiap relasi miliknya (kosong hanya yang tercatat bersalasan)');
select is((select string_agg(rel, ', ') from sapuan where actor = 'W' and role = 'web' and rel = 'account_closures' and terlihat = 0), null,
          'tabel: W melihat catatan penutupan akunnya sendiri');

-- ===== C. Fungsi api.* =====
select is((select string_agg(x, ', ') from pg_temp.argumen_tak_dikenal() x), null,
          'fungsi: setiap argumen id fungsi api.* terdaftar di peta id (fungsi baru wajib didaftarkan, tidak dilewati)');

-- Sidik jari data semua pemeran (isi tabel berkunci ruang/pengguna/rumah tangga), dihitung sebagai pemilik.
create function pg_temp.sidik() returns text language plpgsql as $$
declare
  r record; v_keys text; v_sql text; v_out text := '';
  v_spaces text; v_users text; v_hh text;
begin
  v_spaces := (select string_agg(quote_literal(pg_temp.personal(pg_temp.uid_of(a))) || ',' || quote_literal(pg_temp.shared(pg_temp.uid_of(a))), ',')
                 from unnest(array['N', 'P', 'S']) a);
  v_users := (select string_agg(quote_literal(pg_temp.uid_of(a)), ',') from unnest(array['N', 'F', 'P', 'Q', 'S']) a);
  v_spaces := v_spaces || ',' || quote_literal(pg_temp.personal(tests.f())) || ',' || quote_literal(pg_temp.personal(pg_temp.q()));
  v_hh := (select string_agg(quote_literal(hh), ',') from rt where actor in ('N', 'P', 'S'));
  for r in select x.rel, x.keycol, x.kelas from pg_temp.rel x where x.kelas <> 'global' order by x.rel loop
    v_sql := format($q$select coalesce(md5(string_agg(t::text, '|' order by t::text)), '-') from app.%I t where %I::text in (%s)$q$,
                    r.rel, r.keycol, case r.kelas when 'space' then v_spaces when 'user' then v_users else v_hh end);
    v_out := v_out || r.rel || '=' || tests.owner_val(null, v_sql) || ';';
  end loop;
  return md5(v_out);
end $$;

create temp table aktor (actor text primary key, tag text, rumah text);
insert into aktor values ('N', 'N', 'N'), ('F', 'F', 'N'), ('P', 'P', 'P'), ('Q', 'Q', 'P'), ('S', 'S', 'S');

create temp table hasil (att text, vic text, fn text, arg text, jenis text, res text, bocor boolean, ditolak boolean, kosong boolean);

-- Penanda dan id milik orang lain (id yang juga dimiliki aktor sendiri, mis. ruang Bersama, tidak dihitung).
create function pg_temp.bocor(p_att text, p_res text) returns boolean language sql as $$
  select exists (
    select 1 from aktor x, aktor me
     where me.actor = p_att and x.actor <> p_att
       and (p_res like '%RAHASIA-' || x.tag || '%'
            or (x.rumah <> me.rumah and p_res like '%BERSAMA-' || x.rumah || '%')
            or (x.rumah <> me.rumah and exists (select 1 from idm i
                        where i.actor = x.actor and i.k not in ('tag') and i.v ~ '^[0-9a-f-]{36}$'
                          and not exists (select 1 from idm j where j.actor = p_att and j.v = i.v)
                          and position(i.v in lower(p_res)) > 0))))
$$;

create function pg_temp.sapu_fungsi() returns void language plpgsql as $$
declare
  f record; a record; v record; v_sql text; v_res text; v_uid uuid; v_a text; v_b text;
begin
  for f in
    select p.oid, p.proname,
           coalesce((select array_agg(g.nm order by g.ord)
                       from unnest(p.proargnames[1:p.pronargs], p.proargtypes::oid[]) with ordinality g(nm, ty, ord)
                      where format_type(g.ty, null) in ('uuid', 'uuid[]') and g.nm <> 'p_client_id'), '{}') as uargs
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace and n.nspname = 'api' where p.prokind = 'f' order by p.proname
  loop
    for a in select actor, tag from aktor order by actor loop
      v_uid := pg_temp.uid_of(a.actor);
      v_sql := pg_temp.callsql(f.oid, a.actor, null, null, 'hasil');
      v_res := pg_temp.coba(v_uid, v_sql, false);
      insert into hasil values (a.actor, null, f.proname, null, 'sendiri', v_res, pg_temp.bocor(a.actor, v_res),
                                v_res like 'err:%', v_res in ('ok:', 'ok:[]', 'ok:null', 'ok:[null]'));
      foreach v_a in array f.uargs loop
        for v in select actor from aktor where actor <> a.actor order by actor loop
          v_b := pg_temp.val(v.actor, f.proname, v_a, 'uuid');
          -- Korban tidak punya objek itu (mis. solo tanpa pasangan) atau objeknya sama (ruang Bersama): bukan uji silang.
          if v_b = pg_temp.val(a.actor, f.proname, v_a, 'uuid') or v_b like 'null::%' then continue; end if;
          v_sql := pg_temp.callsql(f.oid, a.actor, v_a, v.actor, 'hasil');
          v_res := pg_temp.coba(v_uid, v_sql, true);
          insert into hasil values (a.actor, v.actor, f.proname, v_a, 'silang', v_res, pg_temp.bocor(a.actor, v_res),
                                    v_res like 'err:%', v_res in ('ok:', 'ok:[]', 'ok:null', 'ok:[null]'));
        end loop;
      end loop;
    end loop;
  end loop;
end $$;

create temp table sidik_awal as select pg_temp.sidik() as v;
select pg_temp.sapu_fungsi();
-- Fungsi yang panggilan sendirinya tidak bisa jalan dengan argumen sah dalam fixture ini; dibuktikan di berkas lain.
create temp table bukti_lain (fn text primary key, alasan text not null);
insert into bukti_lain values
  ('accept_invitation', 'berbasis token undangan (hash rahasia, bukan id); diuji di 02_undangan.sql dan 10_daftar_undangan.sql'),
  ('decline_invitation', 'berbasis token undangan; diuji di 02_undangan.sql'),
  ('invitation_peek', 'berbasis token undangan; diuji di 02_undangan.sql'),
  ('bootstrap_owner', 'hanya sekali untuk instalasi; diuji di 01_pendaftaran.sql'),
  ('cancel_account_deletion', 'hanya untuk akun dalam masa tenggang; diuji di 54_hapus_akun.sql'),
  ('create_beta_invite', 'hanya pengelola layanan dengan email nyata dan hash token; diuji di 65_batas_dua_orang.sql dan 70_undangan_beta.sql'),
  ('revoke_beta_invite', 'hanya pengelola layanan, id undangan nyata; diuji di 70_undangan_beta.sql'),
  ('create_waitlist_invite', 'hanya pengelola layanan, email dari daftar tunggu dan hash token nyata; diuji di 76_pilih_pendaftar.sql'),
  ('resend_beta_invite', 'hanya pengelola layanan, id dan hash token nyata; diuji di 70_undangan_beta.sql'),
  ('beta_invite_peek', 'berbasis token undangan beta (hash rahasia, bukan id); diuji di 70_undangan_beta.sql'),
  ('redeem_beta_invite', 'berbasis token undangan beta, akun sesuai email undangan; diuji di 70_undangan_beta.sql'),
  ('admin_set_signup_mode', 'hanya pengelola layanan, nilai mode nyata; diuji di 70_undangan_beta.sql'),
  ('admin_set_max_accounts', 'hanya pengelola layanan, angka batas nyata; diuji di 70_undangan_beta.sql'),
  ('leave_shared', 'memisahkan Bersama pasangan; diuji di 73_keluar_bersama.sql'),
  ('remove_partner', 'memisahkan Bersama pasangan (pemilik); diuji di 74_keluar_bersama_akun.sql'),
  ('leave_overview', 'ringkasan sebelum keluar, hanya Bersama yang belum ditutup; diuji di 73_keluar_bersama.sql'),
  ('join_partner', 'berbasis token undangan dan akun yang sudah ada; diuji di 74_keluar_bersama_akun.sql'),
  ('create_invitation', 'rumah tangga penuh = user_limit, solo sudah punya undangan terbuka (invitations_one_open); diuji di 02_undangan.sql');

select diag('fungsi: ' || (select count(*) from hasil where jenis = 'silang') || ' panggilan silang, '
            || (select count(*) from hasil where jenis = 'sendiri') || ' panggilan sendiri');
select is((select string_agg(att || '>' || vic || ' ' || fn || '.' || arg || ' => ' || left(res, 80), E'; ') from hasil
            where jenis = 'silang' and not ditolak and not kosong), null,
          'fungsi: setiap panggilan silang (argumen id milik orang lain, termasuk Pribadi pasangan) ditolak atau kosong');
select is((select string_agg(att || '>' || coalesce(vic, '-') || ' ' || fn || '.' || coalesce(arg, '-'), '; ') from hasil where bocor), null,
          'fungsi: tidak ada hasil yang memuat penanda atau id data rumah tangga lain, di panggilan sendiri maupun silang');
select is((select string_agg(fn, ', ' order by fn) from (select fn from hasil where jenis = 'sendiri' group by fn having bool_and(res not like 'ok:%')) z
            where fn not in (select fn from bukti_lain)), null,
          'fungsi: kontrol positif, setiap fungsi berhasil dipanggil sah oleh minimal satu pemeran (kecuali yang tercatat bersalasan)');
select is((select string_agg(fn, ', ') from bukti_lain where fn in (select fn from hasil where jenis = 'sendiri' group by fn having bool_or(res like 'ok:%'))), null,
          'fungsi: pengecualian bukti_lain basi dihapus bila fungsinya kini bisa dipanggil sah');
select is((select string_agg(p.proname, ', ' order by p.proname) from pg_proc p
            where p.pronamespace = 'api'::regnamespace and p.prokind = 'f'
              and exists (select 1 from unnest(p.proargnames[1:p.pronargs], p.proargtypes::oid[]) g(nm, ty)
                           where format_type(g.ty, null) in ('uuid', 'uuid[]') and g.nm <> 'p_client_id')
              and not exists (select 1 from hasil h where h.fn = p.proname and h.jenis = 'silang')), null,
          'fungsi: setiap fungsi beragumen id mendapat panggilan silang (tidak dilewati diam-diam)');
select ok((select count(distinct fn) from hasil where jenis = 'silang') >= 100, 'fungsi: lebih dari 100 fungsi diuji silang');
select is((select count(*) from (select distinct att, vic from hasil where jenis = 'silang') z), 20::bigint, 'fungsi: 20 pasangan penyerang-korban (termasuk pasangan satu rumah)');
select is((select count(*) from hasil where jenis = 'silang' and att = 'F' and vic = 'N' and not ditolak), (select count(*) from hasil where jenis = 'silang' and att = 'F' and vic = 'N' and kosong),
          'fungsi: pasangan (F terhadap Pribadi N) tidak berhasil mengambil apa pun');

select is(pg_temp.sidik(), (select v from sidik_awal), 'fungsi: sidik jari data semua pemeran sama sebelum dan sesudah semua panggilan silang');

-- ===== D. Tanpa sesi =====
create temp table tanpa_sesi (fn text, res text);
insert into tanpa_sesi
select p.proname, pg_temp.coba(null, pg_temp.callsql(p.oid, 'N', null, null, 'hasil'), false)
  from pg_proc p where p.pronamespace = 'api'::regnamespace and p.prokind = 'f';
create temp table tanpa_sesi_sah (fn text primary key, alasan text not null);
insert into tanpa_sesi_sah values
  ('invitation_peek', 'dibuka dengan token undangan sebelum punya akun; hasil tanpa token valid kosong atau ditolak, diuji di 02_undangan.sql'),
  ('decline_invitation', 'token undangan, sebelum punya akun'),
  ('accept_invitation', 'token undangan, sebelum punya akun'),
  ('bootstrap_owner', 'dijaga mode pendaftaran, owner_email (instalasi kosong) atau izin rumah tangga dari pengelola, dan batas akun'),
  ('list_archives', 'tanpa sesi: daftar kosong (my_space_ids kosong)'),
  ('separation_notices', 'tanpa sesi: daftar kosong (user kosong)'),
  ('beta_invite_peek', 'dibuka dengan token undangan beta sebelum punya akun; tanpa token valid ditolak (invitation_not_found), diuji di 70_undangan_beta.sql');
select is((select string_agg(fn || ' => ' || left(res, 80), '; ' order by fn) from tanpa_sesi
            where res like 'ok:%' and res not in ('ok:', 'ok:[]', 'ok:null', 'ok:[null]') and fn not in (select fn from tanpa_sesi_sah)), null,
          'tanpa sesi: semua fungsi api.* ditolak atau kosong (kecuali token undangan, bersalasan)');
select is((select count(*) from tanpa_sesi), (select count(*) from pg_proc p where p.pronamespace = 'api'::regnamespace and p.prokind = 'f'),
          'tanpa sesi: setiap fungsi api.* dicoba');

select * from finish();
rollback;
