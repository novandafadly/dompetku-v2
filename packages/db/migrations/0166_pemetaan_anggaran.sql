-- migrate:up
-- Pemetaan opsional pada anggaran induk per label gajian. Baris lama dan anggaran
-- yang dibuat tanpa templat tidak punya pos. Target tabungan tidak masuk ledger.
alter table app.budgets add column allocation_group text
  check (allocation_group in ('kebutuhan', 'keinginan'));

-- Pertahankan aturan induk juga pada penulisan langsung sebagai role API.
-- Kunci kategori tidak bisa diganti (0125), induk kategori terpakai juga tetap (0117).
create function private.tg_budget_group() returns trigger
language plpgsql set search_path = '' as $$
begin
  perform 1 from app.categories c
   where c.space_id = new.space_id and c.id = new.category_id and c.parent_id is null
   for share;
  if not found then
    raise exception using errcode = 'DK422', message = 'category_not_root';
  end if;
  return new;
end $$;
create trigger budgets_group before insert or update of allocation_group on app.budgets
  for each row when (new.allocation_group is not null) execute function private.tg_budget_group();

-- Satu konfirmasi memanggil fungsi ini per induk dalam satu transaksi. Nominal
-- lama NULL menandai kategori yang belum dianggarkan saat pratinjau.
create function api.set_mapped_budget(
  p_space_id uuid, p_category_id uuid, p_month date, p_amount bigint, p_group text,
  p_expected_amount bigint, p_expected_wajib boolean, p_expected_group text
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_user();
  v_cat app.categories%rowtype;
  v_old app.budgets%rowtype;
begin
  perform app.assert_member(p_space_id);
  perform private.check_amount(p_amount, 'amount');
  if p_month is null or extract(day from p_month) <> 1 then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'month';
  end if;
  if p_group is null or p_group not in ('kebutuhan', 'keinginan') then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'group';
  end if;
  if p_expected_amount is null then
    if p_expected_wajib is true or p_expected_group is not null then
      raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'expected_amount';
    end if;
  else
    perform private.check_amount(p_expected_amount, 'expected_amount');
    if p_expected_wajib is null or p_expected_group not in ('kebutuhan', 'keinginan') then
      raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'expected_group';
    end if;
  end if;

  select * into v_cat from app.categories c
   where c.id = p_category_id and c.space_id = p_space_id and c.type = 'expense'
   for share;
  if not found then
    raise exception using errcode = 'DK404', message = 'category_not_found', detail = 'category_id';
  end if;
  if v_cat.archived_at is not null then
    raise exception using errcode = 'DK422', message = 'category_archived';
  end if;
  if v_cat.parent_id is not null then
    raise exception using errcode = 'DK422', message = 'category_not_root';
  end if;

  -- Urutan sama dengan trigger XOR kewajiban lalu pohon anggaran (0125).
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('dompetku.obligation:' || p_space_id));
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('dompetku.budget:' || p_space_id));
  if p_month is distinct from (select p.label_month from app.pay_period(p_space_id, app.today()) p) then
    raise exception using errcode = 'DK409', message = 'conflict';
  end if;
  select * into v_old from app.budgets b
   where b.space_id = p_space_id and b.category_id = p_category_id and b.month = p_month;
  -- Kirim ulang hasil identik: tidak membuat versi baris baru atau mengubah pengubah terakhir.
  if found and v_old.amount = p_amount and v_old.allocation_group = p_group
     and v_old.wajib = coalesce(p_expected_wajib, false) then
    return;
  end if;

  if p_expected_amount is null then
    if found then
      raise exception using errcode = 'DK409', message = 'conflict';
    end if;
    insert into app.budgets (space_id, category_id, month, amount, allocation_group, wajib, updated_by, updated_at)
    values (p_space_id, p_category_id, p_month, p_amount, p_group, false, v_uid, app.now())
    on conflict (space_id, category_id, month) do nothing;
  else
    -- Wajib tidak diubah. Trigger lama memeriksa rincian dan benturan tagihan.
    update app.budgets b
       set amount = p_amount, allocation_group = p_group, updated_by = v_uid, updated_at = app.now()
     where b.space_id = p_space_id and b.category_id = p_category_id and b.month = p_month
       and b.amount = p_expected_amount and b.wajib = p_expected_wajib
       and b.allocation_group is not distinct from p_expected_group;
  end if;
  if not found then
    raise exception using errcode = 'DK409', message = 'conflict';
  end if;
end $$;

select private.own_api_functions();

-- migrate:down
-- Hanya lokal/CI. Jangan buang pemetaan yang sudah dipakai.
do $$
begin
  if (select s.value from app.settings s where s.key = 'env') = 'prod' then
    raise exception using errcode = 'DK500', message = 'migrate_down_blocked_prod';
  end if;
  if exists (select 1 from app.budgets where allocation_group is not null) then
    raise exception using errcode = 'DK500', message = 'mapped_budget_in_use';
  end if;
end $$;
drop function api.set_mapped_budget(uuid, uuid, date, bigint, text, bigint, boolean, text);
drop trigger budgets_group on app.budgets;
drop function private.tg_budget_group();
alter table app.budgets drop column allocation_group;
