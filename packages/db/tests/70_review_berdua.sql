-- Review berdua (0170): jembatan uang bersama, perubahan kategori, kesepakatan setoran (usul dan setuju),
-- ajakan, keadaan berdua, dan DQ25. Periode gajian tanggal 25; hari ini 28 Des 2026, jadi periode berjalan
-- berlabel Januari 2027 dan yang baru selesai Desember 2026.
begin;
select plan(49);
select tests.fixture();
select tests.clock_at('2026-12-28 10:00+07');
select tests.owner_exec(null, 'update app.spaces set payday_rule = 25');
select tests.owner_exec(null, $q$update app.space_members set joined_at = '2026-09-01'$q$);

select tests.space_id(tests.n(), 'personal') as np, tests.space_id(tests.f(), 'personal') as fp,
       tests.space_id(tests.n(), 'shared') as sh \gset
select tests.account(tests.n(), :'np', 'BCA', 'operasional', 90000000, '2026-10-01') as bca,
       tests.account(tests.f(), :'fp', 'BCA Farida', 'operasional', 90000000, '2026-10-01') as fbca,
       tests.account(tests.n(), :'sh', 'Kas Rumah', 'operasional', 5000000, '2026-10-01') as kas,
       tests.account(tests.n(), :'sh', 'Liburan', 'tabungan', 200000, '2026-10-01') as lib \gset
select tests.owner_val(null, format($q$select id from app.categories where space_id = %L and name = 'Makan di Luar'$q$, :'sh')) as makan,
       tests.owner_val(null, format($q$select id from app.categories where space_id = %L and name = 'Listrik & Air'$q$, :'sh')) as listrik \gset
select (tests.web_val(tests.n(), format($q$select api.create_account(gen_random_uuid(), %L, 'Emas', 'aset', null,
  '2026-10-01', 0, 'emas') ->> 'account_id'$q$, :'sh'))) as emas \gset

create function pg_temp.err(p_uid uuid, p_sql text) returns text
language plpgsql as $$
declare v_s text; v_m text; v_d text;
begin
  perform tests.web_val(p_uid, p_sql);
  return 'ok';
exception when others then
  get stacked diagnostics v_s = returned_sqlstate, v_m = message_text, v_d = pg_exception_detail;
  return v_s || ':' || v_m || ':' || coalesce(v_d, '');
end $$;
create function pg_temp.j(p_uid uuid, p_sql text) returns jsonb language sql as
  $$ select tests.web_val(p_uid, p_sql)::jsonb $$;
create function pg_temp.exp(p_space uuid, p_acc uuid, p_amt bigint, p_cat uuid, p_on date) returns void
language sql as $$
  select tests.web_val(tests.n(), format($q$select api.create_entry(gen_random_uuid(), %L, %L, 'expense', %s, %L, %L)$q$,
    p_space, p_acc, p_amt, p_cat, p_on))
$$;
create function pg_temp.trf(p_uid uuid, p_from uuid, p_to uuid, p_amt bigint, p_fee bigint, p_on date) returns void
language sql as $$
  select tests.web_val(p_uid, format($q$select api.create_transfer(gen_random_uuid(), %L, %L, %L, %s, %s, %L)$q$,
    tests.owner_val(null, format('select space_id from app.accounts where id = %L', p_from)), p_from, p_to, p_amt, p_fee, p_on))
$$;

-- ===== Data periode November (25 Okt - 24 Nov) dan Desember (25 Nov - 24 Des) =====
select pg_temp.exp(:'sh', :'kas', 100000, :'makan', '2026-11-05');
select pg_temp.exp(:'sh', :'kas', 900000, :'listrik', '2026-11-05');
select pg_temp.exp(:'sh', :'kas', 720000, :'makan', '2026-12-05');
select pg_temp.exp(:'sh', :'kas', 600000, :'listrik', '2026-12-06');
select pg_temp.trf(tests.n(), :'bca', :'kas', 3000000, 0, '2026-12-01');
select pg_temp.trf(tests.f(), :'fbca', :'kas', 2500000, 0, '2026-12-02');
select pg_temp.trf(tests.n(), :'kas', :'bca', 200000, 2500, '2026-12-03');   -- diambil + biaya transfer
select pg_temp.trf(tests.n(), :'kas', :'lib', 500000, 1000, '2026-12-04');   -- pindah di dalam Bersama
select pg_temp.trf(tests.n(), :'kas', :'emas', 400000, 0, '2026-12-07');     -- beli aset: uang keluar dari uang bersama
select tests.web_val(tests.n(), format($q$select api.create_entry(gen_random_uuid(), %L, %L, 'income', 150000, null, '2026-12-08')$q$, :'sh', :'kas'));
-- Koreksi saldo (bertanggal hari ini = periode Januari).
select tests.web_val(tests.n(), format($q$select api.reconcile_balance(gen_random_uuid(), %L, 1)$q$, :'lib'));
-- Patungan: Farida membayar belanja bersama 420.000 dari dompetnya, lalu Novanda melunasi.
select tests.web_val(tests.f(), format($q$select api.create_split(gen_random_uuid(), %L, %L, 420000, %L, '2026-12-09')$q$, :'sh', :'fbca', :'makan'));

select (pg_temp.j(tests.n(), format($q$select api.review_money(%L, '2026-12-01')$q$, :'sh'))) as m \gset
select (pg_temp.j(tests.f(), format($q$select api.review_money(%L, '2026-12-01')$q$, :'sh'))) as mf \gset
select is(:'m'::jsonb, :'mf'::jsonb, 'kedua akun membaca angka review yang sama');
select is((:'m'::jsonb ->> 'from') || ' ' || (:'m'::jsonb ->> 'to'), '2026-11-25 2026-12-22', 'periode gajian Desember');
select is((:'m'::jsonb ->> 'opening')::bigint, 4200000::bigint, 'awal = dompet operasional + tabungan sebelum periode');
select is((:'m'::jsonb ->> 'income')::bigint, 150000::bigint, 'pemasukan');
select is((:'m'::jsonb ->> 'spending')::bigint, 1323500::bigint, 'belanja = pengeluaran + biaya transfer, tanpa patungan');
select is((:'m'::jsonb ->> 'other')::bigint, -400000::bigint, 'lainnya = beli aset');
select is((:'m'::jsonb ->> 'closing')::bigint,
          (:'m'::jsonb ->> 'opening')::bigint
          + (select sum((x ->> 'setoran')::bigint - (x ->> 'diambil')::bigint)
               from jsonb_array_elements(:'m'::jsonb -> 'members') x)::bigint
          + (:'m'::jsonb ->> 'income')::bigint - (:'m'::jsonb ->> 'spending')::bigint + (:'m'::jsonb ->> 'other')::bigint,
          'awal + setoran + pemasukan - belanja - diambil + lainnya = akhir');
select is((:'m'::jsonb ->> 'closing')::bigint, 7926500::bigint, 'akhir periode Desember');
select is(pg_temp.j(tests.n(), format($q$select to_jsonb(api.shared_money_change(%L, '2026-11-25', '2026-12-22'))$q$, :'sh')),
          to_jsonb((:'m'::jsonb ->> 'closing')::bigint - (:'m'::jsonb ->> 'opening')::bigint),
          'perubahan uang bersama = akhir - awal');
select is((select string_agg((x ->> 'name') || ':' || (x ->> 'setoran') || ':' || (x ->> 'diambil') || ':' || (x ->> 'split_paid'),
                             ' ' order by x ->> 'name') from jsonb_array_elements(:'m'::jsonb -> 'members') x),
          'Farida:2500000:0:420000 Novanda:3000000:200000:0', 'setoran, diambil, belanja dari dompet pribadi per orang');
select is((select string_agg(x ->> 'setoran', ' ' order by x ->> 'user_id') from jsonb_array_elements(:'m'::jsonb -> 'members') x),
  tests.web_val(tests.n(), format($q$select string_agg(c.setoran::text, ' ' order by c.user_id)
    from api.member_contributions(%L, '2026-11-25', '2026-12-24') c$q$, :'sh')), 'setoran review = kontribusi Laporan');

-- ===== Perubahan kategori =====
select is((select tests.web_val(tests.n(), format($q$select string_agg(name || ':' || delta || ':' || amount || ':' || previous_amount, ' ' order by abs(delta) desc)
    from api.review_category_changes(%L, '2026-12-01')$q$, :'sh'))),
  'Makan di Luar:1040000:1140000:100000 Listrik & Air:-300000:600000:900000',
  'kategori induk dengan selisih terbesar; patungan ikut seperti Laporan');
select is(tests.web_val(tests.n(), format($q$select count(*) from api.review_category_changes(%L, '2026-11-01')$q$, :'sh')),
  '0', 'pembanding yang memuat catatan tertua = tanpa perbandingan');

-- ===== Ajakan =====
select is(pg_temp.j(tests.n(), format($q$select api.review_prompt(%L)$q$, :'sh')),
  '{"ready": true, "label_month": "2026-12-01", "from": "2026-11-25", "to": "2026-12-22", "next_label_month": "2027-01-01"}'::jsonb,
  'ajakan siap di 10 hari pertama');
select tests.clock_at('2027-01-04 10:00+07');
select is(pg_temp.j(tests.n(), format($q$select api.review_prompt(%L) -> 'ready'$q$, :'sh')), 'false'::jsonb,
  'ajakan hilang sesudah 10 hari');
select tests.clock_at('2026-12-28 10:00+07');
select tests.owner_exec(null, $q$update app.space_members set joined_at = '2026-12-26' where user_id = '22222222-2222-2222-2222-222222222222'$q$);
select is(pg_temp.j(tests.n(), format($q$select api.review_prompt(%L) -> 'ready'$q$, :'sh')), 'false'::jsonb,
  'pasangan bergabung sesudah periode itu berakhir: tanpa ajakan');
select tests.owner_exec(null, $q$update app.space_members set joined_at = '2026-09-01'$q$);

-- ===== Kesepakatan =====
select (pg_temp.j(tests.n(), format($q$select api.space_agreement(%L, '2027-01-01')$q$, :'sh'))) as a0 \gset
select is((:'a0'::jsonb ->> 'can_propose') || ' ' ||
  (select string_agg((x ->> 'name') || ':' || (x ->> 'prefill'), ' ' order by x ->> 'name') from jsonb_array_elements(:'a0'::jsonb -> 'members') x),
  'true Farida:2500000 Novanda:3000000', 'isi awal = setoran nyata periode yang baru selesai');
create function pg_temp.parts(a text, b text) returns text language sql immutable as $$
  select format('[{"user_id":"11111111-1111-1111-1111-111111111111","amount":%s},{"user_id":"22222222-2222-2222-2222-222222222222","amount":%s}]', a, b)
$$;
create function pg_temp.propose(p_uid uuid, p_parts text, p_note text, p_open uuid default null, p_agreed uuid default null,
                                p_label date default '2027-01-01') returns text language sql as $$
  select pg_temp.err(p_uid, format($q$select api.propose_agreement(%L, %L, %L::jsonb, %L, %L, %L)$q$,
    (select tests.space_id(tests.n(), 'shared')), p_label, p_parts, p_note, p_open, p_agreed))
$$;
create function pg_temp.open_id() returns uuid language sql as $$
  select tests.owner_val(null, $q$select id from app.space_agreements where approved_at is null and ended_at is null$q$)::uuid
$$;
select is(pg_temp.propose(tests.n(), pg_temp.parts('3000000', '2500000'), ' Makan di luar paling banyak 1 juta. '), 'ok', 'Novanda mengusulkan');
select pg_temp.open_id() as p1 \gset
select is(pg_temp.err(tests.n(), format($q$select api.approve_agreement(%L)$q$, :'p1')), 'DK422:agreement_own_proposal:',
  'pengaju tidak bisa menyetujui sendiri');
select is(pg_temp.propose(tests.f(), pg_temp.parts('1', '1'), null), 'DK409:agreement_changed:',
  'dua usulan bersamaan: yang kedua (belum melihat usulan) ditolak');
select is(pg_temp.propose(tests.f(), pg_temp.parts('3000000', '2000000'), 'Batas 1 juta', :'p1'), 'ok', 'Farida mengubah usulan');
select pg_temp.open_id() as p2 \gset
select is(pg_temp.err(tests.n(), format($q$select api.approve_agreement(%L)$q$, :'p1')), 'DK409:agreement_changed:',
  'menyetujui usulan yang sudah diganti = DK409');
select is(pg_temp.err(tests.n(), format($q$select api.approve_agreement(%L)$q$, :'p2')), 'ok', 'Novanda menyetujui usulan Farida');
select is(pg_temp.err(tests.n(), format($q$select api.approve_agreement(%L)$q$, :'p2')), 'ok', 'menyetujui ulang tanpa efek');
select is(pg_temp.j(tests.n(), format($q$select api.review_prompt(%L) -> 'ready'$q$, :'sh')), 'false'::jsonb,
  'ajakan hilang sesudah sepakat');

select pg_temp.trf(tests.f(), :'fbca', :'kas', 500000, 0, '2026-12-26');
select (pg_temp.j(tests.f(), format($q$select api.space_agreement(%L, '2027-01-01')$q$, :'sh'))) as a1 \gset
select is((:'a1'::jsonb ->> 'my_remaining')::bigint, 1500000::bigint, 'sisa bagian pemanggil (Farida)');
select is((select string_agg((x ->> 'name') || ':' || (x ->> 'deposited') || '/' || (x ->> 'agreed'), ' ' order by x ->> 'name')
  from jsonb_array_elements(:'a1'::jsonb -> 'members') x), 'Farida:500000/2000000 Novanda:0/3000000', 'setoran dari kesepakatan');

select is(pg_temp.propose(tests.n(), pg_temp.parts('null', 'null'), null, null, :'p2'), 'ok', 'usulan baru dengan setoran kosong');
select is((select pg_temp.j(tests.n(), format($q$select api.space_agreement(%L, '2027-01-01') -> 'agreed' -> 'id'$q$, :'sh'))),
  to_jsonb(:'p2'::uuid), 'kesepakatan lama tetap berlaku selama usulan baru belum disetujui');
select pg_temp.open_id() as p3 \gset
select is(pg_temp.j(tests.f(), format($q$select api.space_agreement(%L, '2027-01-01') -> 'prefill_note'$q$, :'sh')), 'null'::jsonb,
  'catatan yang dikosongkan di usulan tidak muncul lagi dari kesepakatan lama');
select is(pg_temp.err(tests.f(), format($q$select api.approve_agreement(%L)$q$, :'p3')), 'ok', 'Farida menyetujui yang baru');
select is(tests.owner_val(null, format($q$select ended_reason from app.space_agreements where id = %L$q$, :'p2')), 'superseded',
  'kesepakatan lama berakhir, tidak ditimpa');

select is(pg_temp.propose(tests.n(), pg_temp.parts('1', '1'), null, null, null, '2026-12-01'), 'DK422:agreement_period:',
  'usulan untuk periode lewat ditolak');
select is(pg_temp.propose(tests.n(), pg_temp.parts('-1', '1'), null, null, :'p3'), 'DK400:invalid_argument:parts', 'nominal negatif ditolak');
select is(pg_temp.propose(tests.n(), pg_temp.parts('1.5', '1'), null, null, :'p3'), 'DK400:invalid_argument:parts', 'nominal pecahan ditolak');
select is(pg_temp.propose(tests.n(), pg_temp.parts('1', '1'), repeat('a', 201), null, :'p3'), 'DK400:invalid_argument:note', 'catatan terlalu panjang');
select is(pg_temp.err(tests.n(), format($q$select api.propose_agreement(%L, '2027-01-01', '[]'::jsonb)$q$, :'np')),
  'DK422:agreement_not_together:', 'ruang Pribadi ditolak');
select throws_ok(format($$select tests.web_val(tests.n(), 'insert into app.space_agreements (space_id, label_month, proposed_by) values (''%s'', ''2027-01-01'', ''%s'') returning 1')$$, :'sh', tests.n()),
  '42501', null, 'web tidak bisa menulis tabel langsung');

-- ===== Keadaan berdua =====
-- Masa tenggang hapus akun: tidak ada yang berubah (pasangan tidak bisa mengetahuinya).
-- 0175: permintaan hapus akun lewat API kini membekukan Bersama (diuji di 74_keluar_bersama_akun.sql). Di sini baris permintaan ditulis langsung: jalur purge untuk Bersama yang masih berdua (permintaan lama dari sebelum 0175).
select tests.owner_exec(null, format($q$insert into app.account_closures (user_id, requested_at, purge_after) values (%L, app.now(), app.now() + interval '30 days')$q$, tests.f()));
select is((pg_temp.j(tests.n(), format($q$select api.space_agreement(%L, '2027-01-01')$q$, :'sh')) ->> 'together'), 'true',
  'masa tenggang: tetap berdua');
select is((pg_temp.j(tests.n(), format($q$select api.space_agreement(%L, '2027-01-01')$q$, :'sh')) ->> 'sendiri_mode'), 'false',
  'berdua tanpa mode Sendiri: tanpa penanda');
select tests.owner_exec(null, $q$update app.account_closures set anonymized_at = app.now()$q$);
select is((pg_temp.j(tests.n(), format($q$select api.space_agreement(%L, '2027-01-01')$q$, :'sh')) ->> 'together'), 'false',
  'akun terhapus: tidak berdua');
select is(pg_temp.propose(tests.n(), pg_temp.parts('1', '1'), null, null, :'p3'), 'DK422:agreement_not_together:', 'akun terhapus: usulan berhenti');
select is(pg_temp.j(tests.n(), format($q$select api.review_prompt(%L) -> 'ready'$q$, :'sh')), 'false'::jsonb, 'akun terhapus: tanpa ajakan');
select tests.owner_exec(null, $q$delete from app.account_closures$q$);
select tests.owner_exec(null, $q$insert into app.user_settings (user_id, space_mode, kas_terpisah_aktif)
  values ('11111111-1111-1111-1111-111111111111', 'sendiri', false)$q$);
select is((pg_temp.j(tests.f(), format($q$select api.space_agreement(%L, '2027-01-01')$q$, :'sh')) ->> 'together'), 'false',
  'mode Sendiri: tidak berdua');
select is((pg_temp.j(tests.f(), format($q$select api.space_agreement(%L, '2027-01-01')$q$, :'sh')) ->> 'sendiri_mode'), 'true',
  'mode Sendiri: pasangan mendapat penandanya');
select tests.owner_exec(null, $q$delete from app.user_settings$q$);

-- ===== Bulan kosong dan DQ25 =====
select is(pg_temp.j(tests.n(), format($q$select api.review_money(%L, '2027-03-01') -> 'has_activity'$q$, :'sh')), 'false'::jsonb, 'bulan kosong');
select is(tests.owner_val(null, $q$select violations from private.dq_run() where check_id = 'DQ25'$q$), '0', 'DQ25 bersih');
select tests.owner_exec(null, format($q$delete from app.space_agreement_parts where agreement_id = %L and user_id = '22222222-2222-2222-2222-222222222222'$q$, :'p3'));
select is(tests.owner_val(null, $q$select violations from private.dq_run() where check_id = 'DQ25'$q$), '1', 'DQ25 menangkap bagian kurang');
select throws_ok(format($$select tests.owner_exec(null, 'update app.space_agreements set note = ''x'' where id = ''%s''')$$, :'p3'),
  'DK422', 'agreement_immutable', 'isi usulan tidak bisa diubah');
select * from finish();
rollback;
