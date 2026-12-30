-- Daftar minat anonim. Tidak memerlukan akun, keanggotaan ruang atau sesi.
begin;
select * from no_plan();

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

create function pg_temp.minta(k text, h text, tujuan text default 'join', sumber text default 'sakuvo')
returns boolean language sql as $$
  select tests.web_val(null, format('select beta.request_code(%L,%L,%L,%L)', k, h, tujuan, sumber))::boolean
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
select ok(pg_temp.minta(:'k', :'tiga'), 'permintaan ulang untuk email terdaftar tetap berhasil');
select ok(pg_temp.bukti(:'k', :'tiga'), 'konfirmasi ulang tidak mengungkap keanggotaan');
select is(tests.owner_val(null, $$select count(*) from beta.waitlist where email = 'uji+1@example.test'
                and source = 'berdua' and consent_version = 'v1'
                and consented_at = '2027-03-03 10:00+07' and confirmed_at = '2027-03-03 10:01+07'$$),
          '1', 'satu alamat dan bukti persetujuan pertama tetap utuh');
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
select * from finish();
rollback;
