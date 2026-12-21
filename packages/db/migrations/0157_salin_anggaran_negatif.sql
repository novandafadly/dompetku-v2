-- migrate:up
-- Perbaikan pembulatan salin anggaran dengan persen negatif (BUG-05, temuan review S10).
-- api.copy_budgets (0126) membulatkan induk ke atas untuk semua persen, sehingga induk kecil yang
-- dikurangi malah naik (Rp500 -10% menjadi Rp1.000). Sekarang persen negatif membulatkan induk
-- juga ke bawah; persen positif dan nol tidak berubah. Hasil di bawah Rp1.000 dilewati
-- (skipped_conflict) seperti rincian. Tanda tangan, hak, dan kolom hasil sama persis dengan 0126
-- (create or replace), jadi image web lama tetap jalan. Hanya mengubah nominal baris baru yang
-- disalin; anggaran yang sudah ada tidak disentuh.

create or replace function api.copy_budgets(p_space_id uuid, p_from_month date, p_to_month date,
                                 p_adjust_pct int default 0)
returns table (copied int, skipped_existing int, skipped_conflict int, skipped_archived int,
               skipped_parent int)
language plpgsql security definer set search_path = '' as $$
declare
  v_uid      uuid := private.require_user();
  v_r        record;
  v_amt      bigint;
  v_archived boolean;
  v_copied   int := 0;
  v_exist    int := 0;
  v_conflict int := 0;
  v_arch     int := 0;
  v_parent   int := 0;
begin
  perform app.assert_member(p_space_id);
  if p_from_month is null or extract(day from p_from_month) <> 1 then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'from_month';
  end if;
  if p_to_month is null or extract(day from p_to_month) <> 1 or p_to_month = p_from_month then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'to_month';
  end if;
  if p_adjust_pct is null or p_adjust_pct not between -90 and 100 then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'adjust_pct';
  end if;
  -- Induk dulu (aturan pohon: rincian butuh anggaran induk di tujuan), lalu rincian; di tiap
  -- kelompok urut category_id (urutan kunci kategori sama dengan update_category).
  for v_r in
    select b.category_id, b.amount, b.wajib, (c.parent_id is not null) as is_sub
    from app.budgets b
    join app.categories c on c.id = b.category_id
    where b.space_id = p_space_id and b.month = p_from_month
    order by (c.parent_id is not null), b.category_id
  loop
    if exists (select 1 from app.budgets t
               where t.space_id = p_space_id and t.category_id = v_r.category_id
                 and t.month = p_to_month) then
      v_exist := v_exist + 1;
      continue;
    end if;
    select c.archived_at is not null into v_archived
      from app.categories c where c.id = v_r.category_id and c.space_id = p_space_id
      for share;
    if v_archived then
      v_arch := v_arch + 1;
      continue;
    end if;
    -- Penyesuaian persen: 0 = nominal persis. Selain itu dibulatkan ke Rp1.000 (maksimal batas
    -- tabel). Persen positif: induk ke atas, rincian ke bawah, jadi jumlah rincian tidak melewati
    -- induk akibat pembulatan. Persen negatif: induk dan rincian sama-sama ke bawah (0157): induk
    -- tidak pernah naik di atas nominal asalnya (dulu Rp500 -10% menjadi Rp1.000), dan
    -- Σ floor(rincian * f) <= floor(Σ rincian * f) <= floor(induk * f) menjaga Σ rincian <= induk.
    -- Hasil di bawah Rp1.000 tidak dinaikkan paksa: dilewati sebagai skipped_conflict.
    v_amt := case
      when p_adjust_pct = 0 then v_r.amount
      when v_r.is_sub or p_adjust_pct < 0 then least(10000000000000,
             floor(v_r.amount::numeric * (100 + p_adjust_pct) / 100000)::bigint * 1000)
      else least(10000000000000,
             ceil(v_r.amount::numeric * (100 + p_adjust_pct) / 100000)::bigint * 1000)
    end;
    if v_amt < 1000 and p_adjust_pct <> 0 then
      v_conflict := v_conflict + 1;
      continue;
    end if;
    begin
      insert into app.budgets (space_id, category_id, month, amount, wajib, updated_by, updated_at)
      values (p_space_id, v_r.category_id, p_to_month, v_amt, v_r.wajib, v_uid, app.now())
      on conflict (space_id, category_id, month) do nothing;
      if found then
        v_copied := v_copied + 1;
      else
        -- Disisipkan transaksi paralel sesudah cek di atas: sama dengan sudah ada.
        v_exist := v_exist + 1;
      end if;
    exception when sqlstate 'DK422' then
      if sqlerrm in ('obligation_double', 'sub_exceeds_parent') then
        v_conflict := v_conflict + 1;
      elsif sqlerrm = 'parent_budget_required' then
        v_parent := v_parent + 1;
      else
        raise;
      end if;
    end;
  end loop;
  return query select v_copied, v_exist, v_conflict, v_arch, v_parent;
end $$;

-- migrate:down
-- Hanya lokal/CI (BSD §12: maju-saja di produksi). Ditolak bila app.settings env = 'prod'.
do $$
begin
  if (select s.value from app.settings s where s.key = 'env') = 'prod' then
    raise exception using errcode = 'DK500', message = 'migrate_down_blocked_prod';
  end if;
end $$;

create or replace function api.copy_budgets(p_space_id uuid, p_from_month date, p_to_month date,
                                 p_adjust_pct int default 0)
returns table (copied int, skipped_existing int, skipped_conflict int, skipped_archived int,
               skipped_parent int)
language plpgsql security definer set search_path = '' as $$
declare
  v_uid      uuid := private.require_user();
  v_r        record;
  v_amt      bigint;
  v_archived boolean;
  v_copied   int := 0;
  v_exist    int := 0;
  v_conflict int := 0;
  v_arch     int := 0;
  v_parent   int := 0;
begin
  perform app.assert_member(p_space_id);
  if p_from_month is null or extract(day from p_from_month) <> 1 then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'from_month';
  end if;
  if p_to_month is null or extract(day from p_to_month) <> 1 or p_to_month = p_from_month then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'to_month';
  end if;
  if p_adjust_pct is null or p_adjust_pct not between -90 and 100 then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'adjust_pct';
  end if;
  -- Induk dulu (aturan pohon: rincian butuh anggaran induk di tujuan), lalu rincian; di tiap
  -- kelompok urut category_id (urutan kunci kategori sama dengan update_category).
  for v_r in
    select b.category_id, b.amount, b.wajib, (c.parent_id is not null) as is_sub
    from app.budgets b
    join app.categories c on c.id = b.category_id
    where b.space_id = p_space_id and b.month = p_from_month
    order by (c.parent_id is not null), b.category_id
  loop
    if exists (select 1 from app.budgets t
               where t.space_id = p_space_id and t.category_id = v_r.category_id
                 and t.month = p_to_month) then
      v_exist := v_exist + 1;
      continue;
    end if;
    select c.archived_at is not null into v_archived
      from app.categories c where c.id = v_r.category_id and c.space_id = p_space_id
      for share;
    if v_archived then
      v_arch := v_arch + 1;
      continue;
    end if;
    -- Penyesuaian persen: 0 = nominal persis. Selain itu dibulatkan ke Rp1.000 (maksimal batas
    -- tabel): induk ke atas, rincian ke bawah, sehingga jumlah rincian tidak melewati induk akibat
    -- pembulatan. Rincian yang jatuh di bawah Rp1.000 tidak dinaikkan paksa (itu bisa melewati
    -- induk): dilewati sebagai skipped_conflict.
    v_amt := case
      when p_adjust_pct = 0 then v_r.amount
      when v_r.is_sub then least(10000000000000,
             floor(v_r.amount::numeric * (100 + p_adjust_pct) / 100000)::bigint * 1000)
      else least(10000000000000,
             ceil(v_r.amount::numeric * (100 + p_adjust_pct) / 100000)::bigint * 1000)
    end;
    if v_amt < 1000 and p_adjust_pct <> 0 then
      v_conflict := v_conflict + 1;
      continue;
    end if;
    begin
      insert into app.budgets (space_id, category_id, month, amount, wajib, updated_by, updated_at)
      values (p_space_id, v_r.category_id, p_to_month, v_amt, v_r.wajib, v_uid, app.now())
      on conflict (space_id, category_id, month) do nothing;
      if found then
        v_copied := v_copied + 1;
      else
        -- Disisipkan transaksi paralel sesudah cek di atas: sama dengan sudah ada.
        v_exist := v_exist + 1;
      end if;
    exception when sqlstate 'DK422' then
      if sqlerrm in ('obligation_double', 'sub_exceeds_parent') then
        v_conflict := v_conflict + 1;
      elsif sqlerrm = 'parent_budget_required' then
        v_parent := v_parent + 1;
      else
        raise;
      end if;
    end;
  end loop;
  return query select v_copied, v_exist, v_conflict, v_arch, v_parent;
end $$;
