-- Perbaikan pengingat H-1 (PR #155, review): satu pengingat per (penerima, tagihan, tanggal) walau
-- update_bill membuat ulang kemunculan, antrean skipped yang syaratnya sah lagi diantrekan ulang,
-- hapus akun tidak mematikan pengingat selamanya, batas harian bawaan 10 + jumlah tersembunyi,
-- hari relatif (hari ini/besok) dari zona waktu pengguna, local_date = hari kirim.
-- Data fiktif. Jam dipatok dengan clock_at.
-- ID: B13
begin;
select * from no_plan();
select tests.fixture();
select tests.clock_at('2027-04-15 09:00+07');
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
create function pg_temp.bill(p_uid uuid, p_space uuid, p_name text, p_amount bigint, p_cat uuid, p_day int) returns uuid
language sql as $$
  select (pg_temp.call(p_uid, format(
    $q$select api.create_bill(gen_random_uuid(), %L, %L, %s, %L, %s::smallint, '2027-04-01'::date, null::date, null::uuid)$q$,
    p_space, p_name, p_amount, p_cat, p_day)) ->> 'bill_id')::uuid
$$;
create function pg_temp.enq() returns int
language sql as $$ select tests.worker_val(null, 'select jobs.enqueue_bill_h1_reminders()')::int $$;
create function pg_temp.disp() returns int
language sql as $$ select tests.worker_val(null, 'select jobs.dispatch_in_app_reminders()')::int $$;
create function pg_temp.list_in_app(p_uid uuid) returns text
language sql as $$
  select tests.web_val(p_uid, $q$select coalesce(string_agg(space_kind || '/' || name || '/' || coalesce(amount::text, 'x') || '/' || due_on::text,
    ',' order by due_on, name), '-') from api.list_in_app_reminders()$q$)
$$;
create function pg_temp.deliveries(p_uid uuid, p_ch text default 'in_app') returns text
language sql as $$
  select tests.owner_val(null, format($q$select coalesce(string_agg(status || ':' || coalesce(last_code, '-') || ':' || attempts, ',' order by created_at, id), '-')
    from app.reminder_deliveries where user_id = %L and channel = %L$q$, p_uid, p_ch))
$$;
create function pg_temp.metric(p_ch text, p_kind text, p_out text) returns bigint
language sql as $$
  select tests.owner_val(null, format($q$select coalesce(sum(total), 0) from app.reminder_metrics_daily
    where channel = %L and kind = %L and outcome = %L$q$, p_ch, p_kind, p_out))::bigint
$$;
create function pg_temp.at(p_ts text) returns void
language sql as $$ select tests.clock_at(p_ts::timestamptz) $$;

select tests.account(tests.n(), :'np', 'BCA', 'operasional', 5000000, '2027-01-01') as nbca,
       tests.account(tests.f(), :'fp', 'BCA F', 'operasional', 5000000, '2027-01-01') as fbca,
       tests.account(tests.n(), :'sh', 'Kas Rumah', 'operasional', 5000000, '2027-01-01') as kas \gset
select pg_temp.cat(:'np', 'Langganan') as ncat, pg_temp.cat(:'fp', 'Langganan') as fcat,
       pg_temp.cat(:'sh', 'Internet') as shcat \gset


select pg_temp.cat(:'np', 'Langganan') as ncat \gset
create function pg_temp.upd(p_uid uuid, p_bill uuid, p_amount bigint, p_cat uuid, p_day int) returns void
language sql as $$
  select pg_temp.call(p_uid, format($q$select api.update_bill(%L, 'Tagihan', %s, %L, %s::smallint, null::uuid, null::date)$q$, p_bill, p_amount, p_cat, p_day))
$$;
create function pg_temp.rows(p_uid uuid) returns text language sql as $$
  select tests.owner_val(null, format($q$select count(*) || ':' || coalesce(string_agg(status || '/' || coalesce(last_code, '-') ||
    '/' || (occurrence_id = (select o.id from app.bill_occurrences o where o.bill_id = d.bill_id and o.due_on = d.due_on))::text, ',' order by d.created_at, d.id), '-')
    from app.reminder_deliveries d where d.user_id = %L and d.channel = 'in_app'$q$, p_uid))
$$;

-- ===== Bug 6: bawaan 10 per hari =====
select is(tests.web_val(tests.n(), 'select max_per_day::text from api.get_reminder_prefs()'), '10', 'bawaan batas harian 10');
select is(tests.owner_val(null, $q$select column_default from information_schema.columns where table_schema = 'app'
  and table_name = 'reminder_prefs' and column_name = 'max_per_day'$q$), '10', 'default kolom max_per_day = 10');

-- ===== Bug 3: update_bill tidak menggandakan dan tidak membangkitkan yang ditutup =====
select pg_temp.bill(tests.n(), :'np', 'Tagihan', 100000, :'ncat', 16) as b1 \gset
select tests.worker_val(null, $$select jobs.materialize_bills('2027-04-30')$$);
select is(pg_temp.enq(), 1, 'tagihan tgl 16 diantrekan pada 15 Apr');
select pg_temp.upd(tests.n(), :'b1', 110000, :'ncat', 16);
select tests.worker_val(null, $$select jobs.materialize_bills('2027-04-30')$$);
select pg_temp.enq();
select is(pg_temp.rows(tests.n()), '1:queued/-/true', 'satu baris, occurrence_id mengikuti kemunculan terbaru');
select is(pg_temp.disp(), 1, 'dispatch tetap mengirim satu pengingat (tidak hilang karena occurrence_id berganti)');
select is(pg_temp.list_in_app(tests.n()), 'personal/Tagihan/110000/2027-04-16', 'daftar menampilkan satu pengingat dengan nominal baru');
select pg_temp.upd(tests.n(), :'b1', 120000, :'ncat', 16);
select tests.worker_val(null, $$select jobs.materialize_bills('2027-04-30')$$);
select is(pg_temp.list_in_app(tests.n()), 'personal/Tagihan/120000/2027-04-16', 'update_bill sesudah delivered: pengingat tetap tampil satu kali');
select pg_temp.enq();
select is(pg_temp.rows(tests.n()), '1:delivered/-/true', 'occurrence_id baris delivered diperbarui');
select tests.owner_val(null, format($q$select id from app.reminder_deliveries where user_id = %L$q$, tests.n())) as del1 \gset
select pg_temp.call(tests.n(), format($$select api.dismiss_in_app_reminder(%L)$$, :'del1'));
select pg_temp.upd(tests.n(), :'b1', 130000, :'ncat', 16);
select tests.worker_val(null, $$select jobs.materialize_bills('2027-04-30')$$);
select pg_temp.enq();
select is(pg_temp.list_in_app(tests.n()), '-', 'daftar tetap kosong sesudah ditutup');
select is(pg_temp.rows(tests.n()), '1:delivered/-/true', 'tetap satu baris');

-- ===== Bug 2: hari relatif dari tanggal jatuh tempo di zona waktu pengguna =====
select is(tests.web_val(tests.n(), $$select coalesce(string_agg(days_until::text, ','), '-') from api.list_in_app_reminders()$$), '-',
  'ditutup: tidak ada baris');
select pg_temp.bill(tests.n(), :'np', 'Tagihan Hari', 50000, :'ncat', 19) as b2 \gset
select pg_temp.at('2027-04-18 09:00+07');
select tests.worker_val(null, $$select jobs.materialize_bills('2027-04-30')$$);
select is(pg_temp.enq(), 1, 'tagihan tgl 19 diantrekan pada 18 Apr');
select is(pg_temp.disp(), 1, 'terkirim');
select is(tests.web_val(tests.n(), $$select days_until::text from api.list_in_app_reminders()$$), '1', 'H-1: days_until = 1 (besok)');
select pg_temp.at('2027-04-19 09:00+07');
select is(tests.web_val(tests.n(), $$select days_until::text from api.list_in_app_reminders()$$), '0', 'hari jatuh tempo: days_until = 0 (hari ini)');
select pg_temp.call(tests.n(), $$select api.update_reminder_prefs(p_timezone => 'Asia/Jayapura')$$);
select pg_temp.at('2027-04-18 16:30+00');
select is(tests.web_val(tests.n(), $$select days_until::text from api.list_in_app_reminders()$$), '0', 'WIT: pukul 23:30 UTC sudah 19 Apr, hari ini');
select pg_temp.call(tests.n(), $$select api.update_reminder_prefs(p_timezone => 'Asia/Jakarta')$$);

-- ===== Bug 7: local_date = hari lokal saat delivered =====
select pg_temp.bill(tests.n(), :'np', 'Tagihan Malam', 70000, :'ncat', 23) as b3 \gset
select pg_temp.at('2027-04-22 21:30+07');
select tests.worker_val(null, $$select jobs.materialize_bills('2027-04-30')$$);
select is(pg_temp.enq(), 1, 'antre pukul 21:30 (jam tenang)');
select is(tests.owner_val(null, format($q$select local_date::text from app.reminder_deliveries where bill_id = %L$q$, :'b3')), '2027-04-22', 'local_date awal = hari antre');
select pg_temp.at('2027-04-23 08:05+07');
select is(pg_temp.disp(), 1, 'terkirim pukul 08:05 hari jatuh tempo');
select is(tests.owner_val(null, format($q$select local_date::text from app.reminder_deliveries where bill_id = %L$q$, :'b3')), '2027-04-23', 'local_date = hari kirim');

-- ===== Bug 4: baris skipped yang syaratnya sah lagi diantrekan ulang =====
select pg_temp.bill(tests.n(), :'np', 'Tagihan Ulang', 80000, :'ncat', 26) as b4 \gset
select pg_temp.at('2027-04-25 09:00+07');
select tests.worker_val(null, $$select jobs.materialize_bills('2027-04-30')$$);
select is(pg_temp.enq(), 1, 'antre tgl 26');
select pg_temp.call(tests.n(), $$select api.update_reminder_prefs(p_in_app_bills_h1 => false)$$);
select is(tests.owner_val(null, format($q$select status || ':' || last_code from app.reminder_deliveries where bill_id = %L$q$, :'b4')), 'skipped:disabled', 'dimatikan: skipped disabled');
select pg_temp.call(tests.n(), $$select api.update_reminder_prefs(p_in_app_bills_h1 => true)$$);
select pg_temp.enq();
select is(tests.owner_val(null, format($q$select status from app.reminder_deliveries where bill_id = %L$q$, :'b4')), 'queued', 'dinyalakan lagi: diantrekan ulang');
select is(pg_temp.disp(), 1, 'terkirim sesudah diantrekan ulang');
-- dilewati lalu dibatalkan lewat unskip
select pg_temp.bill(tests.n(), :'np', 'Tagihan Lewat', 90000, :'ncat', 26) as b5 \gset
select tests.worker_val(null, $$select jobs.materialize_bills('2027-04-30')$$);
select pg_temp.enq();
select tests.owner_val(null, format($q$select id from app.bill_occurrences where bill_id = %L and due_on = '2027-04-26'$q$, :'b5')) as occ5 \gset
select pg_temp.call(tests.n(), format($$select api.skip_bill_occurrence(%L)$$, :'occ5'));
select is(pg_temp.disp(), 0, 'dilewati: tidak terkirim');
select is(tests.owner_val(null, format($q$select status || ':' || last_code from app.reminder_deliveries where bill_id = %L$q$, :'b5')), 'skipped:bill_skipped', 'skipped bill_skipped');
select pg_temp.call(tests.n(), format($$select api.unskip_bill_occurrence(%L)$$, :'occ5'));
select pg_temp.enq();
select is(tests.owner_val(null, format($q$select status from app.reminder_deliveries where bill_id = %L$q$, :'b5')), 'queued', 'dibatalkan dilewati: diantrekan ulang');
select is(pg_temp.disp(), 1, 'terkirim');

-- ===== Bug 6b: batas harian tidak diantrekan ulang; jumlah tersembunyi dilaporkan =====
select pg_temp.call(tests.n(), $$select api.update_reminder_prefs(p_max_per_day => 2)$$);
select pg_temp.at('2027-04-27 09:00+07');
select pg_temp.bill(tests.n(), :'np', 'Cap A', 1000, :'ncat', 28), pg_temp.bill(tests.n(), :'np', 'Cap B', 2000, :'ncat', 28),
       pg_temp.bill(tests.n(), :'np', 'Cap C', 3000, :'ncat', 28);
select tests.worker_val(null, $$select jobs.materialize_bills('2027-04-30')$$);
select is(pg_temp.enq(), 3, 'tiga tagihan tgl 28');
select is(pg_temp.disp(), 2, 'dua terkirim');
select is(tests.web_val(tests.n(), $$select api.hidden_in_app_reminders()::text$$), '1', 'satu tagihan tersembunyi dilaporkan');
select is(pg_temp.enq(), 0, 'freq_cap tidak diantrekan ulang');
select is(tests.web_val(tests.n(), $$select api.hidden_in_app_reminders()::text$$), '1', 'tetap satu tersembunyi');
select pg_temp.at('2027-04-29 09:00+07');
select is(tests.web_val(tests.n(), $$select api.hidden_in_app_reminders()::text$$), '0', 'sesudah jatuh tempo tidak dihitung lagi');

-- ===== Bug 5: hapus akun tidak mematikan pengingat =====
select pg_temp.call(tests.f(), $$select api.update_reminder_prefs(p_max_per_day => 5)$$);
select pg_temp.cat(:'fp', 'Langganan') as fcat \gset
select pg_temp.call(tests.f(), $$select api.request_account_deletion()$$);
select is(tests.web_val(tests.f(), $$select in_app_bills_h1::text from api.get_reminder_prefs()$$), 'true', 'hapus akun tidak mengubah pilihan pengingat');
select pg_temp.call(tests.f(), $$select api.cancel_account_deletion()$$);
select pg_temp.at('2027-05-01 09:00+07');
select pg_temp.bill(tests.f(), :'fp', 'Tagihan F', 40000, :'fcat', 2) as bf \gset
select tests.worker_val(null, $$select jobs.materialize_bills('2027-05-31')$$);
select is(pg_temp.enq(), 1, 'sesudah batal hapus akun pengingat tetap jalan');
select is(pg_temp.deliveries(tests.f()), 'queued:-:0', 'antrean terbentuk');
-- diantrekan, lalu minta hapus (skipped account_closing), batal, antre ulang
select pg_temp.call(tests.f(), $$select api.request_account_deletion()$$);
select is(pg_temp.deliveries(tests.f()), 'skipped:account_closing:0', 'minta hapus: antrean dibatalkan');
select pg_temp.call(tests.f(), $$select api.cancel_account_deletion()$$);
select pg_temp.enq();
select is(pg_temp.deliveries(tests.f()), 'queued:-:0', 'batal hapus: diantrekan ulang');

select * from finish();
rollback;
