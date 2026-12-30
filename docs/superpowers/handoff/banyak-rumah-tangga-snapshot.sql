-- Snapshot ekuivalensi migrasi 0172 (PR 3 rancangan #131). BUKAN tes CI: dipakai sekali untuk membuktikan
-- saldo, periode, label anggaran/tagihan, Aman Dipakai, dan Laporan identik sebelum dan sesudah 0172.
-- Cara pakai (DB lokal sekali pakai, superuser; keluaran dinormalkan dari uuid sebelum dibandingkan):
--   sebelum: DB di 0171 + golden-s9.sql versi `main`; sesudah: DB di 0172 + golden-s9.sql versi branch.
--   begin; \i packages/db/tests/support/golden-s9.sql; \i <berkas ini>;
--   \o hasil.txt; select k || E'\n' || v from snap order by k; \o; rollback;
--   sed -E 's/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/UUID/g' hasil.txt, lalu diff.
-- Snapshot deterministik (tanpa uuid): dijalankan sesudah fixture golden S9 di transaksi yang sama.
create temp table snap (k text, v text);
select set_config('snap.np', :'np', true), set_config('snap.fp', :'fp', true), set_config('snap.sh', :'sh', true);
create function pg_temp.sp(p text) returns uuid language sql as $$ select current_setting('snap.' || p)::uuid $$;
-- Saldo dompet (nama + saldo dari kaki)
insert into snap select 'saldo', string_agg(s.name || ' ' || s.kind || ' ' || s.bal, ' | ' order by s.name, s.kind, s.bal) from (
  select a.name, sp.kind::text as kind, coalesce(sum(l.amount),0)::text as bal from app.accounts a join app.spaces sp on sp.id=a.space_id
  left join app.entry_lines l on l.account_id=a.id left join app.entries e on e.id=l.entry_id and e.voided_at is null
  where e.id is not null or l.entry_id is null group by a.id, a.name, sp.kind) s;
-- Anggaran dan tagihan (label sebagai tersimpan)
insert into snap select 'budgets', string_agg(sp.kind::text||' '||c.name||' '||b.month||' '||b.amount||' '||b.wajib, ' | ' order by sp.kind, c.name, b.month)
  from app.budgets b join app.categories c on c.id=b.category_id join app.spaces sp on sp.id=b.space_id;
insert into snap select 'occurrences', string_agg(sp.kind::text||' '||bl.name||' '||o.due_on||' '||o.amount||' '||coalesce(o.skipped_at::date::text,'-')||' '||(o.entry_id is not null), ' | ' order by sp.kind, bl.name, o.due_on)
  from app.bill_occurrences o join app.bills bl on bl.id=o.bill_id join app.spaces sp on sp.id=o.space_id;
-- Periode untuk setiap hari dan label, tiga ruang
insert into snap select 'pay_period '||k, string_agg(dd.d::text||'>'||p.starts_on||'..'||p.ends_on||' '||p.label_month||' '||p.holidays_known, ' | ' order by dd.d)
  from unnest(array['np','fp','sh']) k, generate_series('2026-01-01'::timestamp, '2027-06-30', '1 day') dt, lateral (select dt::date as d) dd, lateral app.pay_period(pg_temp.sp(k), dd.d) p group by k;
insert into snap select 'period_of_label '||k, string_agg(ll.l::text||'>'||p.starts_on||'..'||p.ends_on||' '||p.holidays_known, ' | ' order by ll.l)
  from unnest(array['np','fp','sh']) k, generate_series('2026-01-01'::timestamp, '2027-06-01', '1 month') lt, lateral (select lt::date as l) ll, lateral app.period_of_label(pg_temp.sp(k), ll.l) p group by k;
-- API baca sebagai pengguna
create function pg_temp.j(p_uid uuid, p_sql text) returns text language sql as $$ select tests.web_val(p_uid, p_sql) $$;
insert into snap select 'api '||k||' '||fn||' '||arg, pg_temp.j(case when k='fp' then tests.f() else tests.n() end, format('select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),''[]'')::text from %s t', replace(replace(fn,'$S', pg_temp.sp(k)::text),'$A',arg)))
  from unnest(array['np','fp','sh']) k,
  (values ('api.safe_to_spend(''$S'',''2026-11-10'')','a'),('api.safe_to_spend(''$S'',''2026-11-24'')','b'),('api.safe_to_spend(''$S'',''2026-11-25'')','c'),('api.safe_to_spend(''$S'',''2026-12-23'')','d'),
          ('api.spend_pace(''$S'',''2026-11-10'')','a'),('api.bill_list(''$S'')','a'),('api.bills_due(''$S'',''2026-12-22'')','a'),
          ('api.budget_overview(''$S'',''2026-10-01'')','okt'),('api.budget_overview(''$S'',''2026-11-01'')','nov'),('api.budget_overview(''$S'',''2026-12-01'')','des'),
          ('api.month_summary(''$S'',''2026-11-01'')','nov'),('api.period_summary(''$S'',''2026-10-23'',''2026-11-24'')','nov'),
          ('api.category_summary(''$S'',''2026-10-23'',''2026-11-24'')','nov'),('api.period_trend(''$S'',''2026-11-01'',6,''gajian'')','gajian'),('api.period_trend(''$S'',''2026-11-01'',6,''kalender'')','kal')) v(fn,arg);
