-- migrate:up
-- Penyempurnaan deteksi langganan otomatis (tanpa tabel baru, tanpa menyentuh private.purge_space_rows):
-- 1. Normalisasi nama (app.subscription_key): membuang tanggal penuh, bulan-tahun, "12 Jan 2027"/"12 Jan",
--    nama bulan, tahun 19xx/20xx, dan kode dengan penanda jelas (#..., INV, Ref, TRX, No, ...). Angka polos
--    (nomor telepon, nomor pelanggan, 1-2 digit) dipertahankan: dua nomor berbeda = dua layanan.
-- 2. Deteksi memakai deret nominal terurut per nama (blok nominal sama berturut-turut):
--    - tetap: nominal terakhir sudah >= 3 bulan berbeda;
--    - harga naik: nominal terakhir < 3 bulan, nominal tepat sebelumnya tetap >= 2 bulan dan lebih rendah,
--      harga baru <= 2x harga lama, jarak antar transaksi 20..62 hari (paket 30 harian lolos).
--    Jarak antar transaksi berurutan minimal 20 hari (bukan "satu per bulan kalender").
-- 3. Langganan tahunan: minimal 2 kali dengan jarak ~12 bulan (330..395 hari), transaksi terakhir <= 400 hari.
-- 4. Total perkiraan per bulan dan per tahun (est_monthly_total, est_yearly_total; bigint di SQL) hanya dari
--    saran yang terdeteksi dan belum jadi tagihan aktif maupun diabaikan.
-- 5. Saring belanja biasa berulang (kata belanja harian umum); kata penanda langganan/keanggotaan
--    (bulanan, tahunan, unlimited, abonemen, member, ...) meloloskan, kecuali "belanja".
-- 6. Kunci nama dihitung sekali per deskripsi unik (bukan tiga kali per baris).
-- Nomor 0171 dipakai karena 0169 dan 0170 sudah digunakan PR lain.

create or replace function app.subscription_key(p_text text) returns text
language sql immutable set search_path = '' as $$
  with s0 as (
    select pg_catalog.lower(pg_catalog.btrim(coalesce(p_text, ''))) as v
  ), s1 as (
    -- Hapus tanggal penuh dan bulan-tahun numerik (YYYY-MM-DD, DD/MM/YYYY, MM/YYYY, YYYY/MM, dll.).
    select pg_catalog.regexp_replace(
      v,
      '(\m(?:19|20)\d{2}[-/.]\d{1,2}(?:[-/.]\d{1,2})?\M|\m\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}\M|\m\d{1,2}[-/.](?:19|20)\d{2}\M)',
      ' ',
      'g'
    ) as v
    from s0
  ), s2 as (
    -- Hapus kode referensi/invoice/transaksi dengan penanda jelas (#INV-202701, #9912, Ref: 9912, TRX-8812,
    -- No. 123, ID 445). Angka polos tanpa penanda tidak disentuh.
    select pg_catalog.regexp_replace(
      v,
      '(#\s*[a-z0-9][a-z0-9/_-]*|\m(?:inv|invoice|ref|referensi|trx|tx|ord|order|bill|no|id)\M\.?\s*[:#/_-]?\s*[a-z0-9/_-]*\d[a-z0-9/_-]*)',
      ' ',
      'g'
    ) as v
    from s1
  ), s3 as (
    -- Ganti tanda baca dengan spasi.
    select pg_catalog.regexp_replace(v, '[^a-z0-9]+', ' ', 'g') as v
    from s2
  ), s4 as (
    -- Hapus tanggal berbulan ("12 jan 2027", "12 jan", "jan 12"), nama bulan (Indonesia & Inggris), dan
    -- tahun 19xx/20xx. Angka polos lain (nomor telepon/pelanggan, 30 hari, 50gb) tetap ada.
    select pg_catalog.regexp_replace(
      v,
      '\m(?:(?:\d{1,2}\s+)?(?:januari|january|jan|februari|february|feb|maret|march|mar|april|apr|mei|may|juni|june|jun|juli|july|jul|agustus|august|agu|agt|aug|september|sept|sep|oktober|october|okt|oct|november|nov|desember|december|des|dec)(?:\s+\d{1,2})?(?:\s+(?:19|20)\d{2})?|(?:19|20)\d{2})\M',
      ' ',
      'g'
    ) as v
    from s3
  ), s5 as (
    select pg_catalog.btrim(pg_catalog.regexp_replace(v, '\s+', ' ', 'g')) as clean,
           pg_catalog.lower(pg_catalog.regexp_replace(pg_catalog.btrim(coalesce(p_text, '')), '\s+', ' ', 'g')) as raw_key
    from s4
  )
  select case when p_text is null then null else coalesce(nullif(clean, ''), raw_key) end
    from s5
$$;
revoke all on function app.subscription_key(text) from public;
grant execute on function app.subscription_key(text) to dompetku_web, dompetku_api, dompetku_auditor;

drop function api.detect_subscriptions(uuid, date);

create function api.detect_subscriptions(p_space_id uuid, p_today date default null)
returns table (
  name              text,
  amount            bigint,
  months            int,
  last_on           date,
  day_of_month      int,
  category_id       uuid,
  account_id        uuid,
  cadence           text,
  previous_amount   bigint,
  price_diff        bigint,
  est_monthly_total bigint,
  est_yearly_total  bigint
)
language plpgsql stable set search_path = '' as $$
declare
  v_today date := coalesce(p_today, app.today());
begin
  perform app.assert_member(p_space_id);
  return query
  with raw as materialized (
    -- Kaki main pengeluaran hingga ~3 tahun (bukan talangan, kantor, transfer: lihat shapes di bawah).
    select e.id as entry_id, e.occurred_on, e.description, e.category_id as cat, r.account_id as acc,
           (-r.amount)::bigint as amt,
           r.entry_kind, r.role, r.pocket, r.space_kind, r.direction, e.reimbursable
      from app.report_lines r
      join app.entries e on e.space_id = r.space_id and e.id = r.entry_id
     where r.space_id = p_space_id
       and r.role = 'main'
       and r.occurred_on between v_today - 1100 and v_today
       and nullif(btrim(e.description), '') is not null
       and r.amount < 0
  ), combos as materialized (
    select distinct w.entry_kind, w.role, w.pocket, w.space_kind, w.direction, w.reimbursable from raw w
  ), shapes as materialized (
    -- Kelas laporan `expense` ditentukan app.report_class (argumen sama dengan kolom report_class view
    -- app.report_lines), dipanggil sekali per bentuk unik, bukan per baris.
    select c.*
      from combos c
     where app.report_class(c.entry_kind, c.role, c.pocket, c.space_kind, c.direction, c.reimbursable) = 'expense'
  ), src as materialized (
    select w.entry_id, w.occurred_on, w.description, w.cat, w.acc, w.amt
      from raw w
     where exists (select 1 from shapes x
                    where x.entry_kind = w.entry_kind and x.role = w.role and x.pocket = w.pocket
                      and x.space_kind = w.space_kind and x.direction is not distinct from w.direction
                      and x.reimbursable = w.reimbursable)
  ), uniq as materialized (
    select distinct s.description from src s
  ), keyed as materialized (
    -- Kunci nama dihitung sekali per deskripsi unik (CTE materialized: tidak diduplikasi planner).
    select u.description, app.subscription_key(u.description) as k from uniq u
  ), descs as materialized (
    -- Saringan belanja biasa, juga sekali per deskripsi unik.
    select d.description, d.k
      from keyed d
     where not (
       d.k ~ '\m(makan|makanan|sarapan|jajan|jajanan|cemilan|camilan|snack|kopi|ngopi|minum|minuman|teh|boba|warteg|bakso|mie|mi|nasi|soto|ayam|sate|padang|gofood|grabfood|shopeefood|parkir|bensin|bbm|pertalite|pertamax|solar|spbu|tol|ojek|ojol|gojek|grab|maxim|taksi|taxi|angkot|kereta|krl|mrt|tj|transjakarta|busway|indomaret|alfamart|alfamidi|supermarket|minimarket|hypermart|superindo|belanja|sayur|buah|pasar|rokok|galon|laundry|cuci)\M'
       and d.k !~ '\m(langganan|member|membership|subscri|paket|pass|plus|pro|club|premium|katering|catering|gym|cloud|hosting|domain|vpn|internet|wifi|listrik|pdam|pln|asuransi|bpjs|sewa|kos|kost|iuran|spp|les)\M'
       and not (
         d.k ~ '\m(bulanan|tahunan|unlimited|abonemen)\M'
         and d.k !~ '\mbelanja\M'
       )
     )
  ), kmap as materialized (
    -- Peta deskripsi -> kunci nama (jsonb): pencarian per baris tidak bergantung pada taksiran planner.
    select coalesce(jsonb_object_agg(d.description, d.k), '{}'::jsonb) as m from descs d
  ), lines_all as materialized (
    select x.entry_id, x.occurred_on, x.description, x.cat, x.acc, x.amt, x.k,
           date_trunc('month', x.occurred_on)::date as ym
      from (select s.entry_id, s.occurred_on, s.description, s.cat, s.acc, s.amt, (km.m ->> s.description) as k
              from src s
              cross join kmap km) x
     where x.k is not null
  ), seq as (
    -- Deret nominal 180 hari terakhir per nama: blok = transaksi berurutan dengan nominal sama.
    select l.k, l.entry_id, l.occurred_on, l.amt, l.ym, l.description, l.cat, l.acc,
           (l.occurred_on - lag(l.occurred_on) over w)::int as gap_days,
           case when l.amt is distinct from lag(l.amt) over w then 1 else 0 end as new_run
      from lines_all l
     where l.occurred_on >= v_today - 180
    window w as (partition by l.k order by l.occurred_on, l.entry_id)
  ), seq_runs as (
    select q.*, sum(q.new_run) over (partition by q.k order by q.occurred_on, q.entry_id)::int as run_no
      from seq q
  ), runs as (
    select r.k, r.run_no,
           min(r.amt) as amt,
           count(distinct r.ym)::int as n_months,
           max(r.occurred_on) as last_on,
           min(r.gap_days) filter (where r.new_run = 0) as min_gap,
           max(r.gap_days) filter (where r.new_run = 0) as max_gap,
           max(r.gap_days) filter (where r.new_run = 1) as lead_gap,
           (array_agg(r.description order by r.occurred_on desc, r.entry_id desc))[1] as last_desc,
           (array_agg(r.cat order by r.occurred_on desc, r.entry_id desc))[1] as last_cat,
           (array_agg(r.acc order by r.occurred_on desc, r.entry_id desc))[1] as last_acc
      from seq_runs r
     group by r.k, r.run_no
  ), tail_runs as (
    -- Blok terakhir per nama (+ blok tepat sebelumnya lewat lag; tanpa self-join).
    select w.k,
           w.run_no as l_run, w.amt as l_amt, w.n_months as l_months, w.last_on,
           w.min_gap as l_min, w.max_gap as l_max, w.lead_gap as l_lead,
           w.last_desc, w.last_cat, w.last_acc,
           w.p_run, w.p_amt, w.p_months, w.p_min, w.p_max
      from (select q.*,
                   lag(q.run_no) over wr as p_run, lag(q.amt) over wr as p_amt,
                   lag(q.n_months) over wr as p_months,
                   lag(q.min_gap) over wr as p_min, lag(q.max_gap) over wr as p_max,
                   lead(q.run_no) over wr as next_run
              from runs q
            window wr as (partition by q.k order by q.run_no)) w
     where w.next_run is null
       and w.last_on >= v_today - 45
  ), monthly_raise as (
    -- Harga naik: nominal terakhir < 3 bulan, nominal tepat sebelumnya tetap >= 2 bulan dan lebih rendah,
    -- harga baru <= 2x harga lama, semua jarak transaksi berurutan 20..62 hari.
    select t.k, t.l_amt as amt, t.p_amt as prev_amt, (t.l_amt - t.p_amt)::bigint as diff_amt,
           (select count(distinct q.ym)::int from seq_runs q where q.k = t.k and q.run_no >= t.p_run) as n_months,
           t.last_on, 'monthly'::text as cadence, t.last_desc, t.last_cat, t.last_acc
      from tail_runs t
     where t.l_months < 3
       and t.p_amt is not null
       and t.p_amt < t.l_amt
       and t.l_amt <= t.p_amt * 2
       and t.p_months >= 2
       and t.l_lead between 20 and 62
       and coalesce(t.l_min, 20) >= 20 and coalesce(t.l_max, 62) <= 62
       and coalesce(t.p_min, 20) >= 20 and coalesce(t.p_max, 62) <= 62
  ), monthly_fixed as (
    -- Nominal tetap: nominal terakhir sudah >= 3 bulan berbeda, jarak antar transaksi minimal 20 hari.
    select t.k, t.l_amt as amt, null::bigint as prev_amt, null::bigint as diff_amt,
           t.l_months as n_months, t.last_on, 'monthly'::text as cadence,
           t.last_desc, t.last_cat, t.last_acc
      from tail_runs t
     where t.l_months >= 3
       and t.l_min >= 20
  ), monthly_keys as materialized (
    select coalesce(jsonb_object_agg(x.k, true), '{}'::jsonb) as m
      from (select r.k from monthly_raise r union all select f.k from monthly_fixed f) x
  ), yearly_ordered as (
    select l.k, l.entry_id, l.occurred_on, l.amt, l.description, l.cat, l.acc,
           (l.occurred_on - lag(l.occurred_on) over (partition by l.k order by l.occurred_on, l.entry_id))::int as gap_days
      from lines_all l
      cross join monthly_keys mk
     where not (mk.m ? l.k)
  ), yearly_meta as (
    select y.k,
           count(*)::int as n_occ,
           count(distinct y.amt)::int as n_amts,
           min(y.amt)::bigint as min_amt,
           max(y.amt)::bigint as max_amt,
           max(y.occurred_on) as last_on,
           (array_agg(y.description order by y.occurred_on desc, y.entry_id desc))[1] as last_desc,
           (array_agg(y.cat order by y.occurred_on desc, y.entry_id desc))[1] as last_cat,
           (array_agg(y.acc order by y.occurred_on desc, y.entry_id desc))[1] as last_acc
      from yearly_ordered y
     group by y.k
    having count(*) >= 2
       and max(y.occurred_on) >= v_today - 400
       and bool_and(y.gap_days between 330 and 395) filter (where y.gap_days is not null)
  ), yearly_candidates as (
    -- Langganan tahunan: minimal 2 kali berjarak ~12 bulan (330..395 hari), nominal tetap
    -- atau nominal tetap >= 2 kali lalu naik.
    select ym.k,
           ym.max_amt as amt,
           case when ym.n_amts = 2 then ym.min_amt else null::bigint end as prev_amt,
           case when ym.n_amts = 2 then (ym.max_amt - ym.min_amt)::bigint else null::bigint end as diff_amt,
           ym.n_occ as n_months,
           ym.last_on,
           'yearly'::text as cadence,
           ym.last_desc, ym.last_cat, ym.last_acc
      from yearly_meta ym
     where ym.n_amts = 1
        or (
          ym.n_amts = 2
          and (select count(*) from yearly_ordered y where y.k = ym.k and y.amt = ym.min_amt) >= 2
          and (select max(y.occurred_on) from yearly_ordered y where y.k = ym.k and y.amt = ym.min_amt)
            < (select min(y.occurred_on) from yearly_ordered y where y.k = ym.k and y.amt = ym.max_amt)
        )
  ), candidates as (
    select * from monthly_raise
    union all
    select * from monthly_fixed
    union all
    select * from yearly_candidates
  ), bill_keys as materialized (
    select distinct app.subscription_key(b.name) as k
      from app.bills b
     where b.space_id = p_space_id
       and b.archived_at is null
  ), dismissed as materialized (
    select distinct app.subscription_key(d.desc_key) as k, d.desc_key, d.amount
      from app.subscription_dismissals d
     where d.space_id = p_space_id
  ), filtered as (
    -- Deskripsi, kategori, dompet, dan tanggal transaksi terakhir ikut dari kandidat (tanpa gabung ulang).
    select btrim(c.last_desc) as disp_name,
           c.amt,
           c.n_months,
           c.last_on,
           extract(day from c.last_on)::int as dom,
           case when cat.id is not null and cat.archived_at is null and cat.type = 'expense' then cat.id end as cat_id,
           case when acc.id is not null and acc.archived_at is null and acc.pocket = 'operasional' then acc.id end as acc_id,
           c.cadence,
           c.prev_amt,
           c.diff_amt,
           c.k
      from candidates c
      left join app.categories cat on cat.space_id = p_space_id and cat.id = c.last_cat
      left join app.accounts acc on acc.space_id = p_space_id and acc.id = c.last_acc
     where not exists (select 1 from bill_keys b where b.k = c.k)
       and not exists (
             select 1 from dismissed d
              where (d.desc_key = c.k or d.k = c.k)
                and d.amount = c.amt
           )
     order by c.n_months desc, c.last_on desc, c.k, c.amt
     limit 20
  ), totaled as (
    select f.*,
           sum(case when f.cadence = 'yearly' then f.amt else f.amt * 12 end) over ()::bigint as yearly_sum
      from filtered f
  )
  select t.disp_name,
         t.amt,
         t.n_months,
         t.last_on,
         t.dom,
         t.cat_id,
         t.acc_id,
         t.cadence,
         t.prev_amt,
         t.diff_amt,
         (t.yearly_sum / 12)::bigint,
         t.yearly_sum
    from totaled t
   order by t.n_months desc, t.last_on desc, t.k, t.amt;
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

drop function api.detect_subscriptions(uuid, date);

create function api.detect_subscriptions(p_space_id uuid, p_today date default null)
returns table (name text, amount bigint, months int, last_on date, day_of_month int,
               category_id uuid, account_id uuid)
language plpgsql stable set search_path = '' as $$
declare
  v_today date := coalesce(p_today, app.today());
begin
  perform app.assert_member(p_space_id);
  return query
  with lines as (
    select e.id as entry_id, e.occurred_on, e.description, e.category_id as cat, r.account_id as acc,
           (-r.amount)::bigint as amt, app.subscription_key(e.description) as k
      from app.report_lines r
      join app.entries e on e.space_id = r.space_id and e.id = r.entry_id
     where r.space_id = p_space_id and r.role = 'main' and r.report_class = 'expense'
       and r.occurred_on between v_today - 180 and v_today
       and nullif(btrim(e.description), '') is not null and r.amount < 0
  ), grp as (
    select l.k, l.amt,
           count(distinct date_trunc('month', l.occurred_on))::int as n_months,
           max(l.occurred_on) as last_on
      from lines l
     group by l.k, l.amt
    having count(distinct date_trunc('month', l.occurred_on)) >= 3
       and max(l.occurred_on) >= v_today - 45
  ), latest as (
    select distinct on (l.k, l.amt) l.k, l.amt, l.description, l.occurred_on, l.cat, l.acc
      from lines l
      join grp g on g.k = l.k and g.amt = l.amt
     order by l.k, l.amt, l.occurred_on desc, l.entry_id desc
  )
  select btrim(t.description), g.amt, g.n_months, g.last_on,
         extract(day from t.occurred_on)::int,
         case when c.id is not null and c.archived_at is null and c.type = 'expense' then c.id end,
         case when a.id is not null and a.archived_at is null and a.pocket = 'operasional' then a.id end
    from grp g
    join latest t on t.k = g.k and t.amt = g.amt
    left join app.categories c on c.space_id = p_space_id and c.id = t.cat
    left join app.accounts a on a.space_id = p_space_id and a.id = t.acc
   where not exists (select 1 from app.bills b
                      where b.space_id = p_space_id and b.archived_at is null
                        and app.subscription_key(b.name) = g.k)
     and not exists (select 1 from app.subscription_dismissals d
                      where d.space_id = p_space_id and d.desc_key = g.k and d.amount = g.amt)
   order by g.n_months desc, g.last_on desc, g.k, g.amt
   limit 20;
end $$;

create or replace function app.subscription_key(p_text text) returns text
language sql immutable set search_path = '' as $$
  select lower(regexp_replace(btrim(p_text), '\s+', ' ', 'g'))
$$;
revoke all on function app.subscription_key(text) from public;
grant execute on function app.subscription_key(text) to dompetku_web, dompetku_api, dompetku_auditor;

select private.own_api_functions();
