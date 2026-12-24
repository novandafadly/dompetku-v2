-- Pengingat WhatsApp, bagian DB (0163): saklar, aturan tagihan (api.wa_reminder_bills), pengisian
-- antrean (jam kirim, kunci unik, hari libur tidak menggeser, mode Sendiri, Pribadi tidak pernah ke
-- pasangan), nudge catat, ambil/tutup antrean (retry 5/15/60 menit, macet = unknown), kunci wa_reminders,
-- putus/ganti nomor mematikan pengingat, hapus akun, retensi 30 hari, dan hak per role.
-- Jam dipatok Kamis 2027-04-15 (WIB). Persona N dan F; antrean tidak menyimpan teks, nama, nominal, nomor.
-- ID: B13
begin;
select plan(88);
select tests.fixture();
select tests.clock_at('2027-04-15 08:30+07');
select tests.space_id(tests.n(), 'personal') as np, tests.space_id(tests.f(), 'personal') as fp,
       tests.space_id(tests.n(), 'shared') as sh \gset

create function pg_temp.raw_err(p_stmt text) returns text
language plpgsql as $$
declare
  v_state text;
  v_msg   text;
  v_det   text;
begin
  execute p_stmt;
  return 'ok';
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text, v_det = pg_exception_detail;
  return v_state || ':' || v_msg || ':' || coalesce(v_det, '');
end $$;
create function pg_temp.err(p_uid uuid, p_sql text) returns text
language sql as $$ select pg_temp.raw_err(format('select tests.web_val(%L, %L)', p_uid, p_sql)) $$;
create function pg_temp.call(p_uid uuid, p_sql text) returns jsonb
language sql as $$ select tests.web_val(p_uid, p_sql)::jsonb $$;
create function pg_temp.cat(p_space uuid, p_name text) returns uuid
language sql as $$
  select tests.owner_val(null, format(
    $q$select id from app.categories where space_id = %L and name = %L and archived_at is null$q$,
    p_space, p_name))::uuid
$$;
-- Baris antrean: kind:status:attempts dipisah koma, urut kind.
create function pg_temp.box(p_uid uuid) returns text
language sql as $$
  select tests.owner_val(null, format($q$select coalesce(string_agg(kind || ':' || status || ':' || attempts, ',' order by for_date, kind), '-')
    from app.wa_outbox where user_id = %L$q$, p_uid))
$$;
create function pg_temp.items(p_uid uuid) returns text
language sql as $$
  select tests.web_val(p_uid, $q$select coalesce(string_agg(space_kind || '/' || name || '/' || coalesce(amount::text, 'x') || '/' || days_until,
    ',' order by due_on, name), '-') from api.wa_reminder_bills()$q$)
$$;
create function pg_temp.enq(p_kind text) returns text
language sql as $$ select tests.worker_val(null, format($q$select jobs.wa_enqueue_reminders(%L)$q$, p_kind)) $$;
create function pg_temp.claim() returns text
language sql as $$ select tests.web_val(null, $q$select coalesce((select to_jsonb(c)::text from api.wa_outbox_claim() c limit 1), '-')$q$) $$;
create function pg_temp.fin(p_uid uuid, p_id text, p_status text, p_code text default null) returns text
language sql as $$ select pg_temp.raw_err(format('select tests.web_val(%L, %L)', p_uid,
  format('select api.wa_outbox_finish(%L, %L, %L)', p_id, p_status, p_code))) $$;
create function pg_temp.fin_val(p_uid uuid, p_id text, p_status text, p_code text default null) returns text
language sql as $$ select tests.web_val(p_uid, format('select api.wa_outbox_finish(%L, %L, %L)', p_id, p_status, p_code)) $$;
create function pg_temp.at(p_ts text) returns void
language sql as $$ select tests.clock_at(p_ts::timestamptz) $$;
-- Catat satu pengeluaran; created_at kolom entries memakai now() asli, jadi disetel ke jam tiruan.
create function pg_temp.entry(p_uid uuid, p_space uuid, p_acc uuid) returns bigint
language sql as $$
  select tests.raw_exec(format($q$update app.entries set created_at = app.now() where id = %L$q$,
    tests.web_val(p_uid, format($i$select (api.create_entry(gen_random_uuid(), %L, %L, 'expense', 10000,
      (select c.id from app.categories c where c.space_id = %L and c.type = 'expense' and c.archived_at is null order by c.id limit 1),
      null, 'tes') ->> 'entry_id')$i$, p_space, p_acc, p_space))))
$$;
create function pg_temp.link(p_uid uuid, p_phone text) returns bigint
language sql as $$ select tests.owner_exec(null, format($q$insert into app.wa_links (user_id, phone_e164, verified_at) values (%L, %L, now())$q$, p_uid, p_phone)) $$;

select tests.account(tests.n(), :'np', 'BCA', 'operasional', 5000000, '2027-01-01') as nbca,
       tests.account(tests.f(), :'fp', 'BCA F', 'operasional', 5000000, '2027-01-01') as fbca,
       tests.account(tests.n(), :'sh', 'Kas Rumah', 'operasional', 5000000, '2027-01-01') as kas \gset

-- ===== Bentuk skema dan hak =====
select set_eq($$
  select c.relname::text from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'app' and c.relname in ('wa_reminder_prefs', 'wa_outbox') and c.relkind = 'r'
    and c.relrowsecurity and c.relforcerowsecurity $$,
  array['wa_reminder_prefs', 'wa_outbox'], 'dua tabel pengingat ber-RLS ENABLE + FORCE');
select columns_are('app', 'wa_outbox',
  array['id', 'user_id', 'kind', 'for_date', 'send_after', 'expires_at', 'status', 'attempts', 'last_code', 'claimed_at'],
  'antrean tanpa kolom teks, nama tagihan, nominal, atau nomor');
select columns_are('app', 'wa_reminder_prefs', array['user_id', 'bills_enabled', 'nudge_enabled', 'show_amounts', 'updated_at'],
  'saklar: tiga kolom pengaturan');
select is(tests.web_val(tests.n(), $$select (bills_enabled::text || nudge_enabled::text || show_amounts::text || linked::text) from api.get_wa_reminder_prefs()$$),
  'falsefalsetruefalse', 'bawaan: pengingat mati, nominal tampil, nomor belum terhubung');
select is(pg_temp.err(null, $$select * from api.get_wa_reminder_prefs()$$), 'DK401:unauthenticated:', 'tanpa sesi = DK401');
select is(pg_temp.err(tests.n(), $$select api.update_wa_reminder_prefs(p_bills_enabled => true)$$), 'DK422:wa_not_linked:',
  'menyalakan tanpa nomor terhubung ditolak');
select is(pg_temp.err(tests.n(), $$select api.update_wa_reminder_prefs(p_nudge_enabled => true)$$), 'DK422:wa_not_linked:',
  'nudge tanpa nomor ditolak');
select is(pg_temp.err(tests.n(), $$select api.update_wa_reminder_prefs(p_show_amounts => false)$$), 'ok',
  'mematikan nominal tanpa nomor boleh');
select is(pg_temp.err(tests.n(), $$select api.update_wa_reminder_prefs(p_show_amounts => true)$$), 'ok', 'nominal dinyalakan lagi');
select throws_ok($$select tests.web_val(tests.n(), $q$insert into app.wa_reminder_prefs (user_id, bills_enabled) values (tests.n(), true)$q$)$$,
  '42501', null, 'web tidak menulis tabel saklar langsung');
select throws_ok($$select tests.web_val(tests.n(), $q$update app.wa_outbox set status = 'sent'$q$)$$, '42501', null,
  'web tidak mengubah antrean langsung');
select throws_ok($$select tests.web_val(tests.n(), $q$select jobs.wa_enqueue_reminders('bills')$q$)$$, '42501', null,
  'web tidak bisa mengisi antrean');
select throws_ok($$select tests.api_val(tests.n(), $q$select jobs.wa_outbox_check()$q$)$$, '42501', null,
  'api tidak bisa menjalankan pemeriksaan antrean');
select throws_ok($$select tests.worker_val(null, $q$select api.wa_outbox_claim()$q$)$$, '42501', null,
  'worker tidak mengambil antrean (itu tugas web)');
select throws_ok($$select tests.worker_val(null, $q$select jobs.wa_enqueue_reminders('lain')$q$)$$, 'DK400', null,
  'jenis asing = DK400');

-- ===== Tagihan yang layak diingatkan =====
select pg_temp.link(tests.n(), '+6281234560001'), pg_temp.link(tests.f(), '+6281234560002');
select pg_temp.call(tests.n(), $$select api.update_wa_reminder_prefs(p_bills_enabled => true)$$);
select pg_temp.call(tests.f(), $$select api.update_wa_reminder_prefs(p_bills_enabled => true, p_nudge_enabled => true)$$);
select is(tests.web_val(tests.f(), $$select (bills_enabled::text || nudge_enabled::text || linked::text) from api.get_wa_reminder_prefs()$$),
  'truetruetrue', 'saklar F menyala sesudah nomor terhubung');
select is(tests.web_val(tests.n(), $$select bills_enabled::text || nudge_enabled::text from api.get_wa_reminder_prefs()$$), 'truefalse',
  'saklar N tidak terpengaruh F');

select pg_temp.cat(:'np', 'Langganan') as ncat, pg_temp.cat(:'sh', 'Internet') as shcat \gset
create function pg_temp.bill(p_uid uuid, p_space uuid, p_name text, p_amount bigint, p_cat uuid, p_day int) returns uuid
language sql as $$
  select (pg_temp.call(p_uid, format(
    $q$select api.create_bill(gen_random_uuid(), %L, %L, %s, %L, %s::smallint, '2027-04-01'::date, null::date, null::uuid)$q$,
    p_space, p_name, p_amount, p_cat, p_day)) ->> 'bill_id')::uuid
$$;
select pg_temp.bill(tests.n(), :'np', 'Pulsa N', 100000, :'ncat', 16) as b_besok,
       pg_temp.bill(tests.n(), :'np', 'Netflix N', 150000, :'ncat', 15) as b_hari,
       pg_temp.bill(tests.n(), :'np', 'Gym N', 200000, :'ncat', 14) as b_kemarin,
       pg_temp.bill(tests.n(), :'np', 'Asuransi N', 300000, :'ncat', 8) as b_tujuh,
       pg_temp.bill(tests.n(), :'np', 'Cicilan N', 400000, :'ncat', 12) as b_lama,
       pg_temp.bill(tests.n(), :'np', 'Domain N', 500000, :'ncat', 20) as b_jauh,
       pg_temp.bill(tests.n(), :'sh', 'Internet Rumah', 350000, :'shcat', 15) as b_shared,
       pg_temp.bill(tests.f(), :'fp', 'Spotify F', 55000, pg_temp.cat(:'fp', 'Langganan'), 16) as b_f \gset
select is(pg_temp.items(tests.n()),
  'personal/Asuransi N/300000/-7,personal/Gym N/200000/-1,shared/Internet Rumah/350000/0,personal/Netflix N/150000/0,personal/Pulsa N/100000/1',
  'N: besok, hari ini, kemarin, 7 hari lalu; 3 hari lalu dan 5 hari lagi tidak ikut');

-- Pribadi tidak pernah ke pasangan; Bersama untuk keduanya; nominal tersembunyi bila diminta.
select is(pg_temp.items(tests.f()), 'shared/Internet Rumah/350000/0,personal/Spotify F/55000/1',
  'F: tagihan Bersama ikut, tagihan Pribadi N tidak pernah terlihat');
select pg_temp.call(tests.n(), $$select api.update_wa_reminder_prefs(p_show_amounts => false)$$);
select is(pg_temp.items(tests.n()),
  'personal/Asuransi N/x/-7,personal/Gym N/x/-1,shared/Internet Rumah/x/0,personal/Netflix N/x/0,personal/Pulsa N/x/1',
  'nominal NULL bila show_amounts mati');
select pg_temp.call(tests.n(), $$select api.update_wa_reminder_prefs(p_show_amounts => true)$$);
-- Mode Sendiri: Bersama tidak ikut.
select tests.owner_exec(null, format($q$insert into app.user_settings (user_id, space_mode, kas_terpisah_aktif) values (%L, 'sendiri', false)$q$, tests.f()));
select is(pg_temp.items(tests.f()), 'personal/Spotify F/55000/1', 'mode Sendiri: tagihan Bersama tidak ikut');
select tests.owner_exec(null, format($q$delete from app.user_settings where user_id = %L$q$, tests.f()));
-- Hari libur tidak menggeser tanggal.
select tests.owner_exec(null, $$insert into app.holidays (on_date, name, kind) values ('2027-04-16', 'Libur tes', 'libur')$$);
select is(pg_temp.items(tests.n()),
  'personal/Asuransi N/300000/-7,personal/Gym N/200000/-1,shared/Internet Rumah/350000/0,personal/Netflix N/150000/0,personal/Pulsa N/100000/1',
  'hari libur besok tidak menggeser jatuh tempo');

-- ===== Jam kirim =====
select pg_temp.at('2027-04-15 07:59+07');
select is(pg_temp.enq('bills'), '0', 'tagihan: sebelum 08:00 tidak mengisi');
select pg_temp.at('2027-04-15 20:00+07');
select is(pg_temp.enq('bills'), '0', 'tagihan: 20:00 sudah lewat jam kirim');
select pg_temp.at('2027-04-15 19:29+07');
select is(pg_temp.enq('nudge'), '0', 'nudge: sebelum 19:30 tidak mengisi');
select pg_temp.at('2027-04-15 20:45+07');
select is(pg_temp.enq('nudge'), '0', 'nudge: 20:45 sudah lewat jam kirim');
select is(pg_temp.box(tests.n()) || pg_temp.box(tests.f()), '--', 'di luar jam kirim antrean kosong');

-- ===== Mengisi antrean tagihan =====
select pg_temp.at('2027-04-15 08:30+07');
select is(pg_temp.enq('bills'), '2', 'tagihan 08:30: N dan F masing-masing satu baris');
select is(pg_temp.box(tests.n()) || ' ' || pg_temp.box(tests.f()), 'bills:queued:0 bills:queued:0', 'dua baris antar kunci unik per orang');
select is(pg_temp.enq('bills'), '0', 'isi ulang tidak menggandakan (kunci unik user, jenis, tanggal)');
select is(tests.owner_val(null, format($q$select (send_after >= app.now() and send_after <= app.now() + interval '10 minutes'
    and expires_at = timestamptz '2027-04-15 20:00+07' and for_date = date '2027-04-15')::text
  from app.wa_outbox where user_id = %L$q$, tests.n())), 'true', 'waktu kirim digeser 0 sampai 10 menit; batal 20:00 WIB');
select throws_ok(format($q$select tests.owner_exec(null, %L)$q$, format($i$insert into app.wa_outbox (user_id, kind, for_date, send_after, expires_at)
  values (%L, 'bills', '2027-04-15', app.now(), app.now() + interval '1 hour')$i$, tests.n())), '23505', null,
  'kunci unik di tingkat tabel');
-- Tagihan dibayar antara pengisian dan pengiriman: tidak lagi diingatkan.
select tests.owner_val(null, format($q$select id from app.bill_occurrences where bill_id = %L and due_on = '2027-04-15'$q$, :'b_hari')) as occ_hari \gset
select pg_temp.call(tests.n(), format($q$select api.post_bill_occurrence(p_client_id => gen_random_uuid(), p_occurrence_id => %L, p_account_id => %L)$q$,
  :'occ_hari', :'nbca'));
select is(pg_temp.items(tests.n()),
  'personal/Asuransi N/300000/-7,personal/Gym N/200000/-1,shared/Internet Rumah/350000/0,personal/Pulsa N/100000/1',
  'tagihan yang dibayar sesudah antrean terisi hilang dari daftar kirim');

-- ===== Isolasi baca =====
select is(tests.web_val(tests.f(), format($q$select count(*) from app.wa_outbox where user_id = %L$q$, tests.n())), '0', 'F tidak melihat antrean N');
select is(tests.web_val(tests.f(), $q$select count(*) from app.wa_outbox$q$), '1', 'F hanya melihat antreannya sendiri');
select is(tests.web_val(tests.f(), format($q$select count(*) from app.wa_reminder_prefs where user_id = %L$q$, tests.n())), '0', 'F tidak melihat saklar N');

-- ===== Mengambil antrean =====
select pg_temp.at('2027-04-15 08:45+07');
select pg_temp.claim()::jsonb as c1 \gset
select pg_temp.claim()::jsonb as c2 \gset
select is((select array_agg(k order by k)::text from jsonb_object_keys(:'c1'::jsonb) k), '{for_date,id,kind,user_id}',
  'claim hanya mengembalikan id, user_id, kind, for_date');
select is((:'c1'::jsonb ->> 'user_id') <> (:'c2'::jsonb ->> 'user_id'), true, 'dua klaim berurutan mengambil dua orang berbeda');
select is(pg_temp.claim(), '-', 'sesudah dua baris diambil tidak ada lagi');
select is(pg_temp.box(tests.n()) || ' ' || pg_temp.box(tests.f()), 'bills:sending:1 bills:sending:1', 'diambil = sending, attempts 1');
select (select x ->> 'id' from (values (:'c1'::jsonb), (:'c2'::jsonb)) v(x) where x ->> 'user_id' = tests.n()::text) as id_n,
       (select x ->> 'id' from (values (:'c1'::jsonb), (:'c2'::jsonb)) v(x) where x ->> 'user_id' = tests.f()::text) as id_f \gset
-- finish
select is(pg_temp.fin(tests.f(), :'id_n', 'sent'), 'DK404:not_found:', 'menutup baris orang lain = DK404');
select is(pg_temp.fin(tests.n(), :'id_n', 'selesai'), 'DK400:invalid_argument:status', 'status asing = DK400');
select is(pg_temp.fin(tests.n(), :'id_n', 'sent', 'Kode Salah'), 'DK400:invalid_argument:code', 'kode galat tidak berpola = DK400');
select is(pg_temp.fin_val(tests.n(), :'id_n', 'sent', 'ok'), 'sent', 'N: terkirim');
select is(pg_temp.fin(tests.n(), :'id_n', 'sent'), 'DK422:not_sending:', 'menutup dua kali ditolak');
select is(pg_temp.box(tests.n()), 'bills:sent:1', 'baris N tercatat sent');
-- Gagal jelas: ulang 5, 15, 60 menit; keempat kali final.
select is(pg_temp.fin_val(tests.f(), :'id_f', 'failed', 'wa_down'), 'queued', 'gagal jelas pertama dijadwal ulang');
select is(tests.owner_val(null, format($q$select (send_after = app.now() + interval '5 minutes')::text from app.wa_outbox where id = %L$q$, :'id_f')),
  'true', 'ulang pertama 5 menit');
select is(pg_temp.claim(), '-', 'belum waktunya diulang');
select pg_temp.at('2027-04-15 08:51+07');
select is((pg_temp.claim()::jsonb ->> 'id') = :'id_f', true, 'ulang 5 menit diambil lagi');
select is(pg_temp.fin_val(tests.f(), :'id_f', 'failed', 'wa_down'), 'queued', 'gagal kedua dijadwal ulang');
select is(tests.owner_val(null, format($q$select (send_after = app.now() + interval '15 minutes')::text from app.wa_outbox where id = %L$q$, :'id_f')),
  'true', 'ulang kedua 15 menit');
select pg_temp.at('2027-04-15 09:07+07');
select pg_temp.claim();
select is(pg_temp.fin_val(tests.f(), :'id_f', 'failed', 'wa_down'), 'queued', 'gagal ketiga dijadwal ulang');
select is(tests.owner_val(null, format($q$select (send_after = app.now() + interval '60 minutes')::text from app.wa_outbox where id = %L$q$, :'id_f')),
  'true', 'ulang ketiga 60 menit');
select pg_temp.at('2027-04-15 10:08+07');
select pg_temp.claim();
select is(pg_temp.fin_val(tests.f(), :'id_f', 'failed', 'wa_down'), 'failed', 'gagal keempat final');
select is(pg_temp.box(tests.f()), 'bills:failed:4', 'F: empat percobaan lalu gagal');
-- Gagal jelas tapi sudah mendekati batas kirim: tidak diulang.
select tests.owner_exec(null, format($q$insert into app.wa_outbox (user_id, kind, for_date, send_after, expires_at, status, attempts, claimed_at)
  values (%L, 'bills', '2027-04-10', app.now() - interval '1 minute', app.now() + interval '3 minutes', 'sending', 1, app.now())$q$, tests.n()));
select tests.owner_val(null, format($q$select id from app.wa_outbox where user_id = %L and for_date = '2027-04-10'$q$, tests.n())) as id_dekat \gset
select is(pg_temp.fin_val(tests.n(), :'id_dekat', 'failed', 'wa_down'), 'failed', 'retry melewati batas kirim = final');
-- Macet.
select tests.owner_exec(null, format($q$insert into app.wa_outbox (user_id, kind, for_date, send_after, expires_at, status, attempts, claimed_at)
  values (%L, 'bills', '2027-04-11', app.now() - interval '1 hour', app.now() + interval '1 hour', 'sending', 1, app.now() - interval '3 minutes')$q$, tests.f()));
select is(pg_temp.raw_err($q$select tests.worker_val(null, 'select jobs.wa_outbox_check()')$q$), 'DK500:wa_outbox_stuck:1', 'pemeriksaan gagal bila ada yang sending > 2 menit');
select pg_temp.claim();
select is(tests.owner_val(null, $q$select status || ':' || last_code from app.wa_outbox where for_date = '2027-04-11'$q$), 'unknown:stuck',
  'sending > 2 menit menjadi unknown dan tidak diulang');
select is(pg_temp.raw_err($q$select tests.worker_val(null, 'select jobs.wa_outbox_check()')$q$), 'ok', 'pemeriksaan bersih sesudah dirapikan');
select tests.owner_exec(null, format($q$insert into app.wa_outbox (user_id, kind, for_date, send_after, expires_at)
  values (%L, 'bills', '2027-04-13', app.now() - interval '20 minutes', app.now() + interval '1 hour')$q$, tests.f()));
select is(pg_temp.raw_err($q$select tests.worker_val(null, 'select jobs.wa_outbox_check()')$q$), 'DK500:wa_outbox_stuck:1', 'pemeriksaan gagal bila menunggu > 15 menit padahal waktunya lewat');
select tests.owner_exec(null, $q$delete from app.wa_outbox where for_date = '2027-04-13'$q$);
-- Kunci wa_reminders.
select tests.owner_exec(null, format($q$insert into app.wa_outbox (user_id, kind, for_date, send_after, expires_at)
  values (%L, 'bills', '2027-04-12', app.now() - interval '1 minute', app.now() + interval '1 hour')$q$, tests.n()));
select tests.owner_exec(null, $$insert into app.settings (key, value) values ('wa_reminders', 'off')$$);
select is(pg_temp.claim(), '-', 'wa_reminders=off: tidak ada yang diambil');
select pg_temp.at('2027-04-16 08:30+07');
select is(pg_temp.enq('bills'), '0', 'wa_reminders=off: tidak mengisi antrean');
select pg_temp.at('2027-04-15 10:09+07');
select tests.owner_exec(null, $$delete from app.settings where key = 'wa_reminders'$$);
select is((pg_temp.claim()::jsonb ->> 'kind'), 'bills', 'kunci dibuka: baris yang menunggu diambil');
select tests.owner_val(null, format($q$select id from app.wa_outbox where user_id = %L and for_date = '2027-04-12'$q$, tests.n())) as id_kunci \gset
select is(pg_temp.fin_val(tests.n(), :'id_kunci', 'skipped', 'test'), 'skipped', 'baris dikunci selesai ditutup');

-- ===== Nudge catat =====
select pg_temp.call(tests.n(), $$select api.update_wa_reminder_prefs(p_nudge_enabled => true)$$);
select pg_temp.at('2027-04-15 19:35+07');
select pg_temp.entry(tests.f(), :'fp', :'fbca');
select is(pg_temp.enq('nudge'), '1', 'hari 1: N tanpa entri dinudge; F sudah mencatat hari ini');
select is(tests.owner_val(null, format($q$select (kind = 'nudge' and expires_at = timestamptz '2027-04-15 20:45+07')::text from app.wa_outbox
  where user_id = %L and kind = 'nudge'$q$, tests.n())), 'true', 'nudge batal 20:45 WIB');
select tests.owner_exec(null, format($q$update app.wa_outbox set status = 'sent' where user_id = %L and kind = 'nudge'$q$, tests.n()));
select is(pg_temp.box(tests.n()), 'bills:failed:1,bills:skipped:1,bills:sent:1,nudge:sent:0', 'N: dua pesan hari itu (tagihan + nudge) paling banyak');
select pg_temp.at('2027-04-16 19:35+07');
select is(pg_temp.enq('nudge'), '0', 'hari 2: nudge sekali per rentang kosong (N sudah dinudge, F baru mencatat kemarin)');
select pg_temp.at('2027-04-16 19:40+07');
select pg_temp.entry(tests.n(), :'np', :'nbca');
select pg_temp.at('2027-04-17 19:35+07');
select is(pg_temp.enq('nudge'), '1', 'hari 3: N mencatat kemarin (aman); F kosong dua hari, dinudge');
select tests.owner_exec(null, format($q$update app.wa_outbox set status = 'sent' where user_id = %L and kind = 'nudge'$q$, tests.f()));
select pg_temp.at('2027-04-18 19:30+07');
select tests.web_val(tests.n(), format($q$select api.mark_no_spend_day(p_space_id => %L)$q$, :'np'));
select is(pg_temp.enq('nudge'), '0', 'hari 4: N menandai "tidak ada pengeluaran"; F sudah dinudge');
select pg_temp.at('2027-04-19 19:35+07');
select is(pg_temp.enq('nudge'), '0', 'hari 5: tanda kemarin masih berlaku');
select pg_temp.at('2027-04-20 19:35+07');
select is(pg_temp.enq('nudge'), '1', 'hari 6: rentang kosong baru, N dinudge lagi');

-- ===== Putus dan ganti nomor =====
select is(pg_temp.box(tests.n()), 'bills:failed:1,bills:skipped:1,bills:sent:1,nudge:sent:0,nudge:queued:0', 'N punya satu nudge menunggu');
select tests.web_val(tests.n(), $$select api.wa_unlink()$$);
select is(tests.web_val(tests.n(), $$select (bills_enabled::text || nudge_enabled::text || linked::text) from api.get_wa_reminder_prefs()$$), 'falsefalsefalse',
  'putus nomor mematikan kedua pengingat');
select is(tests.owner_val(null, format($q$select status || ':' || last_code from app.wa_outbox where user_id = %L and for_date = '2027-04-20'$q$, tests.n())),
  'skipped:unlinked', 'nudge yang menunggu dibatalkan');
select is(pg_temp.enq('nudge'), '0', 'tanpa nomor tidak ada pengisian');
select tests.owner_exec(null, format($q$insert into app.wa_link_codes (user_id, code_hash, expires_at)
  values (%L, encode(sha256(convert_to('ABC234', 'UTF8')), 'hex'), app.now() + interval '5 minutes')$q$, tests.n()));
select is(tests.web_val(null, $$select api.wa_confirm_link('ABC234', '+6281234560001')::text$$), tests.n()::text, 'hubung lagi');
select pg_temp.call(tests.n(), $$select api.update_wa_reminder_prefs(p_bills_enabled => true, p_nudge_enabled => true)$$);
select tests.owner_exec(null, format($q$insert into app.wa_link_codes (user_id, code_hash, expires_at)
  values (%L, encode(sha256(convert_to('DEF567', 'UTF8')), 'hex'), app.now() + interval '5 minutes')$q$, tests.n()));
select is(tests.web_val(null, $$select api.wa_confirm_link('DEF567', '+6281234560001')::text$$), tests.n()::text, 'konfirmasi nomor sama');
select is(tests.web_val(tests.n(), $$select (bills_enabled::text || nudge_enabled::text) from api.get_wa_reminder_prefs()$$), 'truetrue',
  'nomor sama: saklar tetap');
select tests.owner_exec(null, format($q$insert into app.wa_outbox (user_id, kind, for_date, send_after, expires_at)
  values (%L, 'bills', '2027-04-20', app.now() + interval '1 minute', app.now() + interval '1 hour')$q$, tests.n()));
select tests.owner_exec(null, format($q$insert into app.wa_link_codes (user_id, code_hash, expires_at)
  values (%L, encode(sha256(convert_to('GHJ789', 'UTF8')), 'hex'), app.now() + interval '5 minutes')$q$, tests.n()));
select is(tests.web_val(null, $$select api.wa_confirm_link('GHJ789', '+6281234560099')::text$$), tests.n()::text, 'ganti nomor');
select is(tests.web_val(tests.n(), $$select (bills_enabled::text || nudge_enabled::text || linked::text) from api.get_wa_reminder_prefs()$$), 'falsefalsetrue',
  'nomor berganti: pengingat mati, nomor baru terhubung');
select is(tests.owner_val(null, format($q$select status from app.wa_outbox where user_id = %L and for_date = '2027-04-20' and kind = 'bills'$q$, tests.n())),
  'skipped', 'pesan yang menunggu dibatalkan saat nomor berganti');
-- Saklar dimatikan membatalkan yang menunggu.
select pg_temp.call(tests.n(), $$select api.update_wa_reminder_prefs(p_bills_enabled => true)$$);
select tests.owner_exec(null, format($q$update app.wa_outbox set status = 'queued', last_code = null where user_id = %L and for_date = '2027-04-20' and kind = 'bills'$q$, tests.n()));
select pg_temp.call(tests.n(), $$select api.update_wa_reminder_prefs(p_bills_enabled => false)$$);
select is(tests.owner_val(null, format($q$select status || ':' || last_code from app.wa_outbox where user_id = %L and for_date = '2027-04-20' and kind = 'bills'$q$, tests.n())),
  'skipped:disabled', 'mematikan saklar membatalkan pesan jenis itu');

-- ===== Retensi =====
select tests.owner_exec(null, format($q$insert into app.wa_outbox (user_id, kind, for_date, send_after, expires_at, status)
  values (%L, 'nudge', app.today() - 31, app.now(), app.now() + interval '1 hour', 'sent'),
         (%L, 'nudge', app.today() - 29, app.now(), app.now() + interval '1 hour', 'sent')$q$, tests.n(), tests.n()));
select tests.worker_val(null, 'select jobs.purge_wa_messages()');
select is(tests.owner_val(null, format($q$select count(*) filter (where for_date = app.today() - 31) || '/' || count(*) filter (where for_date = app.today() - 29)
  from app.wa_outbox where user_id = %L$q$, tests.n())), '0/1', 'antrean lebih dari 30 hari dihapus, 29 hari tetap');

-- ===== Hapus akun =====
select pg_temp.call(tests.f(), $$select api.update_wa_reminder_prefs(p_bills_enabled => true)$$);
select tests.owner_exec(null, format($q$insert into app.wa_outbox (user_id, kind, for_date, send_after, expires_at)
  values (%L, 'bills', '2027-04-20', app.now() + interval '1 minute', app.now() + interval '1 hour')$q$, tests.f()));
select pg_temp.call(tests.f(), $$select api.request_account_deletion()$$);
select is(tests.owner_val(null, format($q$select (select bills_enabled::text from app.wa_reminder_prefs where user_id = %L) || ':' ||
    (select status from app.wa_outbox where user_id = %L and for_date = '2027-04-20')$q$, tests.f(), tests.f())), 'false:skipped',
  'permintaan hapus akun mematikan pengingat dan membatalkan antrean');
select pg_temp.at('2027-05-21 10:00+07');
select is(tests.worker_val(null, 'select jobs.purge_closed_accounts()'), '1', 'purge akun tertutup');
select is(tests.owner_val(null, format($q$select (select count(*) from app.wa_outbox where user_id = %L) || '/' ||
    (select count(*) from app.wa_reminder_prefs where user_id = %L)$q$, tests.f(), tests.f())), '0/0', 'antrean dan saklar akun terhapus ikut dibuang');

select * from finish();
rollback;
