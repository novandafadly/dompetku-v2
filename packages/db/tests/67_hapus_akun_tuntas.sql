-- pgTAP: hapus akun yang tuntas (PR 2 rancangan #131; migrasi 0167). Pendaftaran produksi tutup; tes ini
-- membuka pendaftaran lewat pengaturan resmi di transaksinya (support/rumah-tangga.sql), lalu membuktikan:
--   1. akun dengan semua fitur terhapus tanpa galat (saham beli/jual, talangan + penggantian, subkategori
--      kembar, utang, tujuan, tagihan, anggaran, trip, struk, aset, patungan, setoran): setiap tabel
--      ber-space_id (dari katalog) kosong untuk ruangnya, kecuali space_members;
--   2. catatan Bersama pasangan utuh (jumlah entri dan saldo sama, pasangan masih bisa membaca);
--   3. private.dq_run tanpa pelanggaran galat; DQ04b tetap menangkap kaki setoran yang hilang milik akun aktif;
--   4. dua akun jatuh tempo, satu gagal: yang lain selesai, yang gagal belum ditandai dan tidak setengah hapus,
--      DQ23 menghitungnya setelah 24 jam, dan job berikutnya menyelesaikannya;
--   5. email undangan (dicabut, dikirim ulang, dipakai) diganti; undangan orang lain tidak berubah;
--   6. Bersama pengguna Sendiri kosong; Bersama pasangan utuh saat satu orang pergi, kosong saat keduanya pergi;
--   7. split_ctx/stock_ctx kosong sesudah job, penghapusan saham langsung tetap ditolak;
--   8. hak EXECUTE fungsi baru; rumah tangga lain tidak berubah;
--   9. job malam materialize_bills dan net_worth_snapshot terisolasi per tagihan/ruang, kegagalan terhitung
--      di DQ24, dan job berikutnya mengejar.
-- ID: B1, B13
\set ON_ERROR_STOP 1
begin;
select * from no_plan();

select tests.fixture();
select tests.clock_at('2026-03-20 10:00+07');
\ir support/rumah-tangga.sql

select pg_temp.buka_pendaftaran();
select pg_temp.seed(tests.n(), tests.f(), 'N');
select pg_temp.seed(tests.f(), null, 'F', false);
select pg_temp.rumah_tangga(pg_temp.p(), 'Putri', pg_temp.q(), 'Qori');
select pg_temp.seed(pg_temp.p(), pg_temp.q(), 'P');
select pg_temp.seed(pg_temp.q(), null, 'Q', false);
select pg_temp.rumah_tangga(pg_temp.s(), 'Sari', null, null);
select pg_temp.seed(pg_temp.s(), null, 'S');

-- ===== Alat bantu =====
create function pg_temp.owner_err(p_sql text) returns text language plpgsql as $$
declare v_state text; v_msg text;
begin
  perform tests.owner_exec(null, p_sql);
  return 'ok';
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
  return v_state || ':' || v_msg;
end $$;
-- Tabel ber-space_id (dari katalog) yang masih berisi baris untuk satu ruang; space_members memang dipertahankan.
create function pg_temp.sisa(p_space uuid) returns text language sql as $$
  select coalesce(tests.owner_val(null, format($q$
    select string_agg(t.relname || '=' || t.cnt, ',' order by t.relname) from (
      select c.relname,
             (xpath('/row/c/text()', query_to_xml(format('select count(*) c from app.%%I where space_id = %%L', c.relname, %L), false, true, '')))[1]::text::int cnt
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
        join pg_attribute a on a.attrelid = c.oid and a.attname = 'space_id' and not a.attisdropped
       where n.nspname = 'app' and c.relkind in ('r', 'p') and c.relname <> 'space_members') t
     where t.cnt > 0$q$, p_space)), '')
$$;
create function pg_temp.dq_galat() returns text language sql as $$
  select coalesce(tests.worker_val(null, $q$select string_agg(check_id || '=' || violations, ',' order by check_id)
                                           from jobs.dq_reconcile() where severity = 'error' and violations > 0$q$), '')
$$;
create function pg_temp.dq(p_id text) returns text language sql as $$
  select tests.worker_val(null, format($q$select violations from jobs.dq_reconcile() where check_id = %L$q$, p_id))
$$;
create function pg_temp.hitung(p_sql text) returns text language sql as $$ select tests.owner_val(null, p_sql) $$;
create function pg_temp.purge() returns text language sql as $$
  select tests.worker_val(null, 'select jobs.purge_closed_accounts()')
$$;

select pg_temp.personal(tests.f()) as fp, pg_temp.shared(tests.n()) as sh_n,
       pg_temp.personal(pg_temp.q()) as qp, pg_temp.personal(pg_temp.p()) as pp, pg_temp.shared(pg_temp.p()) as sh_p,
       pg_temp.personal(pg_temp.s()) as sp, pg_temp.shared(pg_temp.s()) as sh_s,
       pg_temp.personal(tests.n()) as np \gset

-- ===== Fitur tambahan milik F yang dulu menggagalkan penghapusan =====
-- Subkategori kembar (nama sama di bawah dua induk), talangan + penggantiannya, setoran ke Bersama.
select pg_temp.cat(tests.f(), :'fp', 'Induk A') as ia, pg_temp.cat(tests.f(), :'fp', 'Induk B') as ib \gset
select tests.web_val(tests.f(), format($q$select api.create_category(gen_random_uuid(), %L, 'expense', 'Lainnya', 'ForkKnife', %L)$q$, :'fp', :'ia'));
select tests.web_val(tests.f(), format($q$select api.create_category(gen_random_uuid(), %L, 'expense', 'Lainnya', 'ForkKnife', %L)$q$, :'fp', :'ib'));
select pg_temp.hitung(format($q$select count(*) from app.categories where space_id = %L and name = 'Lainnya' and parent_id is not null$q$, :'fp')) as kembar \gset
select is(:'kembar'::text, '2'::text, 'F punya dua subkategori bernama sama di bawah induk berbeda');
select pg_temp.hitung(format($q$select id from app.entries where space_id = %L and description like '%%talangan' and kind = 'expense' limit 1$q$, :'fp')) as talangan \gset
select pg_temp.hitung(format($q$select id from app.accounts where space_id = %L and name = 'BCA RAHASIA-F'$q$, :'fp')) as fbca \gset
select tests.web_val(tests.f(), format($q$select api.create_reimbursement(gen_random_uuid(), %L, %L, 20000, '2026-03-19')$q$, :'talangan', :'fbca'));
select pg_temp.hitung(format($q$select count(*) from app.entries where space_id = %L and kind = 'reimbursement'$q$, :'fp')) as ganti \gset
select is(:'ganti'::text, '1'::text, 'F punya entri penggantian talangan');
select pg_temp.hitung(format($q$select id from app.accounts where space_id = %L and name like 'Kas Bersama BERSAMA-N'$q$, :'sh_n')) as kasn \gset
select pg_temp.hitung(format($q$select count(*) from app.entries where space_id = %L and kind = 'space_transfer'$q$, :'sh_n')) as st0 \gset
select tests.web_val(tests.f(), format($q$select api.create_transfer(gen_random_uuid(), %L, %L, %L, 50000, 0, '2026-03-19')$q$, :'fp', :'fbca', :'kasn'));
select is(pg_temp.hitung(format($q$select count(*) from app.entries where space_id = %L and kind = 'space_transfer'$q$, :'sh_n'))::int, :'st0'::int + 1,
  'F menyetor ke Bersama: satu kaki space_transfer baru di Bersama');
select is(pg_temp.hitung(format($q$select count(*) from app.stock_trades where space_id = %L$q$, :'fp')) >= '1', 't', 'F punya transaksi saham');
-- Undangan orang lain (S solo) dicatat untuk dibandingkan; undangan F: dicabut dan dikirim ulang ke email yang sama.
select pg_temp.hitung($q$select string_agg(i.id || ':' || i.email, ',' order by i.id) from app.invitations i where i.email like 'undang-s%'$q$) as inv_s \gset
select pg_temp.hitung($q$select count(*) from app.invitations$q$) as inv_n \gset
select tests.owner_exec(null, format($q$insert into app.invitations (household_id, email, token_hash, created_by, created_at, expires_at, revoked_at, revoke_reason)
  select s.household_id, 'faridapasangan@example.test', pg_catalog.sha256('cabut'::bytea), %L, app.now(), app.now() + interval '72 hours', app.now(), 'revoked'
    from app.spaces s where s.id = %L$q$, tests.n(), :'sh_n'));
select tests.owner_exec(null, format($q$insert into app.invitations (household_id, email, token_hash, created_by, created_at, expires_at)
  select s.household_id, 'faridapasangan@example.test', pg_catalog.sha256('ulang'::bytea), %L, app.now(), app.now() + interval '72 hours'
    from app.spaces s where s.id = %L$q$, tests.n(), :'sh_n'));
-- Email Farida sungguhan (akun F) dipakai pada kedua undangan di atas.
select tests.owner_exec(null, $q$update app.invitations set email = (select u.email from auth."user" u where u.id = '22222222-2222-2222-2222-222222222222')
  where email = 'faridapasangan@example.test'$q$);
select is(pg_temp.hitung($q$select count(*) from app.invitations i where i.used_by = '22222222-2222-2222-2222-222222222222'
                         or i.email = (select u.email from auth."user" u where u.id = '22222222-2222-2222-2222-222222222222')$q$), '3',
  'tiga undangan menyangkut email F: dipakai, dicabut, dikirim ulang');

-- Sidik jari rumah tangga lain (P+Q dan S) sebelum apa pun dihapus: dibandingkan di bagian 8.
create function pg_temp.sidik(p_spaces uuid[]) returns text language sql as $$
  select tests.owner_val(null, format($q$select md5(coalesce(string_agg(x.t, ',' order by x.t), '')) from (
      select 'e:' || e.id || ':' || e.version || ':' || coalesce(e.voided_at::text, '-') as t from app.entries e where e.space_id = any (%L::uuid[])
      union all select 'a:' || a.id || ':' || a.name || ':' || coalesce(a.archived_at::text, '-') from app.accounts a where a.space_id = any (%L::uuid[])
      union all select 'g:' || g.id || ':' || g.name from app.goals g where g.space_id = any (%L::uuid[])
      union all select 'b:' || b.id from app.bills b where b.space_id = any (%L::uuid[])
      union all select 'p:' || sp.id from app.splits sp where sp.space_id = any (%L::uuid[])) x$q$,
    p_spaces, p_spaces, p_spaces, p_spaces, p_spaces))
$$;

-- ===== 9. Job malam terisolasi (dijalankan lebih dulu: jam +40 hari memajukan periode tagihan) =====
select tests.clock(interval '40 days');
select pg_temp.hitung($q$select count(*) from app.bill_occurrences$q$)::int as occ0 \gset
-- Galat dipicu hanya untuk tagihan Pribadi P.
select tests.owner_exec(null, format($q$create function app.tg_racun_uji() returns trigger language plpgsql as $f$
  begin raise exception using errcode = 'DK500', message = 'racun_uji'; end $f$;
  create trigger racun before insert on app.bill_occurrences for each row when (new.space_id = %L) execute function app.tg_racun_uji()$q$, :'pp'));
select pg_temp.hitung(format($q$select count(*) from app.bill_occurrences where space_id = %L$q$, :'np')) as occ_n0 \gset
select pg_temp.hitung(format($q$select count(*) from app.bill_occurrences where space_id = %L$q$, :'pp')) as occ_p0 \gset
select cmp_ok(tests.worker_val(null, 'select jobs.materialize_bills()')::int, '>', 0, 'materialize_bills: job selesai walau satu ruang bergalat (tidak raise)');
select cmp_ok(pg_temp.hitung(format($q$select count(*) from app.bill_occurrences where space_id = %L$q$, :'np'))::int, '>', :'occ_n0'::int,
  'rumah tangga lain tetap mendapat kemunculan tagihan baru');
select is(pg_temp.hitung(format($q$select count(*) from app.bill_occurrences where space_id = %L$q$, :'pp')), :'occ_p0',
  'ruang yang gagal tidak berubah (tidak setengah jalan)');
select is(pg_temp.hitung($q$select value from app.settings where key = 'gagal_materialize_bills'$q$), '1', 'kegagalan tercatat: 1 tagihan');
select is(pg_temp.dq('DQ24'), '1', 'DQ24 menghitung tagihan yang gagal');
select tests.owner_exec(null, 'drop trigger racun on app.bill_occurrences');
select cmp_ok(tests.worker_val(null, 'select jobs.materialize_bills()')::int, '>', 0, 'materialize_bills: job berikutnya mengejar ruang yang gagal');
select cmp_ok(pg_temp.hitung(format($q$select count(*) from app.bill_occurrences where space_id = %L$q$, :'pp'))::int, '>', :'occ_p0'::int,
  'ruang yang tadi gagal kini punya kemunculan baru');
select is(pg_temp.hitung($q$select count(*) from app.settings where key = 'gagal_materialize_bills'$q$), '0', 'tanda kegagalan hilang sesudah run tuntas');
select is(pg_temp.dq('DQ24'), '0', 'DQ24 kembali nol');
select is(tests.worker_val(null, 'select jobs.materialize_bills()'), '0', 'run ketiga idempoten (tanpa kemunculan baru)');

-- Snapshot kekayaan bersih: galat dipicu untuk ruang Pribadi P.
select tests.owner_exec(null, format($q$create trigger racun before insert on app.net_worth_snapshots for each row
  when (new.space_id = %L) execute function app.tg_racun_uji()$q$, :'pp'));
select pg_temp.hitung($q$select count(*) from app.nw_dirty$q$) as kotor0 \gset
select cmp_ok(:'kotor0'::int, '>', 0, 'ada ruang bertanda kotor sebelum job snapshot');
select cmp_ok(tests.worker_val(null, 'select jobs.net_worth_snapshot()')::int, '>', 0, 'net_worth_snapshot: job selesai walau satu ruang bergalat');
select is(pg_temp.hitung(format($q$select count(*) from app.net_worth_snapshots where space_id = %L$q$, :'pp')), '0', 'ruang yang gagal tidak punya snapshot');
select cmp_ok(pg_temp.hitung(format($q$select count(*) from app.net_worth_snapshots where space_id = %L$q$, :'np'))::int, '>', 0, 'rumah tangga lain mendapat snapshot');
select is(pg_temp.hitung(format($q$select count(*) from app.nw_dirty where space_id = %L$q$, :'pp')), '1', 'ruang yang gagal tetap bertanda kotor');
select is(pg_temp.hitung(format($q$select count(*) from app.nw_dirty where space_id = %L$q$, :'np')), '0', 'ruang yang berhasil tidak lagi kotor');
select is(pg_temp.hitung($q$select value from app.settings where key = 'gagal_net_worth_snapshot'$q$), '1', 'kegagalan tercatat: 1 ruang');
select is(pg_temp.dq('DQ24'), '1', 'DQ24 menghitung ruang yang gagal');
select tests.owner_exec(null, 'drop trigger racun on app.net_worth_snapshots; drop function app.tg_racun_uji()');
select cmp_ok(tests.worker_val(null, 'select jobs.net_worth_snapshot()')::int, '>', 0, 'net_worth_snapshot: job berikutnya mengejar');
select cmp_ok(pg_temp.hitung(format($q$select count(*) from app.net_worth_snapshots where space_id = %L$q$, :'pp'))::int, '>', 0, 'ruang yang tadi gagal kini punya snapshot');
select is(pg_temp.hitung($q$select count(*) from app.nw_dirty$q$), '0', 'semua tanda kotor terhapus sesudah run tuntas');
select is(pg_temp.dq('DQ24'), '0', 'DQ24 nol sesudah job mengejar');

-- ===== Sidik jari rumah tangga lain sebelum penghapusan pertama =====
select pg_temp.sidik(array[:'qp'::uuid, :'pp'::uuid, :'sh_p'::uuid]) as sidik_p0,
       pg_temp.sidik(array[:'sp'::uuid, :'sh_s'::uuid]) as sidik_s0 \gset
select pg_temp.hitung(format($q$select count(*) || ':' || coalesce(sum(l.amount), 0) from app.entries e
  join app.entry_lines l on l.entry_id = e.id where e.space_id = %L$q$, :'sh_n')) as bersama_n0 \gset

-- ===== 1-3. F menghapus akun (semua fitur) =====
select tests.clock_at('2026-03-20 10:00+07');
-- 0175: permintaan hapus akun lewat API kini membekukan Bersama (diuji di 74_keluar_bersama_akun.sql). Di sini baris permintaan ditulis langsung: jalur purge untuk Bersama yang masih berdua (permintaan lama dari sebelum 0175).
select tests.owner_exec(null, format($q$insert into app.account_closures (user_id, requested_at, purge_after) values (%L, app.now(), app.now() + interval '30 days')$q$, tests.f()));
select tests.clock_at('2026-04-19 11:00+07');
select is(pg_temp.purge(), '1', 'job memproses akun F (saham, talangan + penggantian, subkategori kembar)');
select is(pg_temp.sisa(:'fp'), '', 'tidak ada tabel ber-space_id yang menyisakan baris Pribadi F');
select is(pg_temp.hitung($q$select anonymized_at is not null from app.account_closures where user_id = '22222222-2222-2222-2222-222222222222'$q$), 'true', 'F ditandai selesai');
select is(pg_temp.hitung(format($q$select count(*) || ':' || coalesce(sum(l.amount), 0) from app.entries e
  join app.entry_lines l on l.entry_id = e.id where e.space_id = %L$q$, :'sh_n')), :'bersama_n0'::text,
  'Bersama N: jumlah kaki dan saldo sama sebelum dan sesudah');
select cmp_ok(tests.web_val(tests.n(), format($q$select count(*) from app.entries where space_id = %L$q$, :'sh_n'))::int, '>', 0,
  'pasangan masih membaca catatan Bersama');
select is(pg_temp.hitung(format($q$select count(*) from app.entries e where e.space_id = %L and e.kind = 'space_transfer'$q$, :'sh_n'))::int, :'st0'::int + 1,
  'kaki setoran F tetap ada di Bersama');
select is(pg_temp.dq_galat(), '', 'dq_run: tanpa pelanggaran galat sesudah penghapusan F');
select is(pg_temp.dq('DQ04b'), '0', 'DQ04b nol: kaki tunggal milik akun terhapus diterima');
select is(pg_temp.hitung('select count(*) from private.split_ctx') || pg_temp.hitung('select count(*) from private.stock_ctx'), '00',
  'split_ctx dan stock_ctx kosong sesudah job');
select is(pg_temp.owner_err(format($q$delete from app.entries where space_id = %L and stock_trade_id is not null$q$, :'np')), 'DK422:stock_account_trade_only',
  'menghapus transaksi saham langsung tanpa konteks tetap ditolak');
-- Undangan: tidak ada email F tersisa; undangan lain tidak berubah.
select is(pg_temp.hitung($q$select count(*) from app.invitations where email like 'farida%' or email = 'farida@example.test'$q$), '0', 'tidak ada email F tersisa di undangan');
select is(pg_temp.hitung($q$select count(*) from app.invitations i where i.email like 'hapus-%@dompetku.invalid'$q$), '3',
  'tiga undangan F diganti (dipakai, dicabut, dikirim ulang)');
select is(pg_temp.hitung($q$select string_agg(i.id || ':' || i.email, ',' order by i.id) from app.invitations i where i.email like 'undang-s%'$q$), :'inv_s',
  'undangan orang lain tidak berubah');
select is(pg_temp.hitung($q$select count(*) from app.invitations$q$), ((:'inv_n')::int + 2)::text, 'jumlah undangan tidak berkurang (hanya email diganti)');
select is(pg_temp.hitung($q$select count(*) from app.ai_usage where user_id = '22222222-2222-2222-2222-222222222222'$q$) ||
          pg_temp.hitung($q$select count(*) from app.rate_hits where user_id = '22222222-2222-2222-2222-222222222222'$q$) ||
          pg_temp.hitung($q$select count(*) from app.price_refresh_requests where requested_by = '22222222-2222-2222-2222-222222222222'$q$), '000',
  'kuota AI, batas laju, dan permintaan harga milik F dibersihkan');
select is(pg_temp.sidik(array[:'qp'::uuid, :'pp'::uuid, :'sh_p'::uuid]), :'sidik_p0', 'rumah tangga P+Q tidak berubah');
select is(pg_temp.sidik(array[:'sp'::uuid, :'sh_s'::uuid]), :'sidik_s0', 'rumah tangga S tidak berubah');

-- ===== 4 & 6. S dan Q jatuh tempo, penghapusan Q gagal =====
select tests.clock_at('2026-04-19 11:00+07');
-- 0175: permintaan hapus akun lewat API kini membekukan Bersama (diuji di 74_keluar_bersama_akun.sql). Di sini baris permintaan ditulis langsung: jalur purge untuk Bersama yang masih berdua (permintaan lama dari sebelum 0175).
select tests.owner_exec(null, format($q$insert into app.account_closures (user_id, requested_at, purge_after) values (%L, app.now(), app.now() + interval '30 days')$q$, pg_temp.s()));
-- 0175: permintaan hapus akun lewat API kini membekukan Bersama (diuji di 74_keluar_bersama_akun.sql). Di sini baris permintaan ditulis langsung: jalur purge untuk Bersama yang masih berdua (permintaan lama dari sebelum 0175).
select tests.owner_exec(null, format($q$insert into app.account_closures (user_id, requested_at, purge_after) values (%L, app.now(), app.now() + interval '30 days')$q$, pg_temp.q()));
select tests.owner_exec(null, format($q$create function app.tg_racun_uji() returns trigger language plpgsql as $f$
  begin raise exception using errcode = 'DK500', message = 'racun_uji'; end $f$;
  create trigger racun before delete on app.contacts for each row when (old.space_id = %L) execute function app.tg_racun_uji()$q$, :'qp'));
select pg_temp.hitung(format($q$select count(*) from app.entries where space_id = %L$q$, :'qp')) as qe0 \gset
select tests.clock_at('2026-05-19 12:00+07');
select is(pg_temp.purge(), '1', 'dua akun jatuh tempo, satu gagal: satu selesai');
select is(pg_temp.hitung($q$select anonymized_at is not null from app.account_closures where user_id = '66666666-6666-6666-6666-666666666666'$q$), 'true', 'S selesai');
select is(pg_temp.hitung($q$select anonymized_at is null from app.account_closures where user_id = '55555555-5555-5555-5555-555555555555'$q$), 'true', 'Q yang gagal belum ditandai selesai');
select is(pg_temp.hitung(format($q$select count(*) from app.entries where space_id = %L$q$, :'qp')), :'qe0', 'Pribadi Q tidak setengah terhapus');
select is(pg_temp.hitung($q$select count(*) from auth."user" where id = '55555555-5555-5555-5555-555555555555' and email not like 'hapus-%'$q$), '1', 'Q belum dianonimkan');
select is(pg_temp.sisa(:'sp'), '', 'Pribadi S kosong');
select is(pg_temp.sisa(:'sh_s'), '', 'Bersama pengguna Sendiri (S tanpa anggota lain) kosong');
select is(pg_temp.dq('DQ23'), '0', 'DQ23 nol: Q baru lewat jadwal kurang dari 24 jam');
select tests.clock_at('2026-05-20 13:00+07');
select is(pg_temp.purge(), '0', 'masih gagal besoknya, tidak ada yang selesai');
select is(pg_temp.dq('DQ23'), '1', 'DQ23 menghitung penutupan akun macet lebih dari 24 jam');
select cmp_ok(pg_temp.hitung(format($q$select count(*) from app.entries where space_id = %L$q$, :'sh_p'))::int, '>', 0, 'Bersama P utuh selama Q belum terhapus');
select tests.owner_exec(null, 'drop trigger racun on app.contacts; drop function app.tg_racun_uji()');
select is(pg_temp.purge(), '1', 'sesudah penyebab dilepas, job berikutnya menyelesaikan Q');
select is(pg_temp.dq('DQ23'), '0', 'DQ23 nol sesudah Q selesai');
select is(pg_temp.sisa(:'qp'), '', 'Pribadi Q kosong');
select cmp_ok(pg_temp.hitung(format($q$select count(*) from app.entries where space_id = %L$q$, :'sh_p'))::int, '>', 0, 'Bersama P tetap utuh saat hanya Q yang pergi');
select is(tests.web_val(pg_temp.p(), format($q$select count(*) > 0 from app.accounts where space_id = %L$q$, :'sh_p')), 'true', 'P masih membaca Bersama');
select is(pg_temp.dq_galat(), '', 'dq_run: tanpa pelanggaran galat sesudah S dan Q');
-- P (anggota terakhir) menghapus akun: Bersama ikut kosong.
select is(pg_temp.hitung(format($q$select count(*) from app.space_agreement_parts where space_id = %L$q$, :'sh_p')), '4',
  'kesepakatan setoran Bersama P masih ada selama satu anggotanya aktif');
-- 0175: permintaan hapus akun lewat API kini membekukan Bersama (diuji di 74_keluar_bersama_akun.sql). Di sini baris permintaan ditulis langsung: jalur purge untuk Bersama yang masih berdua (permintaan lama dari sebelum 0175).
select tests.owner_exec(null, format($q$insert into app.account_closures (user_id, requested_at, purge_after) values (%L, app.now(), app.now() + interval '30 days')$q$, pg_temp.p()));
select tests.clock_at('2026-06-19 14:00+07');
select is(pg_temp.purge(), '1', 'P (anggota terakhir) terhapus');
select is(pg_temp.sisa(:'pp'), '', 'Pribadi P kosong');
select is(pg_temp.sisa(:'sh_p'), '', 'Bersama kosong setelah SEMUA anggotanya terhapus');
select is(pg_temp.hitung(format($q$select (select count(*) from app.space_agreements where space_id = %L)
  + (select count(*) from app.space_agreement_parts where space_id = %L)$q$, :'sh_p', :'sh_p')), '0',
  'kedua tabel kesepakatan ikut kosong');
select is(pg_temp.dq_galat(), '', 'dq_run: tanpa pelanggaran galat sesudah semua pasangan terhapus');
select is(pg_temp.hitung('select count(*) from private.split_ctx') || pg_temp.hitung('select count(*) from private.stock_ctx'), '00',
  'split_ctx dan stock_ctx kosong sesudah semua job');
select is(pg_temp.hitung(format($q$select count(*) from app.spaces where id in (%L, %L, %L)$q$, :'pp', :'sh_p', :'sh_s')), '3',
  'baris ruang tetap ada (tanpa data pribadi)');

-- ===== 3b. Kontrol DQ04b: kaki setoran yang hilang milik akun yang MASIH aktif tetap pelanggaran =====
-- Setoran N (aktif) ke Bersama: hapus kaki Bersama saja.
select pg_temp.hitung(format($q$select id from app.accounts where space_id = %L and name = 'BCA RAHASIA-N'$q$, :'np')) as nbca \gset
select pg_temp.hitung(format($q$select id from app.accounts where space_id = %L and name like 'Kas Bersama BERSAMA-N'$q$, :'sh_n')) as nkas \gset
select tests.web_val(tests.n(), format($q$select api.create_transfer(gen_random_uuid(), %L, %L, %L, 30000, 0, '2026-03-19')$q$, :'np', :'nbca', :'nkas'));
select is(pg_temp.dq('DQ04b'), '0', 'sebelum dirusak: DQ04b nol');
select tests.owner_exec(null, format($q$select set_config('dompetku.purge', 'on', true);
  insert into private.split_ctx (xid) values (pg_catalog.pg_current_xact_id());
  delete from app.entries e where e.space_id = %L and e.kind = 'space_transfer' and e.created_by = %L
    and exists (select 1 from app.entry_lines l where l.entry_id = e.id and abs(l.amount) = 30000)$q$, :'sh_n', tests.n()));
select is(pg_temp.dq('DQ04b'), '1', 'satu kaki hilang milik akun aktif tetap dihitung DQ04b');

-- ===== 8. Hak EXECUTE =====
select is(tests.owner_val(null, $q$select string_agg(distinct r.rolname, ',' order by r.rolname) from pg_proc p
            cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
            join pg_roles r on r.oid = a.grantee
           where p.oid in ('private.purge_space_rows(uuid)'::regprocedure, 'private.purge_dead_shared(uuid)'::regprocedure)
             and a.privilege_type = 'EXECUTE'$q$), 'dompetku_owner',
  'hanya dompetku_owner yang boleh menjalankan fungsi isi ruang (web, api, worker, auditor tidak)');
select is(tests.owner_val(null, $q$select count(*) from pg_proc p where p.oid in ('private.purge_space_rows(uuid)'::regprocedure,
            'private.purge_dead_shared(uuid)'::regprocedure) and (p.proacl is null
            or exists (select 1 from aclexplode(p.proacl) a where a.grantee = 0))$q$), '0', 'fungsi baru tidak bisa dieksekusi PUBLIC');
select is(tests.owner_val(null, $q$select p.proowner::regrole::text from pg_proc p where p.oid = 'private.purge_space_rows(uuid)'::regprocedure$q$), 'dompetku_owner',
  'purge_space_rows milik dompetku_owner');
select is(tests.owner_val(null, $q$select p.proowner::regrole::text from pg_proc p where p.oid = 'private.dq_run()'::regprocedure$q$), 'dompetku_auditor',
  'dq_run tetap milik dompetku_auditor');
select is(pg_temp.owner_err(format($q$select private.purge_personal_space(%L)$q$, :'sh_n')), 'DK422:not_personal_space',
  'purge_personal_space tetap menolak ruang selain Pribadi');

select * from finish();
rollback;
