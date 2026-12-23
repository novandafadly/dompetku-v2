-- migrate:up
-- BUG-06: batas laju per pengguna yang bertahan lewat restart. Sebelumnya ekspor, foto struk, dan kode
-- tautan WhatsApp dibatasi di memori satu proses web (hilang saat restart/deploy, tidak dibagi antar proses).
-- Sekarang hitungan ada di DB: app.rate_hits (satu baris per hit, jendela bergeser) dan dua fungsi DEFINER.
--
-- - Batas dan jendela per bucket tetap di SQL (bukan argumen), jadi klien tidak bisa melonggarkannya:
--   export 10/jam, receipt_upload 20/jam, receipt_view 300/jam, receipt_delete 60/jam, wa_link_code 10/jam.
-- - api.rate_limit_consume(bucket): kunci advisory per (user, bucket) membuat hitung dan sisip atomik;
--   hit yang sudah lewat jendela dibuang di panggilan yang sama (tabel per user+bucket tidak lebih dari batasnya).
--   Penolakan tidak dihitung. Mengembalikan true (diizinkan dan dihitung) atau false (ditolak).
-- - api.rate_limit_release(bucket): membuang hit terbaru di dalam jendela (request gagal karena server).
-- - app.rate_hits: RLS ENABLE + FORCE milik sendiri; tanpa FK ke auth.user (hit kedaluwarsa dalam satu jam,
--   dan baris sisa tidak menahan penghapusan akun); web/api hanya baca milik sendiri, api tulis lewat fungsi.
-- Maju-saja di produksi; image web lama (batas di memori) tetap jalan karena tidak memanggil fungsi ini.

create table app.rate_hits (
  id      bigint generated always as identity primary key,
  user_id uuid        not null,
  bucket  text        not null,
  hit_at  timestamptz not null default now()
);
create index rate_hits_user_bucket_at on app.rate_hits (user_id, bucket, hit_at);

alter table app.rate_hits enable row level security;
alter table app.rate_hits force row level security;
create policy own_read on app.rate_hits for select to dompetku_web, dompetku_api
  using (user_id = app.current_user_id());
create policy own_write on app.rate_hits for all to dompetku_api
  using (user_id = app.current_user_id())
  with check (user_id = app.current_user_id());

grant select on app.rate_hits to dompetku_web, dompetku_api, dompetku_auditor;
grant insert, delete on app.rate_hits to dompetku_api;

create function api.rate_limit_consume(p_bucket text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_user();
  v_max int;
  v_win int;
  v_now timestamptz := app.now();
  v_n   int;
begin
  select b.m, b.w into v_max, v_win
    from (values ('export', 10, 3600), ('receipt_upload', 20, 3600), ('receipt_view', 300, 3600),
                 ('receipt_delete', 60, 3600), ('wa_link_code', 10, 3600)) b(bucket, m, w)
   where b.bucket = p_bucket;
  if not found then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'bucket';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_uid::text || ':' || p_bucket, 0));
  delete from app.rate_hits
   where user_id = v_uid and bucket = p_bucket and hit_at <= v_now - make_interval(secs => v_win);
  select count(*) into v_n from app.rate_hits where user_id = v_uid and bucket = p_bucket;
  if v_n >= v_max then
    return false;
  end if;
  insert into app.rate_hits (user_id, bucket, hit_at) values (v_uid, p_bucket, v_now);
  return true;
end $$;

create function api.rate_limit_release(p_bucket text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_user();
  v_win int;
begin
  select b.w into v_win
    from (values ('export', 10, 3600), ('receipt_upload', 20, 3600), ('receipt_view', 300, 3600),
                 ('receipt_delete', 60, 3600), ('wa_link_code', 10, 3600)) b(bucket, m, w)
   where b.bucket = p_bucket;
  if not found then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'bucket';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_uid::text || ':' || p_bucket, 0));
  delete from app.rate_hits
   where id = (select h.id from app.rate_hits h
                where h.user_id = v_uid and h.bucket = p_bucket
                  and h.hit_at > app.now() - make_interval(secs => v_win)
                order by h.hit_at desc, h.id desc limit 1);
end $$;

select private.own_api_functions();

-- migrate:down
-- Hanya lokal/CI (BSD §12: maju-saja di produksi). Ditolak bila app.settings env = 'prod'.
do $$
begin
  if (select s.value from app.settings s where s.key = 'env') = 'prod' then
    raise exception using errcode = 'DK500', message = 'migrate_down_blocked_prod';
  end if;
end $$;

drop function api.rate_limit_release(text);
drop function api.rate_limit_consume(text);
revoke all on app.rate_hits from dompetku_web, dompetku_api, dompetku_auditor;
drop policy own_write on app.rate_hits;
drop policy own_read on app.rate_hits;
drop table app.rate_hits;

select private.own_api_functions();
