-- pgTAP: keluar dari Bersama, bagian pemilik mengeluarkan, bergabung dengan akun yang sudah ada, dan hapus akun (0175).
--   1. pemilik ruang mengeluarkan pasangan (alasan removed); bukan pemilik ditolak; sendirian ditolak;
--   2. akun yang sudah ada bergabung: Pribadi utuh, Bersama lama kosong dibuang, yang berisi jadi arsip; masih
--      berpasangan = ditolak; undangan tidak ada/salah email/kedaluwarsa = galat yang sama;
--   3. hapus akun saat berpasangan membekukan Bersama pada hari permintaan; batal hapus tidak membuka arsip;
--      arsip dihapus sesudah kedua orang dianonimkan dan tidak ada sisa baris.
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
create function pg_temp.open_shared(p_uid uuid) returns uuid language sql as $$
  select tests.owner_val(null, format($q$select s.id from app.spaces s join app.space_members m on m.space_id = s.id
    where m.user_id = %L and s.kind = 'shared' and s.closed_at is null$q$, p_uid))::uuid
$$;

-- ===== 1. Pemilik mengeluarkan pasangan =====
select pg_temp.open_shared(pg_temp.p()) as psh \gset
select pg_temp.acc(pg_temp.p(), :'psh', 'Kas P', 'operasional', null, 1000000) as pkas \gset
select pg_temp.ent(pg_temp.p(), :'psh', :'pkas', 5000, null, 'RAHASIA-P') \gset
select is(pg_temp.err(pg_temp.q(), format($q$select api.remove_partner(%L)$q$, :'psh')), 'DK404:space_not_found', 'bukan pemilik tidak bisa mengeluarkan');
select is(tests.web_val(pg_temp.p(), format($q$select api.remove_partner(%L) ->> 'status'$q$, :'psh')), 'separated', 'pemilik mengeluarkan pasangan');
select is(tests.owner_val(null, format($q$select closed_reason from app.spaces where id = %L$q$, :'psh')), 'removed', 'alasan removed');
select is(tests.web_val(pg_temp.q(), $$select jsonb_array_length(api.separation_notices())$$), '1', 'Q diberi tahu');
select is(pg_temp.err(pg_temp.p(), format($q$select api.remove_partner(%L)$q$, pg_temp.open_shared(pg_temp.p()))), 'DK422:no_partner', 'sendirian: tidak ada pasangan');

-- ===== 2. Bergabung dengan akun yang sudah ada =====
-- Q (sekarang sendiri) mengundang Sari yang sudah punya akun.
select tests.web_val(pg_temp.q(), $$select api.create_invitation('sari@example.test', pg_catalog.sha256('join-1')) is not null$$);
select pg_temp.personal(pg_temp.s()) as spers, pg_temp.open_shared(pg_temp.s()) as ssh \gset
select pg_temp.acc(pg_temp.s(), :'spers', 'Dompet Sari', 'operasional', null, 700000) as sacc \gset
select is(pg_temp.err(pg_temp.s(), $$select api.join_partner(pg_catalog.sha256('salah'))$$), 'DK404:invitation_not_found', 'token salah: galat sama');
select is(pg_temp.err(pg_temp.p(), $$select api.join_partner(pg_catalog.sha256('join-1'))$$), 'DK404:invitation_not_found', 'email lain: galat sama');
select is(tests.web_val(pg_temp.s(), $$select api.join_partner(pg_catalog.sha256('join-1')) ->> 'archived'$$), 'false', 'Sari bergabung, Bersama lamanya kosong dibuang');
select is(tests.owner_val(null, format($q$select count(*) from app.spaces where id = %L$q$, :'ssh')), '0', 'Bersama kosong Sari dibuang');
select is(tests.owner_val(null, format($q$select count(*) from app.accounts where space_id = %L$q$, :'spers')), '1', 'Pribadi Sari utuh');
select is(tests.owner_val(null, format($q$select count(*) from app.space_members where space_id = %L$q$, pg_temp.open_shared(pg_temp.q()))), '2', 'Bersama Q berisi dua orang');
select is(pg_temp.open_shared(pg_temp.s()), pg_temp.open_shared(pg_temp.q()), 'Sari memakai Bersama Q');
select is(tests.owner_val(null, format($q$select household_id from app.spaces where id = %L$q$, :'spers')),
          tests.owner_val(null, format($q$select household_id from app.spaces where id = %L$q$, pg_temp.open_shared(pg_temp.q()))), 'Pribadi Sari ikut rumah tangga Q');
select is(pg_temp.err(pg_temp.s(), $$select api.join_partner(pg_catalog.sha256('join-1'))$$), 'DK404:invitation_not_found', 'undangan sekali pakai');

-- Masih berpasangan: ditolak. Sari (berdua dengan Q) tidak bisa menerima undangan dari P.
select tests.web_val(pg_temp.p(), $$select api.create_invitation('sari@example.test', pg_catalog.sha256('join-2')) is not null$$);
select is(pg_temp.err(pg_temp.s(), $$select api.join_partner(pg_catalog.sha256('join-2'))$$), 'DK422:already_paired', 'masih berpasangan: ditolak');
select is(tests.owner_val(null, $$select count(*) from app.invitations where token_hash = pg_catalog.sha256('join-2') and used_at is null and revoked_at is null$$),
          '1', 'undangan tetap terbuka (pengundang tidak tahu apa pun)');

-- Bersama lama berisi jadi arsip: Pia (P) yang punya Bersama baru kosong; buat isi lalu gabung ke Q lagi tidak mungkin
-- (sudah dua orang). Pakai pasangan lain: Pia punya isi, Tono bergabung ke Pia.
select pg_temp.rumah_tangga(tests.x(), 'Tono', null, null);
select pg_temp.open_shared(tests.x()) as xsh \gset
select pg_temp.acc(tests.x(), :'xsh', 'Kas Tono', 'operasional', null, 100000) as xkas \gset
select tests.owner_exec(null, $$update app.invitations set revoked_at = now(), revoke_reason = 'revoked' where token_hash = pg_catalog.sha256('join-2')$$);
select tests.web_val(pg_temp.p(), $$select api.create_invitation('tono@example.test', pg_catalog.sha256('join-3')) is not null$$);
select is(tests.web_val(tests.x(), $$select api.join_partner(pg_catalog.sha256('join-3')) ->> 'archived'$$), 'true', 'Bersama berisi jadi arsip');
select is(tests.owner_val(null, format($q$select closed_reason from app.spaces where id = %L$q$, :'xsh')), 'joined_other', 'arsip alasan joined_other');
select is(tests.web_val(tests.x(), $$select jsonb_array_length(api.list_archives())$$), '1', 'Tono melihat arsipnya');

-- ===== 3. Hapus akun saat berpasangan =====
select tests.web_exec(pg_temp.s(), 'select api.request_account_deletion()');
select is(tests.owner_val(null, format($q$select count(*) from app.spaces where closed_at is not null and closed_reason = 'account_deletion'$q$)), '1', 'hapus akun membekukan Bersama berdua');
select is(tests.web_val(pg_temp.q(), $$select jsonb_array_length(api.separation_notices())$$), '2', 'Q diberi tahu hapus akun Sari (sebelumnya pemberitahuan keluar P)');
select cmp_ok(tests.owner_val(null, $$select count(*) from app.categories c join app.spaces s on s.id = c.space_id where s.closed_reason = 'account_deletion'$$)::int, '>', 0, 'arsip berisi kategori sebelum dihapus');
select tests.web_exec(pg_temp.s(), 'select api.cancel_account_deletion()');
select is(tests.owner_val(null, format($q$select count(*) from app.spaces where closed_at is not null and closed_reason = 'account_deletion'$q$)), '1', 'batal hapus tidak membuka arsip');
select tests.web_exec(pg_temp.s(), 'select api.request_account_deletion()');
select tests.web_exec(pg_temp.q(), 'select api.request_account_deletion()');
select tests.clock_at('2027-01-05 11:00+07');
select is(tests.worker_val(null, 'select jobs.purge_closed_accounts()'), '2', 'keduanya dihapus');
select is(tests.owner_val(null, $$select count(*) from app.categories c join app.spaces s on s.id = c.space_id where s.closed_reason = 'account_deletion'$$), '0', 'isi arsip dihapus sesudah keduanya anonim');
select is(tests.owner_val(null, $$select count(*) from app.accounts where name = 'Dompet Sari'$$), '0', 'isi Pribadi hilang');

select * from finish();
rollback;
