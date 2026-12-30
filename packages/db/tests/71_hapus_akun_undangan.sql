-- pgTAP: email undangan beta sesudah hapus akun dan retensi undangan yang tidak dipakai (0173).
--   1. sesudah jobs.purge_closed_accounts tidak ada lagi alamat email akun itu di kolom teks/jsonb mana pun
--      pada skema app dan auth (undangan beta dipakai, dicabut karena dikirim ulang, dan undangan pasangan);
--   2. hitungan tempat tidak berubah oleh pembersihan itu, dan undangan orang lain tidak tersentuh;
--   3. jobs.purge_beta_invites: undangan beta yang tidak dipakai dianonimkan 30 hari sesudah kedaluwarsa atau
--      dicabut (tepat di batas = belum), tidak menyentuh undangan terbuka, yang dipakai, atau baris izin
--      lama tanpa token (0172); idempoten; hanya worker yang boleh menjalankannya.
-- ID: B1, Z1
\set ON_ERROR_STOP 1
begin;
select * from no_plan();

select tests.fixture();
select tests.clock_at('2026-06-01 10:00+07');
\ir support/rumah-tangga.sql
select pg_temp.buka_pendaftaran();

-- Sapuan: kolom teks atau jsonb di skema app dan auth yang memuat alamat tertentu.
create function pg_temp.sisa_email(p_addr text) returns text language sql as $$
  select coalesce(tests.owner_val(null, format($q$
    select string_agg(t.rel || '.' || t.col || '=' || t.cnt, ',' order by t.rel, t.col) from (
      select c.relname rel, a.attname col,
             (xpath('/row/c/text()', query_to_xml(format('select count(*) c from %%I.%%I where %%I::text ilike %%L',
                n.nspname, c.relname, a.attname, '%%' || %L || '%%'), false, true, '')))[1]::text::int cnt
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
        join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
        join pg_type ty on ty.oid = a.atttypid
       where n.nspname in ('app', 'auth') and c.relkind in ('r', 'p')
         and ty.typname in ('text', 'varchar', 'bpchar', 'jsonb', 'citext')) t
     where t.cnt > 0$q$, p_addr)), '')
$$;
create function pg_temp.seats() returns text language sql as $$
  select tests.web_val(tests.n(), 'select api.admin_signup_overview()')
$$;

-- ===== 1. Hapus akun membersihkan email di undangan beta =====
-- Ani: undangan beta dikirim ulang (yang pertama dicabut), lalu dipakai; pasangannya Budi lewat undangan pasangan.
select tests.web_exec(tests.n(), $$select api.create_beta_invite('ani@example.test', pg_catalog.sha256('ani-1'), 2::smallint)$$);
select tests.web_exec(tests.n(), format($q$select api.resend_beta_invite(%L, pg_catalog.sha256('ani-2'))$q$,
  tests.owner_val(null, $$select id from app.signup_grants where email = 'ani@example.test' and revoked_at is null$$)));
select tests.signup('aaaaaaaa-0000-0000-0000-0000000000a1', 'ani@example.test', true, true);
select tests.web_exec('aaaaaaaa-0000-0000-0000-0000000000a1', $$select api.redeem_beta_invite(pg_catalog.sha256('ani-2'), 'Ani', null, 2::smallint)$$);
select set_config('app.grant_token_hash', '', true);
select tests.web_exec('aaaaaaaa-0000-0000-0000-0000000000a1', $$select api.create_invitation('budi@example.test', pg_catalog.sha256('budi-1'))$$);
select tests.signup('bbbbbbbb-0000-0000-0000-0000000000b1', 'budi@example.test', true, true);
select tests.web_exec('bbbbbbbb-0000-0000-0000-0000000000b1', $$select api.accept_invitation(pg_catalog.sha256('budi-1'), 'Budi')$$);
select set_config('app.invite_token_hash', '', true);
-- Rumah tangga lain (Putri) sebagai kontrol: undangannya tidak boleh berubah.
select pg_temp.rumah_tangga(pg_temp.p(), 'Putri', null, null);

select isnt(pg_temp.sisa_email('ani@example.test'), '', 'sebelum hapus: email Ani ada di undangan dan akun');
select is(tests.owner_val(null, $$select count(*) from app.signup_grants where email = 'ani@example.test'$$), '2',
  'dua baris undangan beta untuk Ani (dicabut karena kirim ulang, dan dipakai)');
select pg_temp.seats() as seats_sebelum \gset

select tests.web_exec('aaaaaaaa-0000-0000-0000-0000000000a1', 'select api.request_account_deletion()');
select tests.clock_at('2026-07-02 11:00+07');
select is(tests.worker_val(null, 'select jobs.purge_closed_accounts()'), '1', 'job menghapus akun Ani');
select is(pg_temp.sisa_email('ani@example.test'), '', 'sesudah hapus: tidak ada email Ani di kolom mana pun pada app dan auth');
select is(tests.owner_val(null, $$select count(*) from app.signup_grants where email like 'hapus-%@dompetku.invalid'$$), '2',
  'dua baris undangan Ani dianonimkan');
select is(tests.owner_val(null, $$select count(*) from app.signup_grants where used_by = 'aaaaaaaa-0000-0000-0000-0000000000a1'$$), '1',
  'catatan siapa memakai undangan tetap ada (tanpa email)');
select is(tests.owner_val(null, $$select email from app.signup_grants where email = 'putri@example.test'$$), 'putri@example.test',
  'undangan rumah tangga lain tidak berubah');
select is(pg_temp.seats()::jsonb ->> 'reserved', ('{"x":' || :'seats_sebelum' || '}')::jsonb -> 'x' ->> 'reserved',
  'tempat dipesan tidak berubah oleh pembersihan');

-- Undangan terbuka untuk alamat akun yang dihapus tidak boleh bertahan memegang tempat atau bisa dipakai.
select tests.clock_at('2026-07-03 10:00+07');
select tests.web_exec(tests.n(), $$select api.create_beta_invite('cici@example.test', pg_catalog.sha256('cici-1'), 1::smallint)$$);

-- ===== 2. Retensi undangan beta yang tidak dipakai =====
select tests.clock_at('2026-09-01 10:00+07');
create function pg_temp.grant_beta(p_email text, p_created interval, p_expires interval, p_revoked interval, p_token text)
returns void language plpgsql as $$
begin
  perform tests.owner_exec(null, format($q$insert into app.signup_grants (email, created_by, created_at, expires_at, revoked_at, token_hash, seats, source)
    values (%L, %L, app.now() - %L::interval, app.now() - %L::interval, case when %L is null then null else app.now() - %L::interval end,
            pg_catalog.sha256(%L::bytea), 1, 'admin')$q$,
    p_email, tests.n(), p_created, p_expires, p_revoked::text, p_revoked::text, p_token));
end $$;
select tests.owner_exec(null, $$delete from app.signup_grants where email in ('cici@example.test')$$);
select pg_temp.grant_beta('lewat29@example.test', interval '40 days', interval '29 days', null, 't-l29');
select pg_temp.grant_beta('lewat31@example.test', interval '40 days', interval '31 days', null, 't-l31');
select pg_temp.grant_beta('cabut29@example.test', interval '40 days', interval '-5 days', interval '29 days', 't-c29');
select pg_temp.grant_beta('cabut31@example.test', interval '40 days', interval '-5 days', interval '31 days', 't-c31');
-- Dicabut 31 hari lalu tetapi baru kedaluwarsa 10 hari lalu: dihitung dari yang lebih awal (dicabut).
select pg_temp.grant_beta('cabutlalu@example.test', interval '60 days', interval '10 days', interval '40 days', 't-cl');
select tests.owner_exec(null, $$insert into app.signup_grants (email, created_by, created_at, expires_at)
  values ('lama@example.test', (select id from auth."user" where email = 'novanda@example.test'),
          app.now() - interval '500 days', app.now() - interval '400 days')$$);   -- izin lama 0172, tanpa token
select pg_temp.grant_beta('terbuka@example.test', interval '1 day', interval '-6 days', null, 't-open');
select pg_temp.seats() as seats_sebelum2 \gset

select throws_ok($$select tests.web_exec(tests.n(), $q$select jobs.purge_beta_invites()$q$)$$, '42501', null, 'web tidak boleh menjalankan job retensi');
select is(tests.worker_val(null, 'select jobs.purge_beta_invites()'), '3', 'tiga undangan dianonimkan: lewat31, cabut31, cabutlalu');
select is(tests.owner_val(null, $$select string_agg(split_part(email, '@', 1), ',' order by email) from app.signup_grants
  where email not like 'hapus-%' and token_hash is not null and used_at is null$$),
  'cabut29,lewat29,terbuka', 'yang belum 30 hari dan yang terbuka tidak berubah');
select is(tests.owner_val(null, $$select email from app.signup_grants where email = 'lama@example.test'$$), 'lama@example.test',
  'izin lama tanpa token tidak disentuh');
select is(tests.owner_val(null, $$select email from app.signup_grants where email = 'putri@example.test'$$), 'putri@example.test',
  'undangan yang dipakai tidak disentuh');
select is(pg_temp.seats()::jsonb ->> 'reserved', ('{"x":' || :'seats_sebelum2' || '}')::jsonb -> 'x' ->> 'reserved',
  'hitungan tempat tidak berubah (hanya baris mati yang dianonimkan)');
select is(tests.worker_val(null, 'select jobs.purge_beta_invites()'), '0', 'dijalankan ulang = 0 (idempoten)');
select tests.clock_at('2026-09-03 10:00+07');
select is(tests.worker_val(null, 'select jobs.purge_beta_invites()'), '2', 'dua hari kemudian cabut29 dan lewat29 melewati 30 hari');
select is(tests.owner_val(null, $$select count(*) from app.signup_grants where email like '%29@example.test'$$), '0', 'keduanya sudah anonim');
select is(tests.owner_val(null, $$select count(*) from app.signup_grants where email = 'terbuka@example.test'$$), '1', 'undangan terbuka tetap utuh');

select * from finish();
rollback;
