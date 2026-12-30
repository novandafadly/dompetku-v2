-- Daftar minat anonim. Tidak memerlukan akun, keanggotaan ruang atau sesi.
begin;
select * from no_plan();
select tests.fixture();

-- Role web hanya bisa memanggil dua operasi. Tidak ada jalur baca alamat melalui tabel.
select is((select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'beta' and c.relkind = 'r' and c.relrowsecurity
              and c.relforcerowsecurity and c.relowner = 'dompetku_owner'::regrole),
          2::bigint, 'RLS aktif dan dipaksa untuk kedua tabel milik owner');
select is_empty($$
  select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace,
         aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
   where n.nspname = 'beta' and c.relkind = 'r' and a.grantee <> c.relowner
$$, 'tanpa hak tabel bagi PUBLIC, web, API, worker atau role lain');
select set_eq($$
  select p.proname::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'beta' and p.prosecdef and p.proowner = 'dompetku_owner'::regrole
     and 'search_path=""' = any(p.proconfig) and has_function_privilege('dompetku_web', p.oid, 'execute')
$$, array['request_code','confirm_code'], 'dua fungsi DEFINER dengan search_path kosong');
select is_empty($$
  select n.nspname from pg_namespace n, aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) a
   where n.nspname = 'beta' and a.grantee <> n.nspowner
     and (a.grantee <> 'dompetku_web'::regrole or a.privilege_type <> 'USAGE')
$$, 'hanya USAGE skema untuk web');
select is_empty($$
  select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace,
         aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
   where n.nspname = 'beta' and a.grantee not in (p.proowner, 'dompetku_web'::regrole)
$$, 'EXECUTE fungsi tertutup bagi PUBLIC dan role lain');
select throws_ok($$select tests.web_val(null, 'select email from beta.waitlist')$$,
  '42501', null, 'web tidak dapat membaca alamat');
select throws_ok($$select tests.web_exec(null, 'delete from beta.challenges')$$,
  '42501', null, 'web tidak dapat menghapus penghitung laju');

create function pg_temp.minta(k text, h text, tujuan text default 'join', sumber text default 'sakuvo',
                              tempat text default null)
returns boolean language sql as $$
  select tests.web_val(null, format('select beta.request_code(%L,%L,%L,%L,%s::smallint)', k, h, tujuan, sumber,
           coalesce(quote_literal(coalesce(tempat, case when tujuan = 'join' then '2' end)), 'null')))::boolean
$$;
create function pg_temp.bukti(k text, h text, tujuan text default 'join', email text default 'uji+1@example.test')
returns boolean language sql as $$
  select tests.web_val(null, format('select beta.confirm_code(%L,%L,%L,%L)', k, h, tujuan, email))::boolean
$$;
select repeat('a',64) as k, repeat('b',64) as lainnya, repeat('1',64) as satu,
       repeat('2',64) as dua, repeat('3',64) as tiga, repeat('4',64) as empat \gset
select tests.clock_at('2027-03-03 10:00+07');
select ok(not pg_temp.minta(null, :'satu') and not pg_temp.minta('x', :'satu')
          and not pg_temp.minta(:'k', repeat('A',64)) and not pg_temp.minta(:'k', null)
          and not pg_temp.minta(:'k', :'satu','asing') and not pg_temp.minta(:'k', :'satu','join','asing')
          and not pg_temp.minta(:'k', :'satu',null) and not pg_temp.minta(:'k', :'satu','join',null),
          'hash, tujuan dan sumber wajib sah');
select ok(not pg_temp.minta(:'k', :'satu','join','sakuvo','0') and not pg_temp.minta(:'k', :'satu','join','sakuvo','3')
          and not pg_temp.minta(:'k', :'satu','leave','sakuvo','1')
          and tests.web_val(null, format('select beta.request_code(%L,%L,''join'',''sakuvo'',null)', :'k', :'satu'))::boolean is not true,
          'gabung wajib memilih 1 atau 2 tempat, berhenti tidak boleh membawa pilihan');
select ok(pg_temp.minta(:'k', :'satu','join','berdua'), 'minta tanpa sesi');
select is(tests.owner_val(null, 'select count(*) from beta.waitlist'), '0', 'belum menyimpan alamat');
select ok(not pg_temp.bukti(:'lainnya', :'satu') and not pg_temp.bukti(:'k', :'dua')
          and not pg_temp.bukti(:'k', :'satu', 'leave') and not pg_temp.bukti(:'k', :'satu', null),
          'kode terikat ke kunci dan tujuan');
select ok((select bool_and(not pg_temp.bukti(:'k', :'satu','join', e))
             from unnest(array[null, ' Uji@example.test', 'UJI@example.test', 'uji@tést.id', 'uji',
                         'uji..a@example.test', 'uji@-contoh.id', 'uji@contoh-.id', 'uji@contoh',
                         'uji@example.test ', repeat('a',65) || '@contoh.id',
                         repeat('a',64) || '@' || repeat('x',63) || '.' || repeat('y',63) || '.' || repeat('z',62)]) e),
          'tolak email nonkanonis, rusak, non-ASCII dan terlalu panjang');
select tests.clock_at('2027-03-03 10:01+07');
select ok(pg_temp.minta(:'k', :'dua'), 'kode lain dapat diminta setelah satu menit');
select ok(pg_temp.bukti(:'k', :'satu'), 'persetujuan dikonfirmasi');
select ok(not pg_temp.bukti(:'k', :'satu') and not pg_temp.bukti(:'k', :'dua'),
          'kode hanya sekali pakai dan kode lain ikut gugur');
select tests.clock_at('2027-03-03 10:02+07');
select is(tests.owner_val(null, $$select seats from beta.waitlist where email = 'uji+1@example.test'$$), '2',
          'pilihan Berdua tersimpan saat konfirmasi pertama');
select ok(pg_temp.minta(:'k', :'tiga','join','sakuvo','1'), 'permintaan ulang untuk email terdaftar tetap berhasil');
select ok(pg_temp.bukti(:'k', :'tiga'), 'konfirmasi ulang tidak mengungkap keanggotaan');
select is(tests.owner_val(null, $$select count(*) from beta.waitlist where email = 'uji+1@example.test'
                and source = 'berdua' and consent_version = 'v1' and seats = 1
                and consented_at = '2027-03-03 10:00+07' and confirmed_at = '2027-03-03 10:02+07'$$),
          '1', 'satu alamat: pilihan terbaru berlaku, sumber dan waktu persetujuan pertama tetap utuh');
select tests.clock_at('2027-03-03 10:03+07');
select ok(not pg_temp.minta(:'k', :'empat'), 'tiga per jam termasuk kode terpakai');
select tests.clock_at('2027-03-03 11:00+07');
select ok(pg_temp.minta(:'k', :'empat'), 'jendela bergeser terbuka tepat satu jam kemudian');
select ok(pg_temp.minta(:'k', :'satu','leave','langsung'), 'berhenti punya kuota terpisah');
select ok(pg_temp.bukti(:'k', :'satu','leave'), 'berhenti setelah konfirmasi');
select ok(not pg_temp.bukti(:'k', :'empat') and not pg_temp.bukti(:'k', :'satu','leave'),
          'kode bergabung lama dan kode berhenti tidak dapat diputar ulang');
select is(tests.owner_val(null, 'select count(*) from beta.waitlist'), '0', 'berhenti menghapus alamat');
select ok(pg_temp.minta(:'lainnya', :'dua','leave'), 'boleh meminta berhenti saat belum terdaftar');
select ok(pg_temp.bukti(:'lainnya', :'dua','leave','belum@example.test'), 'berhenti saat belum terdaftar tetap berhasil');

select tests.clock_at('2027-03-03 11:01+07');
select ok(pg_temp.minta(:'lainnya', :'tiga','leave'), 'kode berhenti masih menunggu konfirmasi');
select ok(pg_temp.minta(:'lainnya', :'empat'), 'pemilik email juga meminta kode gabung');
select ok(pg_temp.bukti(:'lainnya', :'empat'), 'pemilik mengonfirmasi gabung lebih dulu');
select ok(pg_temp.bukti(:'lainnya', :'tiga','leave'), 'gabung tidak membatalkan kode berhenti yang sudah dikirim');
select is(tests.owner_val(null, 'select count(*) from beta.waitlist'), '0', 'keputusan terakhir untuk berhenti berlaku');

select tests.clock_at('2027-03-03 12:01+07');
select ok(pg_temp.minta(:'k', :'satu'), 'kode untuk uji masa berlaku');
select is(tests.owner_val(null, 'select count(*) from beta.challenges'), '1', 'aktivitas membersihkan tantangan lama');
select tests.clock_at('2027-03-03 12:01:59+07');
select ok(not pg_temp.minta(:'k', :'dua'), 'minta lagi sebelum satu menit ditolak');
select tests.clock_at('2027-03-03 12:31+07');
select ok(not pg_temp.bukti(:'k', :'satu'), 'kode kedaluwarsa tepat setelah 30 menit');
select tests.clock_at('2027-03-03 13:02+07');
select is((select count(*) from generate_series(1,60) i
           where pg_temp.minta(lpad(to_hex(i),64,'0'), lpad(to_hex(i+100),64,'0'))),
          60::bigint, '60 pemohon dalam satu jam');
select ok(not pg_temp.minta(:'k', :'tiga'), 'permintaan gabung ke-61 ditolak');
select ok(pg_temp.minta(:'k', :'empat','leave','langsung'), 'batas global gabung tidak memblokir berhenti');
select tests.clock_at('2027-03-03 14:02:01+07');
select ok(not pg_temp.bukti(:'k', :'empat','leave'), 'kode berhenti juga kedaluwarsa');
select is(tests.owner_val(null, 'select count(*) from beta.challenges'), '0', 'konfirmasi ikut membersihkan data lama');

-- ===== Retensi: jobs.purge_beta_waitlist =====
select tests.clock_at('2027-04-01 10:00+07');
select tests.owner_exec(null, $$delete from beta.waitlist$$);
select tests.owner_exec(null, $$delete from beta.challenges$$);
select tests.owner_exec(null, $$insert into beta.waitlist(email, source, seats, consented_at, confirmed_at, consent_version) values
  ('baru@example.test', 'sakuvo', 1, '2027-01-01 10:00+07', '2027-01-01 10:00+07', 'v1'),
  ('batas@example.test', 'sakuvo', 2, '2026-10-01 09:00+07', '2026-10-01 10:00+07', 'v1'),
  ('lewat@example.test', 'sakuvo', 2, '2026-10-01 09:00+07', '2026-10-01 09:59+07', 'v1'),
  ('novanda@example.test', 'langsung', 1, '2027-03-30 10:00+07', '2027-03-30 10:00+07', 'v1')$$);
select tests.owner_exec(null, $$insert into beta.challenges(email_key, code_hash, purpose, source, seats, requested_at) values
  (repeat('e',64), repeat('1',64), 'join', 'sakuvo', 1, '2027-04-01 08:59+07'),
  (repeat('e',64), repeat('2',64), 'join', 'sakuvo', 1, '2027-04-01 09:01+07')$$);
select throws_ok($$select tests.web_exec(null, 'select jobs.purge_beta_waitlist()')$$, '42501', null, 'web tidak boleh menjalankan job retensi');
select is(tests.worker_val(null, 'select jobs.purge_beta_waitlist()'), '4',
  'dibuang: lewat 6 bulan, tepat 6 bulan, dan alamat yang sudah punya akun, ditambah satu tantangan lama');
select is(tests.owner_val(null, $$select string_agg(email, ',' order by email) from beta.waitlist$$), 'baru@example.test',
  'alamat yang masih dalam 6 bulan tanpa akun tetap ada');
select is(tests.owner_val(null, 'select count(*) from beta.challenges'), '1', 'tantangan < 1 jam tetap, yang lebih lama dibuang');
select is(tests.worker_val(null, 'select jobs.purge_beta_waitlist()'), '0', 'dijalankan ulang = 0 (idempoten)');
select tests.clock_at('2027-04-01 10:01+07');
select is(tests.worker_val(null, 'select jobs.purge_beta_waitlist()'), '1', 'tantangan ikut dibuang saat lewat satu jam');
select tests.clock_at('2027-07-01 10:00+07');
select is(tests.worker_val(null, 'select jobs.purge_beta_waitlist()'), '1', 'baru@ lewat 6 bulan dibuang (tepat di batas)');
select is(tests.owner_val(null, 'select count(*) from beta.waitlist'), '0', 'daftar kosong');
select * from finish();
rollback;
