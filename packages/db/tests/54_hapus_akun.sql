-- Hapus akun (0155; docs/design/pengaturan-bingkai.md): permintaan + masa tenggang 30 hari, batal,
-- pemilik tidak boleh, purge ruang Pribadi sesudah tenggang, anonimisasi, ruang Bersama utuh.
-- Jam dipatok.
-- ID: B13
begin;
select plan(28);
select tests.fixture();
select tests.clock_at('2026-03-20 10:00+07');

select tests.space_id(tests.n(), 'personal') as np \gset
select tests.space_id(tests.f(), 'personal') as fp \gset
select tests.space_id(tests.n(), 'shared') as sh \gset
select tests.account(tests.f(), :'fp', 'BCA Farida', 'operasional', 400000, '2026-01-01') as fbca,
       tests.account(tests.f(), :'sh', 'Kas Rumah', 'operasional', 300000, '2026-01-01') as rumah \gset
select tests.account(tests.n(), :'np', 'BCA', 'operasional', 2000000, '2026-01-01') as bca \gset

create function pg_temp.call(p_uid uuid, p_sql text) returns jsonb
language sql as $$ select tests.web_val(p_uid, p_sql)::jsonb $$;
create function pg_temp.err(p_uid uuid, p_sql text) returns text
language plpgsql as $$
declare
  v_state text;
  v_msg   text;
begin
  perform tests.web_val(p_uid, p_sql);
  return 'ok';
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
  return v_state || ':' || v_msg;
end $$;
create function pg_temp.entry(p_uid uuid, p_space uuid, p_acc uuid, p_amount bigint) returns uuid
language sql as $$
  select tests.web_val(p_uid, format(
    $q$select api.create_entry(gen_random_uuid(), %L, %L, 'expense', %s, null, '2026-03-10'::date) ->> 'entry_id'$q$,
    p_space, p_acc, p_amount))::uuid
$$;

-- Data milik Farida (yang akan menghapus akun): Pribadi + satu entri di Bersama.
select pg_temp.entry(tests.f(), :'fp', :'fbca', 15000) as e1 \gset
select pg_temp.entry(tests.f(), :'fp', :'fbca', 25000) as e2 \gset
select pg_temp.entry(tests.f(), :'sh', :'rumah', 40000) as esh \gset
select tests.web_exec(tests.f(), format($q$select api.void_entry(gen_random_uuid(), %L, 1)$q$, :'e2'));
select tests.web_val(tests.f(), format($q$select api.create_contact(gen_random_uuid(), %L, 'Budi')$q$, :'fp'));
select tests.owner_exec(null, $q$insert into app.wa_links (user_id, phone_e164, verified_at)
  values ('22222222-2222-2222-2222-222222222222', '+6281234567890', now())$q$);

-- ===== Kontrak fungsi =====
select is((select string_agg(p.proname || ' ' || p.prosecdef || ' ' || p.proowner::regrole, ',' order by p.proname)
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'api' and p.proname in ('get_account_closure', 'request_account_deletion', 'cancel_account_deletion')),
  'cancel_account_deletion true dompetku_api,get_account_closure false dompetku_owner,request_account_deletion true dompetku_api',
  'kontrak: dua DEFINER milik api, satu baca INVOKER milik owner');
select is(pg_temp.err(null, $$select api.request_account_deletion()$$), 'DK401:unauthenticated', 'tanpa pengguna = DK401');
select is(pg_temp.err(null, $$select count(*) from api.get_account_closure()$$), 'DK401:unauthenticated', 'status tanpa pengguna = DK401');

-- ===== Pemilik tidak boleh =====
select is(pg_temp.err(tests.n(), $$select api.request_account_deletion()$$), 'DK422:owner_cannot_delete',
  'pemilik (owner_email) tidak bisa menghapus akun');

-- ===== Status awal dan permintaan =====
select is(tests.web_val(tests.f(), $$select status from api.get_account_closure()$$), 'none', 'status awal none');
select is(pg_temp.call(tests.f(), $$select api.request_account_deletion()$$) ->> 'status', 'pending', 'permintaan = pending');
select is(tests.web_val(tests.f(), $$select (purge_after - requested_at)::text from api.get_account_closure()$$),
  '30 days', 'masa tenggang 30 hari');
select is(tests.owner_val(null, $$select count(*) from app.wa_links where user_id = '22222222-2222-2222-2222-222222222222'$$),
  '0', 'WhatsApp diputus saat permintaan');
select is(pg_temp.call(tests.f(), $$select api.request_account_deletion()$$) ->> 'status', 'pending', 'permintaan ulang idempoten');
select is(tests.owner_val(null, $$select count(*) from audit.events where event = 'account_deletion_requested'$$), '1',
  'audit hanya sekali');

-- ===== Batal =====
select is(pg_temp.call(tests.f(), $$select api.cancel_account_deletion()$$) ->> 'status', 'cancelled', 'batal');
select is(tests.web_val(tests.f(), $$select status from api.get_account_closure()$$), 'cancelled', 'status cancelled');
select is(pg_temp.err(tests.f(), $$select api.cancel_account_deletion()$$), 'DK404:not_found', 'batal tanpa permintaan aktif = DK404');
select is(pg_temp.call(tests.f(), $$select api.request_account_deletion()$$) ->> 'status', 'pending', 'boleh minta lagi sesudah batal');

-- ===== Sebelum tenggang berakhir tidak ada yang berubah =====
select is(tests.worker_val(null, $$select jobs.purge_closed_accounts()$$), '0', 'sebelum tenggang: tidak ada yang diproses');
select is(tests.owner_val(null, format($$select count(*) from app.entries where space_id = %L$$, :'fp')), '3', 'entri Pribadi masih ada (2 + saldo awal)');

-- ===== Sesudah tenggang =====
select tests.clock(interval '31 days');
select is(tests.worker_val(null, $$select jobs.purge_closed_accounts()$$), '1', 'job memproses satu akun');
select is(tests.owner_val(null, format($$select count(*) from app.entries where space_id = %L$$, :'fp')), '0', 'entri Pribadi dihapus');
select is(tests.owner_val(null, format($$select count(*) from app.accounts where space_id = %L$$, :'fp')), '0', 'dompet Pribadi dihapus');
select is(tests.owner_val(null, format($$select count(*) from app.contacts where space_id = %L$$, :'fp')), '0', 'kontak Pribadi dihapus');
select is(tests.owner_val(null, format($$select count(*) from app.spaces where id = %L$$, :'fp')), '1', 'baris ruang tetap (tanpa data pribadi)');
select is(tests.owner_val(null, $$select u.name || '|' || (u.email like 'hapus-%@dompetku.invalid') from auth."user" u where u.id = '22222222-2222-2222-2222-222222222222'$$),
  'Pengguna terhapus|true', 'nama dan email dianonimkan');
select is(tests.owner_val(null, $$select display_name from app.profiles where user_id = '22222222-2222-2222-2222-222222222222'$$),
  'Pengguna terhapus', 'profil tampil sebagai Pengguna terhapus');
select is(tests.owner_val(null, format($$select count(*) from app.entries where id = %L and voided_at is null$$, :'esh')), '1',
  'entri di Bersama tetap ada');
select is(tests.owner_val(null, format($$select count(*) from app.accounts where space_id = %L$$, :'sh')), '1', 'dompet Bersama utuh');
select is(tests.web_val(tests.n(), format($$select count(*) from app.entries where space_id = %L$$, :'sh')), '2', 'pasangan masih melihat entri Bersama');
select is(tests.owner_val(null, $$select count(*) from audit.events where event = 'account_closed'$$), '1', 'audit account_closed');
select is(tests.worker_val(null, $$select jobs.purge_closed_accounts()$$), '0', 'job idempoten');

select * from finish();
rollback;
