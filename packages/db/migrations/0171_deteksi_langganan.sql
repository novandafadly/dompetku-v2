-- migrate:up
-- Penyempurnaan deteksi langganan otomatis (tanpa tabel baru, tanpa menyentuh private.purge_space_rows):
-- 1. Normalisasi nama (app.subscription_key): mengabaikan tanggal, bulan/tahun, nomor referensi/invoice,
--    dan tanda baca sambil mempertahankan pembeda layanan/paket (mis. Plus vs Musik, 50GB vs 200GB).
-- 2. Harga naik: nama sama, nominal tetap minimal 2 bulan lalu naik -> satu saran dengan previous_amount
--    dan price_diff (bigint di SQL).
-- 3. Langganan tahunan: minimal 2 kali dengan jarak ~12 bulan (330..395 hari), transaksi terakhir <= 400 hari.
-- 4. Total perkiraan per bulan dan per tahun (est_monthly_total, est_yearly_total; bigint di SQL) hanya dari
--    saran yang terdeteksi dan belum jadi tagihan aktif maupun diabaikan.
-- 5. Saring belanja biasa berulang (kata belanja harian umum + maksimal 1 transaksi per bulan kalender).
-- Nomor 0171 dipakai karena 0169 dan 0170 sudah digunakan PR lain.

create or replace function app.subscription_key(p_text text) returns text
language sql immutable set search_path = '' as $$
  with s0 as (
    select pg_catalog.lower(pg_catalog.btrim(coalesce(p_text, ''))) as v
  ), s1 as (
    -- Hapus tanggal penuh dan bulan-tahun (YYYY-MM-DD, DD/MM/YYYY, MM/YYYY, YYYY/MM, dll.).
    select pg_catalog.regexp_replace(
      v,
      '(\m\d{4}[-/.]\d{1,2}(?:[-/.]\d{1,2})?\M|\m\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}\M|\m\d{1,2}[-/.]\d{4}\M)',
      ' ',
      'g'
    ) as v
    from s0
  ), s2 as (
    -- Hapus kode referensi/invoice/transaksi (#INV-202701, #9912, Ref: 9912, TRX-8812, No. 123, ID 445).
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
    -- Hapus nama bulan (Indonesia & Inggris), tahun 4 digit (19xx/20xx), tanggal/nomor 1-2 digit murni,
    -- dan deret angka referensi >= 4 digit. Satuan paket seperti 50gb, 200gb, 2tb, 365 tetap dipertahankan.
    select pg_catalog.regexp_replace(
      v,
      '\m(?:januari|january|jan|februari|february|feb|maret|march|mar|april|apr|mei|may|juni|june|jun|juli|july|jul|agustus|august|agu|agt|aug|september|sept|sep|oktober|october|okt|oct|november|nov|desember|december|des|dec|(?:19|20)\d{2}|\d{4,}|\d{1,2})\M',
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
  with lines_all as (
    -- Pengeluaran biasa (kelas laporan expense, kaki main; bukan talangan, kantor, transfer) hingga ~3 tahun.
    -- Menyaring kata belanja harian biasa (makan siang, kopi, parkir, bensin, minimarket, dll.) kecuali
    -- memuat kata penanda langganan/keanggotaan.
    select e.id as entry_id, e.occurred_on, e.description, e.category_id as cat, r.account_id as acc,
           (-r.amount)::bigint as amt, app.subscription_key(e.description) as k,
           date_trunc('month', e.occurred_on)::date as ym
      from app.report_lines r
      join app.entries e on e.space_id = r.space_id and e.id = r.entry_id
     where r.space_id = p_space_id
       and r.role = 'main'
       and r.report_class = 'expense'
       and r.occurred_on between v_today - 1100 and v_today
       and nullif(btrim(e.description), '') is not null
       and r.amount < 0
       and not (
         app.subscription_key(e.description) ~ '\m(makan|makanan|sarapan|jajan|jajanan|cemilan|camilan|snack|kopi|ngopi|minum|minuman|teh|boba|warteg|bakso|mie|mi|nasi|soto|ayam|sate|padang|gofood|grabfood|shopeefood|parkir|bensin|bbm|pertalite|pertamax|solar|spbu|tol|ojek|ojol|gojek|grab|maxim|taksi|taxi|angkot|kereta|krl|mrt|tj|transjakarta|busway|indomaret|alfamart|alfamidi|supermarket|minimarket|hypermart|superindo|belanja|sayur|buah|pasar|rokok|galon|laundry|cuci)\M'
         and app.subscription_key(e.description) !~ '\m(langganan|member|membership|subscri|paket|pass|plus|pro|club|premium|katering|catering|gym|cloud|hosting|domain|vpn|internet|wifi|listrik|air|pdam|pln|asuransi|bpjs|sewa|kos|kost|iuran|spp|les)\M'
       )
  ), lines_180 as (
    select * from lines_all where occurred_on between v_today - 180 and v_today
  ), k_month_counts as (
    select k, ym, count(*)::int as tx_in_month
      from lines_180
     group by k, ym
  ), k_180_meta as (
    select l.k,
           count(distinct l.amt)::int as n_amts,
           min(l.amt)::bigint as min_amt,
           max(l.amt)::bigint as max_amt,
           count(distinct l.ym)::int as n_months,
           max(l.occurred_on) as last_on,
           (select max(km.tx_in_month) from k_month_counts km where km.k = l.k) as max_per_month
      from lines_180 l
     group by l.k
  ), monthly_raise as (
    -- 1. Harga naik bulanan: tepat 2 nominal (lama < baru), maks 1x/bulan, semua transaksi harga lama
    --    terjadi sebelum transaksi harga baru pertama, harga lama minimal 2 bulan, harga baru >= 1 bulan,
    --    transaksi terakhir <= 45 hari.
    select m.k,
           m.max_amt as amt,
           m.min_amt as prev_amt,
           (m.max_amt - m.min_amt)::bigint as diff_amt,
           m.n_months,
           m.last_on,
           'monthly'::text as cadence
      from k_180_meta m
     where m.n_amts = 2
       and m.max_per_month = 1
       and m.last_on >= v_today - 45
       and (select count(distinct l.ym) from lines_180 l where l.k = m.k and l.amt = m.min_amt) >= 2
       and (select count(distinct l.ym) from lines_180 l where l.k = m.k and l.amt = m.max_amt) >= 1
       and (select max(l.occurred_on) from lines_180 l where l.k = m.k and l.amt = m.min_amt)
         < (select min(l.occurred_on) from lines_180 l where l.k = m.k and l.amt = m.max_amt)
  ), pair_month_counts as (
    select k, amt, ym, count(*)::int as tx_in_month
      from lines_180
     group by k, amt, ym
  ), monthly_fixed as (
    -- 2. Bulanan nominal tetap: >= 3 bulan berbeda, maks 1x/bulan pada pasangan (k, amt),
    --    maks 2 variasi harga di kunci k (menolak belanja dengan nominal acak), terakhir <= 45 hari.
    select l.k,
           l.amt,
           null::bigint as prev_amt,
           null::bigint as diff_amt,
           count(distinct l.ym)::int as n_months,
           max(l.occurred_on) as last_on,
           'monthly'::text as cadence
      from lines_180 l
      join k_180_meta m on m.k = l.k
     where m.n_amts <= 2
       and not exists (select 1 from monthly_raise r where r.k = l.k)
     group by l.k, l.amt
    having count(distinct l.ym) >= 3
       and max(l.occurred_on) >= v_today - 45
       and (select max(pm.tx_in_month) from pair_month_counts pm where pm.k = l.k and pm.amt = l.amt) = 1
  ), yearly_ordered as (
    select l.k, l.entry_id, l.occurred_on, l.amt,
           (l.occurred_on - lag(l.occurred_on) over (partition by l.k order by l.occurred_on, l.entry_id))::int as gap_days
      from lines_all l
     where not exists (select 1 from monthly_raise r where r.k = l.k)
       and not exists (select 1 from monthly_fixed f where f.k = l.k)
  ), yearly_meta as (
    select y.k,
           count(*)::int as n_occ,
           count(distinct y.amt)::int as n_amts,
           min(y.amt)::bigint as min_amt,
           max(y.amt)::bigint as max_amt,
           max(y.occurred_on) as last_on,
           bool_and(y.gap_days between 330 and 395) filter (where y.gap_days is not null) as all_gaps_yearly
      from yearly_ordered y
     group by y.k
    having count(*) >= 2
       and max(y.occurred_on) >= v_today - 400
       and bool_and(y.gap_days between 330 and 395) filter (where y.gap_days is not null)
  ), yearly_candidates as (
    -- 3. Langganan tahunan: minimal 2 kali berjarak ~12 bulan (330..395 hari), nominal tetap
    --    atau nominal tetap >= 2 kali lalu naik.
    select ym.k,
           ym.max_amt as amt,
           case when ym.n_amts = 2 then ym.min_amt else null::bigint end as prev_amt,
           case when ym.n_amts = 2 then (ym.max_amt - ym.min_amt)::bigint else null::bigint end as diff_amt,
           ym.n_occ as n_months,
           ym.last_on,
           'yearly'::text as cadence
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
  ), latest as (
    select distinct on (l.k, l.amt) l.k, l.amt, l.description, l.occurred_on, l.cat, l.acc
      from lines_all l
      join candidates c on c.k = l.k and c.amt = l.amt
     order by l.k, l.amt, l.occurred_on desc, l.entry_id desc
  ), filtered as (
    select btrim(t.description) as disp_name,
           c.amt,
           c.n_months,
           c.last_on,
           extract(day from t.occurred_on)::int as dom,
           case when cat.id is not null and cat.archived_at is null and cat.type = 'expense' then cat.id end as cat_id,
           case when acc.id is not null and acc.archived_at is null and acc.pocket = 'operasional' then acc.id end as acc_id,
           c.cadence,
           c.prev_amt,
           c.diff_amt,
           c.k
      from candidates c
      join latest t on t.k = c.k and t.amt = c.amt
      left join app.categories cat on cat.space_id = p_space_id and cat.id = t.cat
      left join app.accounts acc on acc.space_id = p_space_id and acc.id = t.acc
     where not exists (
             select 1 from app.bills b
              where b.space_id = p_space_id
                and b.archived_at is null
                and app.subscription_key(b.name) = c.k
           )
       and not exists (
             select 1 from app.subscription_dismissals d
              where d.space_id = p_space_id
                and (d.desc_key = c.k or app.subscription_key(d.desc_key) = c.k)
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
