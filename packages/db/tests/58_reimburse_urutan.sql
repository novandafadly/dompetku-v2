-- BUG-19 (0161): urutan cek api.create_reimbursement. Entri dicari hanya di ruang milik pemanggil sebelum
-- dikunci: bukan anggota selalu DK404 entry_not_found, bahkan bila argumen lain tidak sah (dompet tidak ada,
-- nominal 0) sehingga tidak ada galat yang membedakan "entri ada di ruang lain" dari "entri tidak ada";
-- baris entri ruang lain tidak terkunci; perilaku anggota tidak berubah.
-- ID: B10, B24
begin;
select plan(5);
select tests.fixture();
select tests.clock_at('2026-03-20 10:00+07');

select tests.space_id(tests.n(), 'personal') as np, tests.space_id(tests.f(), 'personal') as fp \gset
select tests.account(tests.n(), :'np', 'BCA', 'operasional', 2000000, '2026-01-01') as bca,
       tests.account(tests.f(), :'fp', 'BCA Farida', 'operasional', 400000, '2026-01-01') as fbca \gset
select (tests.web_val(tests.n(), format($q$select api.create_entry(gen_random_uuid(), %L, %L, 'expense', 100000, null,
         null, 'Talangan', true) ->> 'entry_id'$q$, :'np', :'bca')))::uuid as nt \gset

-- Pasangan (bukan anggota ruang Pribadi N) dengan argumen sah dan tidak sah: selalu entry_not_found.
select throws_ok(
  format($$select tests.web_val(%L, $q$select api.create_reimbursement(gen_random_uuid(), %L, %L, 1)$q$)$$,
         tests.f(), :'nt', :'fbca'),
  'DK404', 'entry_not_found', 'bukan anggota, argumen sah: entry_not_found');
select throws_ok(
  format($$select tests.web_val(%L, $q$select api.create_reimbursement(gen_random_uuid(), %L, gen_random_uuid(), 1)$q$)$$,
         tests.f(), :'nt'),
  'DK404', 'entry_not_found', 'bukan anggota, dompet tidak ada: tetap entry_not_found (tanpa oracle)');
select throws_ok(
  format($$select tests.web_val(%L, $q$select api.create_reimbursement(gen_random_uuid(), gen_random_uuid(), %L, 1)$q$)$$,
         tests.f(), :'fbca'),
  'DK404', 'entry_not_found', 'entri tidak ada: entry_not_found');
-- Anggota: perilaku sama seperti sebelumnya.
select is(tests.web_val(tests.n(), format($q$select api.create_reimbursement(gen_random_uuid(), %L, %L, 40000) ->> 'remaining'$q$,
          :'nt', :'bca')), '60000', 'anggota: reimburse sebagian, sisa dari SQL');
select throws_ok(
  format($$select tests.web_val(%L, $q$select api.create_reimbursement(gen_random_uuid(), %L, %L, 70000)$q$)$$,
         tests.n(), :'nt', :'bca'),
  'DK422', 'reimbursement_exceeds', 'anggota: melebihi sisa tetap ditolak');

select * from finish();
rollback;
