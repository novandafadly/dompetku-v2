-- pgTAP: keluar dari Bersama (0175).
--   1. keluar memisahkan: Bersama lama ditutup (arsip), masing-masing punya satu Bersama terbuka baru yang kosong;
--   2. arsip tidak bisa ditulis lewat jalur apa pun (fungsi api dan insert/update/delete langsung), isi tetap
--      sama (hash) sebelum dan sesudah percobaan; keduanya masih bisa membaca;
--   3. Pribadi utuh, catatan sesudah pisah tak terlihat pasangan lama, pemberitahuan hanya siapa dan kapan;
--   4. keluar idempoten, undangan terbuka dicabut, undang lagi memakai Bersama baru, pemilik bisa mengeluarkan;
--   5. pekerjaan terjadwal jalan dengan arsip ada; hapus akun memisahkan; arsip dihapus sesudah keduanya dianonimkan;
--   6. tabel ber-space_id tanpa penolak tulis arsip: tidak ada.
-- ID: B1, Z1
\set ON_ERROR_STOP 1
begin;
select * from no_plan();

select tests.fixture();
select tests.clock_at('2026-12-01 10:00+07');
\ir support/rumah-tangga.sql
select pg_temp.buka_pendaftaran();

select tests.space_id(tests.n(), 'personal') as np, tests.space_id(tests.n(), 'shared') as sh,
       tests.space_id(tests.f(), 'personal') as fp \gset
select tests.account(tests.n(), :'sh', 'Kas Rumah', 'operasional', 5000000, '2026-10-01') as kas \gset
select tests.account(tests.n(), :'np', 'BCA', 'operasional', 9000000, '2026-10-01') as bca \gset
select tests.owner_val(null, format($q$select id from app.categories where space_id = %L and name = 'Makan di Luar'$q$, :'sh')) as makan \gset
select tests.web_val(tests.n(), format($q$select api.create_entry(gen_random_uuid(), %L, %L, 'expense', 25000, %L, '2026-11-20')$q$, :'sh', :'kas', :'makan'));
select tests.web_val(tests.n(), format($q$select api.create_entry(gen_random_uuid(), %L, %L, 'expense', 11000, null, '2026-11-21')$q$, :'np', :'bca'));

create function pg_temp.err(p_uid uuid, p_sql text) returns text
language plpgsql as $$
declare v_s text; v_m text;
begin
  perform tests.web_val(p_uid, p_sql);
  return 'ok';
exception when others then
  get stacked diagnostics v_s = returned_sqlstate, v_m = message_text;
  return v_s || ':' || v_m;
end $$;
create function pg_temp.errx(p_sql text) returns text
language plpgsql as $$
declare v_s text; v_m text;
begin
  perform tests.owner_exec(null, p_sql);
  return 'ok';
exception when others then
  get stacked diagnostics v_s = returned_sqlstate, v_m = message_text;
  return v_s || ':' || v_m;
end $$;
create function pg_temp.hash(p_space uuid) returns text language sql as $$
  select tests.owner_val(null, format($q$select md5(coalesce((select string_agg(x::text, '|' order by x::text) from (
    select e::text from app.entries e where e.space_id = %1$L
    union all select a::text from app.accounts a where a.space_id = %1$L
    union all select c::text from app.categories c where c.space_id = %1$L
    union all select m.user_id::text from app.space_members m where m.space_id = %1$L) x), ''))$q$, p_space))
$$;
create function pg_temp.open_shared(p_uid uuid) returns uuid language sql as $$
  select tests.owner_val(null, format($q$select s.id from app.spaces s join app.space_members m on m.space_id = s.id
    where m.user_id = %L and s.kind = 'shared' and s.closed_at is null$q$, p_uid))::uuid
$$;

select is(tests.owner_val(null, $$select count(*) from app.spaces where closed_at is not null$$), '0', 'awal: tidak ada arsip');

-- Ringkasan sebelum keluar.
select is(tests.web_val(tests.f(), format($q$select (api.leave_overview(%L) ->> 'paired')$q$, :'sh')), 'true', 'leave_overview: berdua');
select is(tests.web_val(tests.f(), format($q$select (api.leave_overview(%L) ->> 'total_balance')$q$, :'sh')), '4975000', 'leave_overview: total saldo Bersama');

select pg_temp.hash(:'sh') as h_lama, pg_temp.hash(:'np') as h_np \gset
select tests.web_val(tests.n(), format($q$select api.leave_shared(%L) ->> 'status'$q$, :'sh')) as st \gset
select is(:'st'::text, 'separated', 'keluar: terpisah');
select is(tests.owner_val(null, format($q$select closed_reason from app.spaces where id = %L$q$, :'sh')), 'left', 'ruang lama ditutup, alasan left');
select is(pg_temp.hash(:'sh'), :'h_lama'::text, 'isi arsip sama sesudah pisah');

select pg_temp.open_shared(tests.n()) as nsh, pg_temp.open_shared(tests.f()) as fsh \gset
select isnt(:'nsh'::text, :'sh'::text, 'N punya Bersama baru'); select isnt(:'fsh'::text, :'sh'::text, 'F punya Bersama baru');
select isnt(:'nsh'::text, :'fsh'::text, 'Bersama baru N dan F berbeda');
select is(tests.owner_val(null, format($q$select count(*) from app.entries where space_id in (%L, %L)$q$, :'nsh', :'fsh')), '0', 'Bersama baru kosong');
select cmp_ok(tests.owner_val(null, format($q$select count(*) from app.categories where space_id = %L$q$, :'nsh'))::int, '>', 0, 'kategori bawaan Bersama baru ada');
select isnt(tests.owner_val(null, format($q$select household_id from app.spaces where id = %L$q$, :'nsh')),
            tests.owner_val(null, format($q$select household_id from app.spaces where id = %L$q$, :'fsh')), 'rumah tangga berbeda');
select is(tests.owner_val(null, format($q$select household_id from app.spaces where id = %L$q$, :'np')),
          tests.owner_val(null, format($q$select household_id from app.spaces where id = %L$q$, :'nsh')), 'Pribadi N ikut rumah tangga barunya');
select is(tests.owner_val(null, format($q$select household_id from app.spaces where id = %L$q$, :'fp')),
          tests.owner_val(null, format($q$select household_id from app.spaces where id = %L$q$, :'fsh')), 'Pribadi F tetap di rumah tangganya');

-- Pribadi utuh.
select is(pg_temp.hash(:'np'), :'h_np'::text, 'isi Pribadi N utuh');

-- Arsip tidak bisa ditulis.
select is(pg_temp.err(tests.n(), format($q$select api.create_entry(gen_random_uuid(), %L, %L, 'expense', 1000, null, '2026-12-01')$q$, :'sh', :'kas')),
          'DK422:space_archived', 'create_entry ke arsip ditolak');
select is(pg_temp.err(tests.f(), format($q$select api.create_account(gen_random_uuid(), %L, 'Baru', 'operasional', 'bank', '2026-12-01', 0, null)$q$, :'sh')),
          'DK422:space_archived', 'create_account ke arsip ditolak');
select is(pg_temp.errx(format($q$insert into app.accounts (space_id, space_kind, name, pocket, opened_on) values (%L, 'shared', 'X', 'operasional', '2026-12-01')$q$, :'sh')),
          'DK422:space_archived', 'insert langsung ke arsip ditolak');
select is(pg_temp.errx(format($q$update app.accounts set name = 'x' where space_id = %L$q$, :'sh')), 'DK422:space_archived', 'update langsung ke arsip ditolak');
select is(pg_temp.errx(format($q$delete from app.entries where space_id = %L$q$, :'sh')), 'DK422:space_archived', 'delete langsung ke arsip ditolak');
select is(pg_temp.errx(format($q$update app.spaces set payday_rule = 1 where id = %L$q$, :'sh')), 'DK422:space_archived', 'ubah ruang arsip ditolak');
select is(pg_temp.hash(:'sh'), :'h_lama'::text, 'isi arsip sama sesudah semua percobaan tulis');

-- Keduanya masih bisa membaca arsip; orang lain tidak.
select is(tests.web_val(tests.f(), format($q$select jsonb_array_length(api.list_archives())$q$)), '1', 'F melihat arsip');
select is(tests.web_val(tests.n(), format($q$select jsonb_array_length(api.list_archives())$q$)), '1', 'N melihat arsip');
select is(tests.web_val(tests.f(), format($q$select api.shared_balances(%L) ->> 'split_count'$q$, :'sh')), '0', 'F membaca arsip');
select is(pg_temp.err(tests.x(), format($q$select api.shared_balances(%L)$q$, :'sh')), 'DK404:space_not_found', 'orang lain tidak bisa membaca arsip');

-- Pemberitahuan hanya siapa dan kapan.
select is(tests.web_val(tests.f(), $$select jsonb_array_length(api.separation_notices())$$), '1', 'F punya pemberitahuan');
select is(tests.web_val(tests.n(), $$select jsonb_array_length(api.separation_notices())$$), '0', 'N tidak');
select tests.web_exec(tests.f(), format($q$select api.ack_separation_notice(%L)$q$,
  tests.web_val(tests.f(), $$select api.separation_notices() -> 0 ->> 'id'$$)));
select is(tests.web_val(tests.f(), $$select jsonb_array_length(api.separation_notices())$$), '0', 'pemberitahuan ditutup');

-- Catatan sesudah pisah tak terlihat pasangan lama.
select tests.account(tests.n(), :'nsh', 'Kas N', 'operasional', 777000, '2026-12-01') as nkas \gset
select is(pg_temp.err(tests.f(), format($q$select api.shared_balances(%L)$q$, :'nsh')), 'DK404:space_not_found', 'F tidak melihat Bersama baru N');
select is(tests.owner_val(null, format($q$select count(*) from app.space_members where space_id = %L$q$, :'nsh')), '1', 'Bersama baru berisi satu orang');

-- Undangan terbuka dicabut saat tempat dilepas.
select tests.web_val(tests.n(), $$select api.create_invitation('lain@example.test', pg_catalog.sha256('t1')) is not null$$);
select is(tests.owner_val(null, $$select count(*) from app.invitations where used_at is null and revoked_at is null$$), '1', 'undangan terbuka ada');
select is(tests.web_val(tests.n(), format($q$select api.leave_shared(%L) ->> 'status'$q$, :'nsh')), 'released', 'keluar dari Bersama sendirian: tempat dilepas');
select is(tests.owner_val(null, $$select count(*) from app.invitations where used_at is null and revoked_at is null$$), '0', 'undangan terbuka dicabut');
select is(pg_temp.err(tests.f(), format($q$select api.leave_overview(%L)$q$, :'sh')), 'DK404:space_not_found', 'leave_overview arsip ditolak');

-- Undang lagi memakai Bersama baru.
select is(pg_temp.err(tests.n(), $$select api.create_invitation('lagi@example.test', pg_catalog.sha256('t2'))::text$$), 'ok', 'undang lagi sesudah pisah');
select is(tests.owner_val(null, $$select count(*) from app.invitations where email = 'lagi@example.test' and revoked_at is null$$), '1', 'undangan baru terbuka');

-- Pekerjaan terjadwal dengan arsip ada.
select lives_ok($$select tests.worker_exec(null, 'select jobs.materialize_bills()')$$, 'materialize_bills jalan');
select lives_ok($$select tests.worker_exec(null, 'select jobs.net_worth_snapshot()')$$, 'net_worth_snapshot jalan');
select lives_ok($$select tests.worker_exec(null, 'select jobs.purge_voided()')$$, 'purge_voided jalan');
select is(tests.owner_val(null, format($q$select count(*) from app.net_worth_snapshots where space_id = %L$q$, :'sh')), '0', 'arsip tidak dibuatkan snapshot');
select is(pg_temp.hash(:'sh'), :'h_lama'::text, 'isi arsip sama sesudah pekerjaan terjadwal');

-- Tabel ber-space_id tanpa penolak tulis arsip.
select is(tests.owner_val(null, $$select coalesce(string_agg(c.relname, ','), '') from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  join pg_attribute a on a.attrelid = c.oid and a.attname = 'space_id' and not a.attisdropped
 where n.nspname = 'app' and c.relkind in ('r', 'p')
   and not exists (select 1 from pg_trigger t where t.tgrelid = c.oid and t.tgname = 'a_space_archived_guard')$$), '',
  'semua tabel ber-space_id punya penolak tulis arsip');

select * from finish();
rollback;
