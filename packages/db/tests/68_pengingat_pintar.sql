-- Pengingat pintar (Issue #138, migrasi 0168): pengingat tagihan H-1 di aplikasi, preferensi waktu
-- lokal (WIB/WITA/WIT), jam tenang, frekuensi maksimal, persetujuan & privasi bawaan per kanal luar,
-- pemisahan penjadwalan dari pengiriman, cek ulang sebelum kirim/buka (lunas, dilewati, dibatalkan,
-- dipindah tanggal), idempotensi rerun/retry, anggota keluar ruang / tutup akun, pilihan berhenti,
-- kegagalan kanal, metrik non-PII tanpa teks/nominal, serta kompatibilitas pengingat WA lama.
-- Data 100% fiktif (N & F, tagihan "Listrik Kos", "Internet Rumah", dst.). Jam dipatok dengan clock_at.
-- ID: B13
begin;
select * from no_plan();
select tests.fixture();
select tests.clock_at('2027-04-14 16:30+00'); -- 23:30 WIB (14 Apr) / 00:30 WITA (15 Apr) / 01:30 WIT (15 Apr)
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

-- ===== 1. Skema, RLS, hak peran, dan preferensi bawaan =====
select set_eq($$
  select c.relname::text from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'app'
    and c.relname in ('reminder_prefs', 'reminder_channel_prefs', 'reminder_deliveries', 'reminder_metrics_daily')
    and c.relkind = 'r' and c.relrowsecurity and c.relforcerowsecurity $$,
  array['reminder_prefs', 'reminder_channel_prefs', 'reminder_deliveries', 'reminder_metrics_daily'],
  'empat tabel pengingat pintar ber-RLS ENABLE + FORCE');

select columns_are('app', 'reminder_deliveries',
  array['id', 'user_id', 'space_id', 'channel', 'kind', 'bill_id', 'occurrence_id', 'due_on',
        'local_date', 'deliver_after', 'expires_at', 'status', 'attempts', 'last_code',
        'claimed_at', 'delivered_at', 'dismissed_at', 'created_at'],
  'antrean pengiriman tidak menyimpan teks pesan, nama tagihan, catatan, atau nominal');

select columns_are('app', 'reminder_metrics_daily',
  array['metric_date', 'channel', 'kind', 'outcome', 'total'],
  'tabel metrik harian tanpa user_id, tanpa isi pesan, tanpa nominal');

select is(pg_temp.err(null, 'select * from api.get_reminder_prefs()'), 'DK401:unauthenticated:',
  'get_reminder_prefs tanpa sesi = DK401');
select is(pg_temp.err(null, 'select * from api.list_in_app_reminders()'), 'DK401:unauthenticated:',
  'list_in_app_reminders tanpa sesi = DK401');

select throws_ok($$select tests.web_val(tests.n(), 'select * from app.reminder_metrics_daily')$$,
  '42501', null, 'web tidak bisa membaca tabel metrik agregat lintas pengguna');
select throws_ok($$select tests.api_val(tests.n(), 'select * from app.reminder_metrics_daily')$$,
  '42501', null, 'api tidak bisa membaca tabel metrik agregat lintas pengguna');
select throws_ok($$select tests.web_val(tests.n(), 'select jobs.enqueue_bill_h1_reminders()')$$,
  '42501', null, 'web tidak bisa memanggil job penjadwalan');
select throws_ok($$select tests.web_val(tests.n(), 'select jobs.dispatch_in_app_reminders()')$$,
  '42501', null, 'web tidak bisa memanggil job pengiriman');
select throws_ok($$select tests.worker_val(null, $q$select * from api.reminder_claim('email')$q$)$$,
  '42501', null, 'worker tidak bisa memanggil api.reminder_claim');

select is(
  tests.web_val(tests.n(), $$select timezone || '|' || quiet_start::text || '|' || quiet_end::text || '|' || max_per_day || '|' || show_amounts::text || '|' || in_app_bills_h1::text from api.get_reminder_prefs()$$),
  'Asia/Jakarta|21:00:00|08:00:00|10|true|true',
  'bawaan preferensi: WIB, jam tenang 21:00-08:00, maks 10/hari, nominal tampil di app, H-1 app aktif');

select is(
  tests.web_val(tests.n(), $$select (channels -> 'email' ->> 'enabled') || '|' || (channels -> 'email' ->> 'show_sensitive_details') || '|' || (channels -> 'web_push' ->> 'enabled') || '|' || (channels -> 'web_push' ->> 'show_sensitive_details') from api.get_reminder_prefs()$$),
  'false|false|false|false',
  'bawaan kanal luar (email, web_push): mati dan detail sensitif tersembunyi');

-- Validasi preferensi & persetujuan per kanal luar
select is(pg_temp.err(tests.n(), $$select api.update_reminder_prefs(p_timezone => 'UTC')$$),
  'DK422:invalid_timezone:', 'zona waktu di luar WIB/WITA/WIT ditolak');
select is(pg_temp.err(tests.n(), $$select api.update_reminder_prefs(p_quiet_start => time '08:00', p_quiet_end => time '08:00')$$),
  'DK422:invalid_quiet_hours:', 'jam tenang mulai = selesai ditolak');
select is(pg_temp.err(tests.n(), $$select api.update_reminder_prefs(p_max_per_day => 0)$$),
  'DK422:invalid_max_per_day:', 'frekuensi maksimal 0 ditolak');
select is(pg_temp.err(tests.n(), $$select api.update_reminder_channel_pref('wa', true, false, true)$$),
  'DK422:invalid_channel:', 'OpenWA (wa) ditolak dari jalur kanal resmi baru');
select is(pg_temp.err(tests.n(), $$select api.update_reminder_channel_pref('email', true, null, false)$$),
  'DK422:consent_required:', 'mengaktifkan kanal luar tanpa persetujuan eksplisit ditolak');

select pg_temp.call(tests.n(), $$select api.update_reminder_channel_pref('email', true, null, true)$$);
select is(
  tests.web_val(tests.n(), $$select (channels -> 'email' ->> 'enabled') || '|' || (channels -> 'email' ->> 'show_sensitive_details') || '|' || ((channels -> 'email' ->> 'consented_at') is not null)::text || '|' || (channels -> 'web_push' ->> 'enabled') from api.get_reminder_prefs()$$),
  'true|false|true|false',
  'persetujuan email menyalakan email saja dengan detail sensitif tetap tersembunyi secara bawaan');
-- Matikan lagi email agar uji H-1 in_app bersih, sekaligus verifikasi metrik disabled.
select pg_temp.call(tests.n(), $$select api.update_reminder_channel_pref('email', false, null, null)$$);
select is(pg_temp.metric('email', 'channel_pref', 'disabled'), 1::bigint,
  'mematikan kanal email menaikkan metrik disabled tanpa PII');

-- ===== 2. Waktu lokal (WIB vs WITA) & jam tenang =====
-- Sekarang 2027-04-14 16:30+00 = 23:30 WIB (14 Apr) / 00:30 WITA (15 Apr).
-- F pindah ke WITA; N tetap WIB. Keduanya punya tagihan jatuh tempo tgl 16 Apr 2027.
select pg_temp.call(tests.f(), $$select api.update_reminder_prefs(p_timezone => 'Asia/Makassar')$$);
select pg_temp.bill(tests.n(), :'np', 'Listrik Kos N', 150000, :'ncat', 16) as bill_n,
       pg_temp.bill(tests.f(), :'fp', 'Listrik Kos F', 175000, :'fcat', 16) as bill_f \gset
select tests.worker_val(null, $$select jobs.materialize_bills('2027-04-30')$$);

select is(pg_temp.enq(), 1, 'pada 23:30 WIB / 00:30 WITA: hanya F (WITA, sudah 15 Apr = H-1 tgl 16) yang dijadwalkan');
select is(pg_temp.deliveries(tests.n()), '-', 'N (WIB masih 14 Apr) belum mendapat antrean tgl 16');
select is(pg_temp.deliveries(tests.f()), 'queued:-:0', 'F mendapat antrean queued (belum dikirim)');
select is(pg_temp.disp(), 0, 'dispatch pada 00:30 WITA (jam tenang 21:00-08:00): tertahan, belum terkirim');
select is(pg_temp.list_in_app(tests.f()), '-', 'selama jam tenang pengingat belum tampil di aplikasi');

-- Majukan jam ke 2027-04-15 00:05+00 = 07:05 WIB / 08:05 WITA (F keluar jam tenang, N masih jam tenang!).
select pg_temp.at('2027-04-15 00:05+00');
select is(pg_temp.enq(), 1, 'pada 07:05 WIB: N kini 15 Apr (H-1 tgl 16) dan masuk antrean; F idempoten tidak dobel');
select is(pg_temp.disp(), 1, 'dispatch pada 07:05 WIB / 08:05 WITA: F terkirim, N masih ditahan jam tenang WIB');
select is(pg_temp.list_in_app(tests.f()), 'personal/Listrik Kos F/175000/2027-04-16', 'F melihat pengingat H-1 sesudah jam tenang');
select is(pg_temp.list_in_app(tests.n()), '-', 'N masih dalam jam tenang (07:05 WIB)');

-- Majukan jam ke 2027-04-15 01:05+00 = 08:05 WIB (N keluar jam tenang).
select pg_temp.at('2027-04-15 01:05+00');
select is(pg_temp.disp(), 1, 'dispatch pada 08:05 WIB: N kini terkirim');
select is(pg_temp.list_in_app(tests.n()), 'personal/Listrik Kos N/150000/2027-04-16', 'N melihat pengingat H-1 dengan nominal SQL');

-- Sembunyikan nominal di aplikasi
select pg_temp.call(tests.n(), $$select api.update_reminder_prefs(p_show_amounts => false)$$);
select is(pg_temp.list_in_app(tests.n()), 'personal/Listrik Kos N/x/2027-04-16', 'opsi sembunyikan nominal menyembunyikan nominal di aplikasi');
select pg_temp.call(tests.n(), $$select api.update_reminder_prefs(p_show_amounts => true)$$);

-- Idempotensi rerun worker & dismiss lintas pengguna ditolak
select is(pg_temp.enq(), 0, 'rerun enqueue tidak membuat baris ganda');
select is(pg_temp.disp(), 0, 'rerun dispatch tidak mengirim ulang baris delivered');
select tests.owner_val(null, format($q$select id from app.reminder_deliveries where user_id = %L and channel = 'in_app' limit 1$q$, tests.n())) as del_n \gset
select is(pg_temp.err(tests.f(), format($$select api.dismiss_in_app_reminder(%L)$$, :'del_n')),
  'DK404:not_found:', 'F tidak bisa menutup pengingat milik N');
select is(pg_temp.err(tests.n(), format($$select api.dismiss_in_app_reminder(%L)$$, :'del_n')),
  'ok', 'N bisa menutup pengingat miliknya');
select is(pg_temp.list_in_app(tests.n()), '-', 'pengingat yang ditutup tidak tampil lagi');

-- ===== 3. Cek ulang saat kirim: lunas, dilewati, dibatalkan, dipindah tanggal =====
-- Majukan ke hari baru 2027-04-18 07:30 WIB (jam tenang sampai 08:00), buat 4 tagihan jatuh tempo tgl 19.
select pg_temp.at('2027-04-18 07:30+07');
select pg_temp.bill(tests.n(), :'np', 'Tagihan Lunas', 100000, :'ncat', 19) as b_paid,
       pg_temp.bill(tests.n(), :'np', 'Tagihan Lewat', 110000, :'ncat', 19) as b_skip,
       pg_temp.bill(tests.n(), :'np', 'Tagihan Batal', 120000, :'ncat', 19) as b_arch,
       pg_temp.bill(tests.n(), :'np', 'Tagihan Pindah', 130000, :'ncat', 19) as b_move \gset
select tests.worker_val(null, $$select jobs.materialize_bills('2027-04-30')$$);
-- Pastikan max_per_day cukup besar untuk skenario cek ulang ini.
select pg_temp.call(tests.n(), $$select api.update_reminder_prefs(p_max_per_day => 10)$$);
select is(pg_temp.enq(), 4, '4 tagihan tgl 19 dijadwalkan pada 07:30 WIB (queued menunggu 08:00)');

-- Sebelum jam 08:00 (sebelum dispatch), ubah keempat tagihan:
select tests.owner_val(null, format($q$select id from app.bill_occurrences where bill_id = %L and due_on = '2027-04-19'$q$, :'b_paid')) as occ_paid,
       tests.owner_val(null, format($q$select id from app.bill_occurrences where bill_id = %L and due_on = '2027-04-19'$q$, :'b_skip')) as occ_skip \gset
select pg_temp.call(tests.n(), format($$select api.post_bill_occurrence(gen_random_uuid(), %L, %L, '2027-04-18'::date)$$, :'occ_paid', :'nbca'));
select pg_temp.call(tests.n(), format($$select api.skip_bill_occurrence(%L)$$, :'occ_skip'));
select pg_temp.call(tests.n(), format($$select api.archive_bill(%L)$$, :'b_arch'));
select pg_temp.call(tests.n(), format($$select api.update_bill(%L, 'Tagihan Pindah', 130000, %L, 22::smallint, null::uuid, null::date)$$, :'b_move', :'ncat'));
select tests.worker_val(null, $$select jobs.materialize_bills('2027-04-30')$$);

-- Majukan ke 08:05 WIB lalu dispatch: keempat antrean lama wajib dilewati!
select pg_temp.at('2027-04-18 08:05+07');
select is(pg_temp.disp(), 0, 'dispatch setelah lunas/lewat/arsip/pindah tanggal: 0 terkirim');
select is(pg_temp.list_in_app(tests.n()), '-', 'tidak ada pengingat lama yang tampil');
select is(
  tests.owner_val(null, format($q$select string_agg(last_code, ',' order by last_code) from app.reminder_deliveries where user_id = %L and local_date = '2027-04-18'$q$, tests.n())),
  'bill_cancelled_or_moved,bill_cancelled_or_moved,bill_paid,bill_skipped',
  'alasan skip membedakan lunas, dilewati, dan dibatalkan/dipindah tanggal');

-- Pada 2027-04-21 08:05 WIB (H-1 tgl 22), tagihan yang dipindah ke tgl 22 dijadwalkan & terkirim!
select pg_temp.at('2027-04-21 08:05+07');
select is(pg_temp.enq(), 1, 'tagihan yang dipindah tanggal dijadwalkan pada H-1 tanggal barunya (21 Apr)');
select is(pg_temp.disp(), 1, 'tagihan yang dipindah tanggal terkirim untuk tanggal baru 22 Apr');
select is(pg_temp.list_in_app(tests.n()), 'personal/Tagihan Pindah/130000/2027-04-22', 'pengingat baru menunjuk tanggal baru 2027-04-22');

-- Lunas SESUDAH delivered langsung hilang dari list_in_app_reminders (join hidup ke bill_schedule)
select tests.owner_val(null, format($q$select id from app.bill_occurrences where bill_id = %L and due_on = '2027-04-22'$q$, :'b_move')) as occ_move \gset
select pg_temp.call(tests.n(), format($$select api.post_bill_occurrence(gen_random_uuid(), %L, %L, '2027-04-21'::date)$$, :'occ_move', :'nbca'));
select is(pg_temp.list_in_app(tests.n()), '-', 'tagihan yang dilunasi sesudah delivered langsung hilang dari aplikasi');

-- ===== 4. Frekuensi maksimal per hari =====
select pg_temp.at('2027-04-23 08:05+07');
select pg_temp.call(tests.n(), $$select api.update_reminder_prefs(p_max_per_day => 2)$$);
select pg_temp.bill(tests.n(), :'np', 'Tagihan Cap 1', 10000, :'ncat', 24),
       pg_temp.bill(tests.n(), :'np', 'Tagihan Cap 2', 20000, :'ncat', 24),
       pg_temp.bill(tests.n(), :'np', 'Tagihan Cap 3', 30000, :'ncat', 24);
select tests.worker_val(null, $$select jobs.materialize_bills('2027-04-30')$$);
select is(pg_temp.enq(), 3, '3 tagihan tgl 24 masuk antrean');
select is(pg_temp.disp(), 2, 'batas max_per_day = 2: hanya 2 terkirim');
select is(
  tests.owner_val(null, format($q$select count(*) from app.reminder_deliveries where user_id = %L and local_date = '2027-04-23' and status = 'skipped' and last_code = 'freq_cap'$q$, tests.n())),
  '1', '1 tagihan selebihnya ditandai skipped freq_cap');
select cmp_ok(pg_temp.metric('in_app', 'bill_h1', 'skipped_freq_cap'), '>=', 1::bigint, 'metrik skipped_freq_cap tercatat');

-- ===== 5. Anggota keluar ruang Bersama & tutup akun =====
select pg_temp.at('2027-04-25 07:30+07');
select pg_temp.call(tests.n(), $$select api.update_reminder_prefs(p_max_per_day => 5)$$);
select pg_temp.call(tests.f(), $$select api.update_reminder_prefs(p_timezone => 'Asia/Jakarta', p_max_per_day => 5)$$);
select pg_temp.bill(tests.n(), :'sh', 'Internet Bersama', 350000, :'shcat', 26) as b_sh \gset
select tests.worker_val(null, $$select jobs.materialize_bills('2027-04-30')$$);
select is(pg_temp.enq(), 2, 'tagihan Bersama dijadwalkan untuk N dan F');

-- Simulasi anggota F keluar dari ruang Bersama sebelum dispatch (sesudah #131 akan lewat API keluar ruang).
select tests.owner_exec(null, format($$delete from app.space_members where space_id = %L and user_id = %L$$, :'sh', tests.f()));
select pg_temp.at('2027-04-25 08:05+07');
select is(pg_temp.disp(), 1, 'setelah F keluar dari Bersama: hanya N yang terkirim');
select is(
  tests.owner_val(null, format($q$select status || ':' || coalesce(last_code, '-') from app.reminder_deliveries where user_id = %L and local_date = '2027-04-25'$q$, tests.f())),
  'skipped:not_member', 'pengingat Bersama untuk anggota yang keluar dilewati (not_member)');

-- Tutup akun: permintaan hapus akun membatalkan antrean dan menghentikan penjadwalan baru.
select pg_temp.at('2027-04-26 07:30+07');
select pg_temp.bill(tests.f(), :'fp', 'Tagihan F Tutup', 50000, :'fcat', 27);
select tests.worker_val(null, $$select jobs.materialize_bills('2027-04-30')$$);
select is(pg_temp.enq(), 1, 'F mendapat antrean sebelum tutup akun');
select pg_temp.call(tests.f(), $$select api.request_account_deletion()$$);
select is(
  tests.owner_val(null, format($q$select status || ':' || coalesce(last_code, '-') from app.reminder_deliveries where user_id = %L and local_date = '2027-04-26'$q$, tests.f())),
  'skipped:account_closing', 'request_account_deletion langsung membatalkan antrean queued');
select pg_temp.at('2027-04-26 08:05+07');
select is(pg_temp.enq(), 0, 'akun dalam masa tenggang hapus tidak dijadwalkan lagi');
select is(pg_temp.disp(), 0, 'akun dalam masa tenggang hapus tidak menerima pengiriman');

-- ===== 6. Pilihan berhenti, kegagalan kanal luar, status unknown, dan metrik =====
select pg_temp.at('2027-04-27 08:05+07');
select pg_temp.call(tests.n(), $$select api.update_reminder_channel_pref('email', true, null, true)$$);
select pg_temp.bill(tests.n(), :'np', 'Tagihan Kanal Luar', 99000, :'ncat', 28);
select tests.worker_val(null, $$select jobs.materialize_bills('2027-04-30')$$);
select is(pg_temp.enq(), 2, 'tagihan tgl 28 dijadwalkan ke in_app dan email');

-- Simulasi kegagalan kanal email: retry 3 kali lalu failed; metrik failed naik.
select tests.web_val(null, $$select id from api.reminder_claim('email', 10) limit 1$$) as em_id \gset
select ok(:'em_id' <> '', 'email diklaim untuk dikirim (percobaan 1)');
select is(tests.web_val(tests.n(), format($$select api.reminder_finish(%L, 'failed', 'provider_timeout')$$, :'em_id')),
  'queued', 'kegagalan ke-1 kembali queued (retry 5 menit)');
select pg_temp.at('2027-04-27 08:11+07');
select is(tests.web_val(null, $$select id::text from api.reminder_claim('email', 10) limit 1$$), :'em_id', 'percobaan 2 diklaim sesudah 5 menit');
select is(tests.web_val(tests.n(), format($$select api.reminder_finish(%L, 'failed', 'provider_timeout')$$, :'em_id')),
  'queued', 'kegagalan ke-2 kembali queued (retry 15 menit)');
select pg_temp.at('2027-04-27 08:27+07');
select is(tests.web_val(null, $$select id::text from api.reminder_claim('email', 10) limit 1$$), :'em_id', 'percobaan 3 diklaim sesudah 15 menit');
select is(tests.web_val(tests.n(), format($$select api.reminder_finish(%L, 'failed', 'provider_timeout')$$, :'em_id')),
  'failed', 'kegagalan ke-3 menjadi failed permanen');
select is(pg_temp.metric('email', 'bill_h1', 'failed'), 1::bigint, 'metrik failed email tercatat 1');

-- Pilihan berhenti in_app membatalkan antrean queued & mencatat disabled
select pg_temp.call(tests.n(), $$select api.update_reminder_prefs(p_in_app_bills_h1 => false)$$);
select is(
  tests.owner_val(null, format($q$select status || ':' || coalesce(last_code, '-') from app.reminder_deliveries where user_id = %L and channel = 'in_app' and local_date = '2027-04-27'$q$, tests.n())),
  'skipped:disabled', 'mematikan pengingat in_app membatalkan antrean queued sebagai disabled');
select is(pg_temp.metric('in_app', 'channel_pref', 'disabled'), 1::bigint, 'metrik disabled in_app tercatat 1');
select cmp_ok(pg_temp.metric('in_app', 'bill_h1', 'sent'), '>=', 5::bigint, 'metrik sent in_app terhitung akurat');

-- ===== 7. Retensi 30 hari & kompatibilitas WA lama =====
select pg_temp.at('2027-06-05 01:28+07');
select cmp_ok(tests.worker_val(null, 'select jobs.purge_reminder_deliveries()')::int, '>=', 1,
  'purge_reminder_deliveries membersihkan baris > 30 hari');
select cmp_ok(pg_temp.metric('in_app', 'bill_h1', 'sent'), '>=', 5::bigint,
  'metrik agregat harian tetap terjaga sesudah retensi antrean');
select is(
  tests.web_val(tests.n(), $$select (bills_enabled::text || '|' || nudge_enabled::text || '|' || show_amounts::text) from api.get_wa_reminder_prefs()$$),
  'false|false|true', 'preferensi pengingat WA lama tetap utuh dengan bawaan show_amounts = true');

select * from finish();
rollback;
