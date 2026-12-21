-- migrate:up
-- BUG-15 (disetujui pemilik 2026-12-21). Hanya fungsi; tanpa tabel, kolom, atau data.
-- - api.month_summary: `transfer` tidak lagi menghitung transfer patungan (kelas laporan x_patungan);
--   bagian lain sama dengan 0102.
-- - api.debt_totals: + borrowed_count dan lent_count (utang dan piutang aktif terpisah). active_count tetap
--   (jumlah keduanya) agar image web lama yang membaca kolom itu tetap jalan sesudah migrasi (expand-only).
-- - Tanggal jatuh tempo tagihan tidak digeser di hari libur (keputusan pemilik): tidak ada perubahan.
--   Yang bergeser hanya periode gajian (payday_rule, 0116), dan itu sudah mundur ke hari kerja.

create or replace function api.month_summary(p_space_id uuid, p_month date)
returns table (pemasukan bigint, pengeluaran bigint, selisih bigint,
               kantor_masuk bigint, kantor_keluar bigint, transfer bigint)
language plpgsql stable set search_path = '' as $$
begin
  perform app.assert_member(p_space_id);
  if p_month is null or extract(day from p_month) <> 1 then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'month';
  end if;
  return query
  with t as (
    select
      coalesce(sum(r.amount) filter (where r.report_class = 'income'), 0)::bigint as inc,
      coalesce(-sum(r.amount) filter (where r.report_class in ('expense', 'expense_fee')), 0)::bigint
        as exp,
      coalesce(sum(r.amount) filter (where r.report_class = 'x_kantor'
                                    and r.entry_kind = 'income'), 0)::bigint as kan_in,
      coalesce(-sum(r.amount) filter (where r.report_class = 'x_kantor'
                                     and (r.entry_kind = 'expense' or r.role = 'fee')), 0)::bigint
        as kan_out,
      coalesce(sum(abs(r.amount)) filter (where r.entry_kind in ('transfer', 'space_transfer')
                                         and r.role = 'main'
                                         and r.report_class is distinct from 'x_patungan'), 0)::bigint as trf
    from app.report_lines r
    where r.space_id = p_space_id
      and r.occurred_on >= p_month and r.occurred_on < (p_month + interval '1 month')::date
  )
  select inc, exp, inc - exp, kan_in, kan_out, trf from t;
end $$;

drop function api.debt_totals(uuid);
create function api.debt_totals(p_space_id uuid)
returns table (borrowed_remaining bigint, lent_remaining bigint, active_count int,
               borrowed_count int, lent_count int)
language plpgsql stable set search_path = '' as $$
begin
  perform app.assert_member(p_space_id);
  if (select s.kind from app.spaces s where s.id = p_space_id) is distinct from 'personal' then
    raise exception using errcode = 'DK422', message = 'debt_personal_only';
  end if;
  return query
  select coalesce(sum(greatest(b.remaining, 0)) filter (where d.direction = 'borrowed'), 0)::bigint,
         coalesce(sum(greatest(b.remaining, 0)) filter (where d.direction = 'lent'), 0)::bigint,
         (count(*) filter (where b.remaining > 0))::int,
         (count(*) filter (where b.remaining > 0 and d.direction = 'borrowed'))::int,
         (count(*) filter (where b.remaining > 0 and d.direction = 'lent'))::int
    from app.debts d
    join app.debt_balances b on b.space_id = d.space_id and b.debt_id = d.id
   where d.space_id = p_space_id and d.voided_at is null;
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

create or replace function api.month_summary(p_space_id uuid, p_month date)
returns table (pemasukan bigint, pengeluaran bigint, selisih bigint,
               kantor_masuk bigint, kantor_keluar bigint, transfer bigint)
language plpgsql stable set search_path = '' as $$
begin
  perform app.assert_member(p_space_id);
  if p_month is null or extract(day from p_month) <> 1 then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'month';
  end if;
  return query
  with t as (
    select
      coalesce(sum(r.amount) filter (where r.report_class = 'income'), 0)::bigint as inc,
      coalesce(-sum(r.amount) filter (where r.report_class in ('expense', 'expense_fee')), 0)::bigint
        as exp,
      coalesce(sum(r.amount) filter (where r.report_class = 'x_kantor'
                                    and r.entry_kind = 'income'), 0)::bigint as kan_in,
      coalesce(-sum(r.amount) filter (where r.report_class = 'x_kantor'
                                     and (r.entry_kind = 'expense' or r.role = 'fee')), 0)::bigint
        as kan_out,
      coalesce(sum(abs(r.amount)) filter (where r.entry_kind in ('transfer', 'space_transfer')
                                         and r.role = 'main'), 0)::bigint as trf
    from app.report_lines r
    where r.space_id = p_space_id
      and r.occurred_on >= p_month and r.occurred_on < (p_month + interval '1 month')::date
  )
  select inc, exp, inc - exp, kan_in, kan_out, trf from t;
end $$;

drop function api.debt_totals(uuid);
create function api.debt_totals(p_space_id uuid)
returns table (borrowed_remaining bigint, lent_remaining bigint, active_count int)
language plpgsql stable set search_path = '' as $$
begin
  perform app.assert_member(p_space_id);
  if (select s.kind from app.spaces s where s.id = p_space_id) is distinct from 'personal' then
    raise exception using errcode = 'DK422', message = 'debt_personal_only';
  end if;
  return query
  select coalesce(sum(greatest(b.remaining, 0)) filter (where d.direction = 'borrowed'), 0)::bigint,
         coalesce(sum(greatest(b.remaining, 0)) filter (where d.direction = 'lent'), 0)::bigint,
         (count(*) filter (where b.remaining > 0))::int
    from app.debts d
    join app.debt_balances b on b.space_id = d.space_id and b.debt_id = d.id
   where d.space_id = p_space_id and d.voided_at is null;
end $$;

select private.own_api_functions();
