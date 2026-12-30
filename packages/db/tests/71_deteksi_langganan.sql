-- Penyempurnaan deteksi langganan otomatis (migrasi 0171):
-- 1. Harga naik: nama sama, nominal tetap >= 2 bulan lalu naik -> 1 saran (harga lama, harga baru, selisih).
-- 2. Nama sedikit beda: abaikan nomor referensi, tanggal, dan tanda baca; tidak gabungkan layanan berbeda.
-- 3. Langganan tahunan: minimal 2 kali dengan jarak ~12 bulan (330..395 hari), terakhir <= 400 hari.
-- 4. Total perkiraan per bulan dan per tahun (SQL bigint) hanya dari saran terdeteksi yang belum jadi tagihan.
-- 5. Belanja biasa berulang (mis. makan siang, kopi, atau > 1x per bulan) tidak muncul sebagai langganan.
-- 6. Sudah jadi tagihan aktif, sudah diabaikan pada harga sama, data kosong, dan isolasi ruang (B13).
-- Jam tiruan 2027-03-10 10:00 WIB; seluruh data fiktif.
begin;
select plan(24);
select tests.fixture();
select tests.clock_at('2027-03-10 10:00+07');

select tests.space_id(tests.n(), 'personal') as np, tests.space_id(tests.n(), 'shared') as sh \gset

create function pg_temp.cat(p_space uuid, p_name text) returns uuid
language sql as $$
  select tests.owner_val(null, format(
    $q$select id from app.categories where space_id = %L and name = %L and archived_at is null$q$,
    p_space, p_name))::uuid
$$;
create function pg_temp.call(p_uid uuid, p_sql text) returns jsonb
language sql as $$ select tests.web_val(p_uid, p_sql)::jsonb $$;
create function pg_temp.err(p_uid uuid, p_sql text) returns text
language plpgsql as $$
declare
  v_state  text;
  v_msg    text;
  v_detail text;
begin
  perform tests.web_val(p_uid, p_sql);
  return 'ok';
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text, v_detail = pg_exception_detail;
  return v_state || ':' || v_msg || ':' || coalesce(v_detail, '');
end $$;
create function pg_temp.bill(p_uid uuid, p_space uuid, p_name text, p_amount bigint, p_cat uuid, p_day int,
  p_starts date, p_acc uuid) returns uuid
language sql as $$
  select (pg_temp.call(p_uid, format(
    $q$select api.create_bill(gen_random_uuid(), %L, %L, %s, %L, %s::smallint, %L::date, null::date, %L::uuid)$q$,
    p_space, p_name, p_amount, p_cat, p_day, p_starts, p_acc)) ->> 'bill_id')::uuid
$$;
create function pg_temp.spend(p_uid uuid, p_space uuid, p_acc uuid, p_amount bigint, p_on date, p_desc text) returns uuid
language sql as $$
  select (pg_temp.call(p_uid, format(
    $q$select api.create_entry(gen_random_uuid(), %L, %L, 'expense', %s, null, %L::date, %L, false)$q$,
    p_space, p_acc, p_amount, p_on, p_desc)) ->> 'entry_id')::uuid
$$;
create function pg_temp.subs_detail(p_uid uuid, p_space uuid) returns text
language sql as $$
  select tests.web_val(p_uid, format($q$select coalesce(string_agg(
      app.subscription_key(x.name) || ':' || x.cadence || ':' || x.amount || ':'
      || coalesce(x.previous_amount::text, '-') || ':' || coalesce(x.price_diff::text, '-') || ':'
      || x.months || ':' || x.day_of_month,
      ',' order by app.subscription_key(x.name) collate "C"), '-')
    from api.detect_subscriptions(%L) x$q$, p_space))
$$;
create function pg_temp.subs_totals(p_uid uuid, p_space uuid) returns text
language sql as $$
  select tests.web_val(p_uid, format($q$select coalesce(
      (select x.est_monthly_total::text || ':' || x.est_yearly_total::text
         from api.detect_subscriptions(%L) x limit 1), '-')$q$, p_space))
$$;

create function pg_temp.sub_key(p_text text) returns text
language sql as $$
  select tests.web_val(null, format($q$select app.subscription_key(%L)$q$, p_text))
$$;

select tests.account(tests.n(), :'np', 'BCA Utama', 'operasional', 100000000, '2024-01-01') as bca,
       tests.account(tests.n(), :'sh', 'Kas Bersama', 'operasional', 50000000, '2024-01-01') as kas \gset
select pg_temp.cat(:'np', 'Langganan') as lang \gset

-- ===== 1. Kontrak fungsi & kolom hasil =====
select is((select p.prosecdef || ':' || p.provolatile::text || ':' || p.proowner::regrole
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'api' and p.proname = 'detect_subscriptions'),
  'false:s:dompetku_owner', 'api.detect_subscriptions tetap INVOKER STABLE milik dompetku_owner');
select is((select pg_get_function_result(p.oid) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'api' and p.proname = 'detect_subscriptions'),
  'TABLE(name text, amount bigint, months integer, last_on date, day_of_month integer, '
  || 'category_id uuid, account_id uuid, cadence text, previous_amount bigint, price_diff bigint, '
  || 'est_monthly_total bigint, est_yearly_total bigint)',
  'kolom hasil memuat cadence, harga lama, selisih, dan total perkiraan bulanan/tahunan bertipe bigint');

-- ===== 2. Normalisasi nama (app.subscription_key) =====
select is(pg_temp.sub_key('Awan Data #INV-202701'), 'awan data', 'normalisasi menghapus #INV-...');
select is(pg_temp.sub_key('Awan Data - Feb 2027 (Ref: 9912)'), 'awan data', 'normalisasi menghapus bulan, tahun, Ref, dan tanda baca');
select is(pg_temp.sub_key('AWAN DATA 04/03/2027'), 'awan data', 'normalisasi menghapus tanggal DD/MM/YYYY');
select is(pg_temp.sub_key('Domain Fiktif 2026'), 'domain fiktif', 'normalisasi menghapus tahun 4 digit');
select ok(pg_temp.sub_key('Stream Plus') <> pg_temp.sub_key('Stream Musik'),
  'dua layanan berbeda tidak digabung: Stream Plus vs Stream Musik');
select ok(pg_temp.sub_key('Cloud 50GB - Jan 2027') <> pg_temp.sub_key('Cloud 200GB - Jan 2027'),
  'dua paket berbeda tidak digabung: Cloud 50GB vs Cloud 200GB');

-- ===== 3. Data kosong =====
select is(pg_temp.subs_detail(tests.n(), :'np'), '-', 'data kosong: 0 saran langganan');
select is(pg_temp.subs_totals(tests.n(), :'np'), '-', 'data kosong: tidak ada baris total');

-- ===== 4. Isi data fiktif untuk semua kasus =====
-- 4a. Harga naik: 2 bulan tetap (54.000) lalu naik jadi 65.000.
select pg_temp.spend(tests.n(), :'np', :'bca', 54000, '2027-01-12', 'Streaming Biru');
select pg_temp.spend(tests.n(), :'np', :'bca', 54000, '2027-02-12', 'Streaming Biru');
select pg_temp.spend(tests.n(), :'np', :'bca', 65000, '2027-03-05', 'Streaming Biru');

-- 4b. Harga naik: 3 bulan tetap (49.000) lalu naik jadi 59.000 -> tetap SATU baris, tidak ganda.
select pg_temp.spend(tests.n(), :'np', :'bca', 49000, '2026-12-08', 'Musik Awan');
select pg_temp.spend(tests.n(), :'np', :'bca', 49000, '2027-01-08', 'Musik Awan');
select pg_temp.spend(tests.n(), :'np', :'bca', 49000, '2027-02-08', 'Musik Awan');
select pg_temp.spend(tests.n(), :'np', :'bca', 59000, '2027-03-08', 'Musik Awan');

-- 4c. Harga turun & harga acak -> bukan harga naik dan tidak terdeteksi.
select pg_temp.spend(tests.n(), :'np', :'bca', 80000, '2027-01-14', 'Harga Turun');
select pg_temp.spend(tests.n(), :'np', :'bca', 80000, '2027-02-14', 'Harga Turun');
select pg_temp.spend(tests.n(), :'np', :'bca', 70000, '2027-03-06', 'Harga Turun');

select pg_temp.spend(tests.n(), :'np', :'bca', 21000, '2027-01-10', 'Harga Acak');
select pg_temp.spend(tests.n(), :'np', :'bca', 22000, '2027-02-10', 'Harga Acak');
select pg_temp.spend(tests.n(), :'np', :'bca', 23000, '2027-03-06', 'Harga Acak');

-- 4d. Nama sedikit beda (nomor referensi, tanggal, tanda baca) -> 1 langganan.
select pg_temp.spend(tests.n(), :'np', :'bca', 75000, '2027-01-18', 'Awan Data #INV-202701');
select pg_temp.spend(tests.n(), :'np', :'bca', 75000, '2027-02-18', 'Awan Data - Feb 2027 (Ref: 9912)');
select pg_temp.spend(tests.n(), :'np', :'bca', 75000, '2027-03-04', 'AWAN DATA 04/03/2027');

-- 4e. Layanan berbeda tidak boleh digabung.
select pg_temp.spend(tests.n(), :'np', :'bca', 60000, '2027-01-03', 'Stream Plus');
select pg_temp.spend(tests.n(), :'np', :'bca', 60000, '2027-02-03', 'Stream Plus');
select pg_temp.spend(tests.n(), :'np', :'bca', 60000, '2027-03-03', 'Stream Plus');
select pg_temp.spend(tests.n(), :'np', :'bca', 60000, '2027-02-03', 'Stream Musik');
select pg_temp.spend(tests.n(), :'np', :'bca', 60000, '2027-03-03', 'Stream Musik');
select pg_temp.spend(tests.n(), :'np', :'bca', 15000, '2027-02-04', 'Cloud 50GB');
select pg_temp.spend(tests.n(), :'np', :'bca', 15000, '2027-03-04', 'Cloud 50GB');
select pg_temp.spend(tests.n(), :'np', :'bca', 15000, '2027-01-04', 'Cloud 200GB');
select pg_temp.spend(tests.n(), :'np', :'bca', 15000, '2027-03-04', 'Cloud 200GB');

-- 4f. Langganan tahunan: jarak ~12 bulan (330..395 hari), aktif <= 400 hari lalu.
select pg_temp.spend(tests.n(), :'np', :'bca', 240000, '2026-03-01', 'Domain Fiktif 2026');
select pg_temp.spend(tests.n(), :'np', :'bca', 240000, '2027-03-02', 'Domain Fiktif 2027');
select pg_temp.spend(tests.n(), :'np', :'bca', 600000, '2025-03-01', 'Lisensi Tahunan');
select pg_temp.spend(tests.n(), :'np', :'bca', 600000, '2026-03-01', 'Lisensi Tahunan');
-- Tahunan berhenti (> 400 hari) & jarak bukan ~12 bulan -> tidak terdeteksi.
select pg_temp.spend(tests.n(), :'np', :'bca', 300000, '2024-01-10', 'Tahunan Berhenti');
select pg_temp.spend(tests.n(), :'np', :'bca', 300000, '2025-01-10', 'Tahunan Berhenti');
select pg_temp.spend(tests.n(), :'np', :'bca', 200000, '2026-08-01', 'Setengah Tahunan');
select pg_temp.spend(tests.n(), :'np', :'bca', 200000, '2027-03-01', 'Setengah Tahunan');

-- 4g. Belanja biasa yang berulang -> TIDAK boleh muncul.
select pg_temp.spend(tests.n(), :'np', :'bca', 25000, '2027-01-09', 'Makan siang');
select pg_temp.spend(tests.n(), :'np', :'bca', 25000, '2027-02-09', 'Makan siang');
select pg_temp.spend(tests.n(), :'np', :'bca', 25000, '2027-03-09', 'Makan siang');
select pg_temp.spend(tests.n(), :'np', :'bca', 28000, '2027-01-05', 'Kopi Susu');
select pg_temp.spend(tests.n(), :'np', :'bca', 28000, '2027-01-12', 'Kopi Susu');
select pg_temp.spend(tests.n(), :'np', :'bca', 28000, '2027-02-05', 'Kopi Susu');
select pg_temp.spend(tests.n(), :'np', :'bca', 28000, '2027-02-15', 'Kopi Susu');
select pg_temp.spend(tests.n(), :'np', :'bca', 28000, '2027-03-02', 'Kopi Susu');
select pg_temp.spend(tests.n(), :'np', :'bca', 28000, '2027-03-08', 'Kopi Susu');
select pg_temp.spend(tests.n(), :'np', :'bca', 35000, '2027-01-02', 'Warung Soto Pak Budi');
select pg_temp.spend(tests.n(), :'np', :'bca', 35000, '2027-01-19', 'Warung Soto Pak Budi');
select pg_temp.spend(tests.n(), :'np', :'bca', 35000, '2027-02-04', 'Warung Soto Pak Budi');
select pg_temp.spend(tests.n(), :'np', :'bca', 35000, '2027-02-20', 'Warung Soto Pak Budi');
select pg_temp.spend(tests.n(), :'np', :'bca', 35000, '2027-03-01', 'Warung Soto Pak Budi');
select pg_temp.spend(tests.n(), :'np', :'bca', 35000, '2027-03-07', 'Warung Soto Pak Budi');

-- 4h. Sudah jadi tagihan aktif -> tidak muncul dan tidak masuk total.
select pg_temp.spend(tests.n(), :'np', :'bca', 350000, '2027-01-05', 'Internet Rumah #INV-01');
select pg_temp.spend(tests.n(), :'np', :'bca', 350000, '2027-02-05', 'Internet Rumah #INV-02');
select pg_temp.spend(tests.n(), :'np', :'bca', 350000, '2027-03-05', 'Internet Rumah #INV-03');
select pg_temp.bill(tests.n(), :'np', 'Internet Rumah', 350000, :'lang', 5, '2027-04-01', :'bca');

-- ===== 5. Asersi hasil deteksi lengkap =====
select is(pg_temp.subs_detail(tests.n(), :'np'),
  'awan data:monthly:75000:-:-:3:4,'
  || 'domain fiktif:yearly:240000:-:-:2:2,'
  || 'lisensi tahunan:yearly:600000:-:-:2:1,'
  || 'musik awan:monthly:59000:49000:10000:4:8,'
  || 'stream plus:monthly:60000:-:-:3:3,'
  || 'streaming biru:monthly:65000:54000:11000:3:5',
  'deteksi tepat: harga naik (1 baris), nama beda sedikit, tahunan; belanja biasa/tagihan/turun/acak tersaring');

-- Total: bulanan (75k+59k+60k+65k)*12 = 3.108.000; tahunan (240k+600k) = 840.000 -> total tahunan 3.948.000, bulanan 329.000.
select is(pg_temp.subs_totals(tests.n(), :'np'), '329000:3948000',
  'total perkiraan per bulan (329.000) dan per tahun (3.948.000) dari SQL bigint, tanpa tagihan aktif');

-- ===== 6. Abaikan saran: tetap tersembunyi pada harga sama, muncul kembali jika harga naik =====
select is(pg_temp.call(tests.n(), format($q$select api.dismiss_subscription(%L, 'AWAN DATA 04/03/2027', 75000)$q$, :'np')),
  '{"dismissed": true}'::jsonb, 'abaikan Awan Data 75.000');
select ok(pg_temp.subs_detail(tests.n(), :'np') !~ 'awan data',
  'Awan Data hilang sesudah diabaikan pada harga 75.000');
-- Total berkurang 75.000/bulan dan 900.000/tahun -> 254.000 : 3.048.000.
select is(pg_temp.subs_totals(tests.n(), :'np'), '254000:3048000',
  'total perkiraan otomatis mengeluarkan saran yang diabaikan');

-- Bulan berikutnya (2027-04-06) muncul transaksi Awan Data harga sama dengan nomor invoice baru -> tetap tersembunyi.
select tests.clock_at('2027-04-10 10:00+07');
select pg_temp.spend(tests.n(), :'np', :'bca', 75000, '2027-04-06', 'Awan Data #INV-202704');
select ok(pg_temp.subs_detail(tests.n(), :'np') !~ 'awan data',
  'Awan Data dengan referensi baru di harga sama (75.000) tetap tidak muncul sesudah diabaikan');

-- Bulan berikutnya lagi (2027-05-06) harga Awan Data naik jadi 85.000 -> muncul kembali dengan harga lama & selisih!
select tests.clock_at('2027-05-10 10:00+07');
select pg_temp.spend(tests.n(), :'np', :'bca', 85000, '2027-05-06', 'Awan Data #INV-202705');
select ok(pg_temp.subs_detail(tests.n(), :'np') ~ 'awan data:monthly:85000:75000:10000:5:6',
  'Awan Data muncul kembali saat harga naik ke 85.000 (harga lama 75.000, selisih 10.000)');

-- ===== 7. Isolasi ruang (B13) =====
select tests.clock_at('2027-03-10 10:00+07');
select is(pg_temp.subs_detail(tests.n(), :'sh'), '-', 'ruang Bersama tidak melihat pola Pribadi N');
select is(pg_temp.subs_totals(tests.n(), :'sh'), '-', 'total ruang Bersama kosong tanpa data Pribadi');
select is(pg_temp.err(tests.f(), format($q$select count(*) from api.detect_subscriptions(%L)$q$, :'np')),
  'DK404:space_not_found:', 'Farida tidak bisa membaca deteksi langganan Pribadi N');
select is(pg_temp.err(tests.f(), format($q$select api.dismiss_subscription(%L, 'Streaming Biru', 65000)$q$, :'np')),
  'DK404:space_not_found:', 'Farida tidak bisa mengabaikan saran di Pribadi N');
select is(pg_temp.err(tests.x(), format($q$select count(*) from api.detect_subscriptions(%L)$q$, :'sh')),
  'DK404:space_not_found:', 'orang luar ditolak di ruang Bersama');

-- Pastikan abaikan di Bersama tidak mengganggu Pribadi.
select pg_temp.spend(tests.n(), :'sh', :'kas', 120000, '2027-01-10', 'Cloud Bersama');
select pg_temp.spend(tests.n(), :'sh', :'kas', 120000, '2027-02-10', 'Cloud Bersama');
select pg_temp.spend(tests.n(), :'sh', :'kas', 120000, '2027-03-05', 'Cloud Bersama');
select is(pg_temp.subs_detail(tests.f(), :'sh'), 'cloud bersama:monthly:120000:-:-:3:5',
  'Farida melihat saran ruang Bersama sendiri tanpa data Pribadi N');
select is(pg_temp.subs_totals(tests.f(), :'sh'), '120000:1440000',
  'total ruang Bersama hanya menghitung langganan Bersama');

select * from finish();
rollback;
