-- pgTAP: perbaikan hasil review keluar dari Bersama (0175).
--   1. hapus akun mencabut undangan pasangan yang terbuka, juga saat sendirian; undangan tidak bisa dibuat atau
--      diterima selama pengundang atau penerima dalam masa hapus akun (galat penerima sama dengan undangan tidak ada);
--   2. cek DQ10 (purge macet) dan DQ07 (saldo negatif) mengecualikan arsip; ruang hidup tetap dihitung.
-- ID: B1, Z1
\set ON_ERROR_STOP 1
begin;
select * from no_plan();

select tests.fixture();
select tests.clock_at('2026-12-01 10:00+07');
\ir support/rumah-tangga.sql
select pg_temp.buka_pendaftaran();
select pg_temp.rumah_tangga(pg_temp.p(), 'Pia', pg_temp.q(), 'Qori');
select pg_temp.rumah_tangga(pg_temp.s(), 'Sari', null, null);
select pg_temp.rumah_tangga(tests.x(), 'Tono', null, null);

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

-- ===== 1. Hapus akun dan undangan =====
-- Sari (sendirian) mengundang Tono, lalu meminta hapus akun.
select tests.web_val(pg_temp.s(), $$select api.create_invitation('tono@example.test', pg_catalog.sha256('del-1')) is not null$$);
select is(tests.owner_val(null, $$select count(*) from app.invitations where token_hash = pg_catalog.sha256('del-1') and revoked_at is null and used_at is null$$), '1', 'undangan Sari terbuka');
select tests.web_exec(pg_temp.s(), 'select api.request_account_deletion()');
select is(tests.owner_val(null, $$select count(*) from app.invitations where token_hash = pg_catalog.sha256('del-1') and revoked_at is null and used_at is null$$), '0', 'hapus akun mencabut undangan yang terbuka');
select is(pg_temp.err(tests.x(), $$select api.join_partner(pg_catalog.sha256('del-1'))$$), 'DK404:invitation_not_found', 'Tono tidak bisa bergabung ke akun yang dihapus');
select is(pg_temp.err(pg_temp.s(), $$select api.create_invitation('lain@example.test', pg_catalog.sha256('del-2'))::text$$), 'DK422:account_closing', 'akun dalam masa hapus tidak bisa membuat undangan');
select tests.web_exec(pg_temp.s(), 'select api.cancel_account_deletion()');

-- Penerima dalam masa hapus akun: undangan baru dari Sari, Tono meminta hapus akun, lalu menerima.
select tests.web_val(pg_temp.s(), $$select api.create_invitation('tono@example.test', pg_catalog.sha256('del-3')) is not null$$);
select tests.web_exec(tests.x(), 'select api.request_account_deletion()');
select is(pg_temp.err(tests.x(), $$select api.join_partner(pg_catalog.sha256('del-3'))$$), 'DK404:invitation_not_found', 'penerima dalam masa hapus: galat sama dengan undangan tidak ada');
select is(tests.owner_val(null, $$select count(*) from app.invitations where token_hash = pg_catalog.sha256('del-3') and used_at is null and revoked_at is null$$), '1', 'undangan Sari tetap terbuka (keadaan Tono tidak bocor)');
select tests.web_exec(tests.x(), 'select api.cancel_account_deletion()');

-- ===== 2. DQ10 dan DQ07 mengecualikan arsip =====
select pg_temp.shared(pg_temp.p()) as sh \gset
select pg_temp.acc(pg_temp.p(), :'sh', 'Kas P', 'operasional', null, 1000000) as kas \gset
select pg_temp.ent(pg_temp.p(), :'sh', :'kas', 5000, null, 'batal-1') as ent \gset
select tests.web_exec(pg_temp.p(), format($q$select api.void_entry(%L, %L, 1, false)$q$, gen_random_uuid(), :'ent'));
select tests.clock_at('2027-03-10 10:00+07');
select is(tests.owner_val(null, $$select violations::text from private.dq_run() where check_id = 'DQ10'$$), '1', 'ruang hidup: entri batal lama dihitung DQ10');
select tests.clock_at('2026-12-02 10:00+07');
select pg_temp.acc(pg_temp.p(), :'sh', 'Tab', 'tabungan', null, 0) as tab \gset
select tests.web_val(pg_temp.p(), format($q$select api.create_entry(gen_random_uuid(), %L, %L, 'expense'::app.entry_kind, 7000::bigint,
  null, '2026-12-02'::date, 'tarik', p_allow_negative => true)$q$, :'sh', :'tab'));
select is(tests.owner_val(null, $$select violations::text from private.dq_run() where check_id = 'DQ07'$$), '1', 'ruang hidup: tabungan negatif dihitung DQ07');
select tests.web_exec(pg_temp.p(), format($q$select api.leave_shared(%L)$q$, :'sh'));
select is(tests.owner_val(null, $$select violations::text from private.dq_run() where check_id = 'DQ07'$$), '0', 'arsip: DQ07 tidak menghitung');
select tests.clock_at('2027-03-10 10:00+07');
select is(tests.owner_val(null, $$select violations::text from private.dq_run() where check_id = 'DQ10'$$), '0', 'arsip: DQ10 tidak menghitung');
select is(tests.owner_val(null, $$select violations::text from private.dq_run() where check_id = 'DQ01'$$), '0', 'DQ01 tetap memeriksa (tidak rusak)');

select * from finish();
rollback;
