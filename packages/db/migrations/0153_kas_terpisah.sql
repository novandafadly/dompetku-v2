-- migrate:up
-- Kas Terpisah (pengganti "kas kantor"; docs/design/kas-terpisah-bingkai.md, disetujui pemilik
-- 2026-12-12). Dompet ber-pocket `kantor` sudah di luar kekayaan bersih, aman dipakai, dan
-- anggaran; nilai enum TIDAK diganti dan tidak ada dompet yang digabung atau dipindah. Perubahan:
-- - app.entries.kas_account_id: Kas Terpisah yang berutang pada talangan ini (nullable, hanya
--   pengeluaran talangan Pribadi; dibersihkan otomatis bila talangan dimatikan). FK komposit
--   memastikan satu ruang; pocket kantor dijaga api.set_talangan_kas.
-- - private.assert_entry_shape: reimburse boleh punya kaki counter di Kas Terpisah (pelunasan dari
--   kas = satu entri atomik: kas -nominal, dompet tujuan +nominal). Kaki counter kas berkelas
--   x_kantor, kaki main tetap x_reimburse, jadi Σ pemasukan/pengeluaran Laporan tidak berubah.
-- - api.create_reimbursement + p_from_kas_account_id (opsional), api.set_talangan_kas,
--   api.open_reimbursables + kas_account_id, api.kas_overview (saldo dan piutang per kas).
-- Expand-only: kolom nullable; image web lama mengabaikannya dan memanggil create_reimbursement
-- dengan 6 argumen (default menutup argumen ke-7).

alter table app.entries add column kas_account_id uuid;
alter table app.entries add constraint entries_kas_fk
  foreign key (space_id, kas_account_id) references app.accounts (space_id, id) on delete restrict;
alter table app.entries add constraint entries_kas_check
  check (kas_account_id is null or (kind = 'expense' and reimbursable and space_kind = 'personal'));
create index entries_kas on app.entries (space_id, kas_account_id);

create function private.tg_entry_kas_clear() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.kas_account_id is not null and not (new.kind = 'expense' and new.reimbursable) then
    new.kas_account_id := null;
  end if;
  return new;
end $$;
create trigger entries_kas_clear before update on app.entries
  for each row execute function private.tg_entry_kas_clear();

CREATE OR REPLACE FUNCTION private.assert_entry_shape(p_entry_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  e  app.entries%rowtype;
  m  app.entry_lines%rowtype;
  c  app.entry_lines%rowtype;
  f  app.entry_lines%rowtype;
  d  app.debts%rowtype;
  ok boolean;
begin
  select * into e from app.entries where id = p_entry_id;
  if not found then
    return;
  end if;
  select * into m from app.entry_lines where entry_id = p_entry_id and role = 'main';
  select * into c from app.entry_lines where entry_id = p_entry_id and role = 'counter';
  select * into f from app.entry_lines where entry_id = p_entry_id and role = 'fee';
  if e.debt_id is not null then
    select * into d from app.debts where id = e.debt_id;
  end if;

  ok := m.entry_id is not null
        and (f.entry_id is null or (f.amount < 0 and f.account_id = m.account_id));
  ok := ok and case
    when e.kind = 'income'  then c.entry_id is null and f.entry_id is null and m.amount > 0
    when e.kind = 'expense' then c.entry_id is null and f.entry_id is null and m.amount < 0
    -- 0153: reimburse boleh punya satu kaki counter di Kas Terpisah (pocket kantor, ruang sama): uang
    -- keluar dari kas (-nominal) dan masuk ke dompet tujuan bukan-kas (+nominal), satu entri atomik.
    when e.kind = 'reimbursement' then
         f.entry_id is null and m.amount > 0
         and (c.entry_id is null
              or (c.amount = -m.amount and c.account_id <> m.account_id
                  and exists (select 1 from app.accounts a
                               where a.id = c.account_id and a.pocket = 'kantor' and a.space_id = e.space_id)
                  and not exists (select 1 from app.accounts a
                                   where a.id = m.account_id and a.pocket = 'kantor')))
    when e.kind = 'transfer' then
         c.entry_id is not null and m.amount < 0 and c.amount = -m.amount
         and c.account_id <> m.account_id
    when e.kind = 'space_transfer' then
         c.entry_id is null
         and case e.direction when 'out' then m.amount < 0
                              else m.amount > 0 and f.entry_id is null end
    when e.kind = 'opening_balance' then
         c.entry_id is null and f.entry_id is null and m.amount > 0
    when e.kind = 'adjustment' then c.entry_id is null and f.entry_id is null
    -- 0130: utang/piutang. borrowed: pokok masuk (+), cicilan keluar (-); lent: kebalikannya.
    when e.kind in ('debt_principal', 'debt_payment') then coalesce(
         c.entry_id is null and f.entry_id is null and d.id is not null
         and (e.voided_at is not null or d.voided_at is null)
         and not exists (select 1 from app.accounts a where a.id = m.account_id and a.pocket = 'kantor')
         and case when e.kind = 'debt_principal' then
                   d.mode = 'baru' and abs(m.amount) = d.principal
                   and case d.direction when 'borrowed' then m.amount > 0 when 'lent' then m.amount < 0 end
                  else
                   case d.direction when 'borrowed' then m.amount < 0 when 'lent' then m.amount > 0 end
             end, false)
    -- 0140: perubahan nilai aset. Satu line main (naik/turun, bukan nol: CHECK entry_lines), tanpa
    -- counter/fee, dompet ber-pocket aset (tidak negatif dan jalur lain dijaga private.tg_asset_ledger).
    when e.kind = 'valuation' then
         c.entry_id is null and f.entry_id is null
         and exists (select 1 from app.accounts a where a.id = m.account_id and a.pocket = 'aset')
    else false
  end;
  -- 0146 (K4): entri bertrip = pengeluaran biasa; bukan talangan dan bukan dompet utama Kantor. CHECK
  -- entries_trip_check menutup kind/talangan di tabel; dompet Kantor hanya terlihat dari line main.
  ok := ok and (e.trip_id is null
                or (e.kind = 'expense' and not e.reimbursable
                    and not exists (select 1 from app.accounts a where a.id = m.account_id and a.pocket = 'kantor')));
  if not ok then
    raise exception using errcode = 'DK500', message = 'entry_shape_invalid';
  end if;
  if e.kind = 'space_transfer' then
    perform private.assert_space_transfer_pair(e.link_id);
  end if;
end $function$
;

drop function api.create_reimbursement(uuid, uuid, uuid, bigint, date, text);
CREATE OR REPLACE FUNCTION api.create_reimbursement(p_client_id uuid, p_entry_id uuid, p_account_id uuid, p_amount bigint, p_occurred_on date DEFAULT NULL::date, p_description text DEFAULT NULL::text, p_from_kas_account_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid   uuid := private.require_user();
  v_desc  text := private.clean_text(p_description, 'description');
  v_on    date;
  v_t     app.entries%rowtype;
  v_acc   app.accounts%rowtype;
  v_kas   app.accounts%rowtype;
  v_total bigint;
  v_done  bigint;
  v_entry uuid;
  v_r     jsonb;
begin
  set constraints all deferred;
  -- Hash dari argumen mentah (p_occurred_on sebelum default).
  v_r := private.idem_begin(v_uid, p_client_id, 'create_reimbursement', private.req_hash(
           jsonb_build_object('entry', p_entry_id, 'account', p_account_id, 'amount', p_amount,
                              'on', p_occurred_on, 'desc', v_desc,
                              'kas', p_from_kas_account_id)));
  if v_r is not null then
    return v_r;
  end if;
  perform private.check_amount(p_amount, 'amount');
  v_on := private.check_date(p_occurred_on);
  if p_account_id is null then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'account_id';
  end if;

  -- Entri dulu (talangan), lalu akun: lihat komentar urutan kunci di atas.
  select * into v_t from app.entries where id = p_entry_id for update;
  if v_t.id is null then
    raise exception using errcode = 'DK404', message = 'entry_not_found';
  end if;
  if v_t.kind <> 'expense' or not v_t.reimbursable or v_t.voided_at is not null then
    raise exception using errcode = 'DK422', message = 'not_reimbursable';
  end if;

  perform private.lock_accounts(array_remove(array[p_account_id, p_from_kas_account_id], null));
  v_acc := private.get_account(p_account_id, 'account_id');
  if v_acc.space_id <> v_t.space_id then
    raise exception using errcode = 'DK422', message = 'space_mismatch';
  end if;
  if v_acc.archived_at is not null then
    raise exception using errcode = 'DK422', message = 'account_archived';
  end if;
  if v_on < v_acc.opened_on then
    raise exception using errcode = 'DK422', message = 'before_opening';
  end if;

  if p_from_kas_account_id is not null then
    -- Pelunasan dari Kas Terpisah: kas dan tujuan beda dompet, tujuan bukan kas, ruang sama.
    v_kas := private.get_account(p_from_kas_account_id, 'from_kas_account_id');
    if v_kas.pocket <> 'kantor' then
      raise exception using errcode = 'DK422', message = 'not_kas';
    end if;
    if v_kas.space_id <> v_t.space_id then
      raise exception using errcode = 'DK422', message = 'space_mismatch';
    end if;
    if v_kas.archived_at is not null then
      raise exception using errcode = 'DK422', message = 'account_archived';
    end if;
    if v_on < v_kas.opened_on then
      raise exception using errcode = 'DK422', message = 'before_opening';
    end if;
    if v_acc.pocket = 'kantor' then
      raise exception using errcode = 'DK422', message = 'kas_to_kas';
    end if;
    if v_t.kas_account_id is not null and v_t.kas_account_id <> v_kas.id then
      raise exception using errcode = 'DK422', message = 'kas_mismatch';
    end if;
  end if;

  select -l.amount into v_total from app.entry_lines l where l.entry_id = v_t.id and l.role = 'main';
  select coalesce(sum(l.amount), 0)::bigint into v_done
    from app.entries r join app.entry_lines l on l.entry_id = r.id and l.role = 'main'
   where r.space_id = v_t.space_id and r.reimburses_entry_id = v_t.id and r.voided_at is null;
  if v_done + p_amount > v_total then
    raise exception using errcode = 'DK422', message = 'reimbursement_exceeds';
  end if;

  insert into app.entries (space_id, space_kind, kind, occurred_on, description,
                           reimburses_entry_id, created_by, updated_by)
  values (v_t.space_id, v_t.space_kind, 'reimbursement', v_on, v_desc, v_t.id, v_uid, v_uid)
  returning id into v_entry;
  insert into app.entry_lines (entry_id, space_id, role, account_id, amount)
  values (v_entry, v_t.space_id, 'main', v_acc.id, p_amount);
  if p_from_kas_account_id is not null then
    insert into app.entry_lines (entry_id, space_id, role, account_id, amount)
    values (v_entry, v_t.space_id, 'counter', v_kas.id, -p_amount);
    perform private.assert_balance(v_kas.id, -p_amount, false);
  end if;
  perform private.write_history(v_entry, 'create', v_uid);

  set constraints all immediate;
  return private.idem_finish(v_uid, p_client_id, jsonb_build_object(
    'entry_id', v_entry, 'version', 1, 'warnings', '[]'::jsonb,
    'remaining', v_total - v_done - p_amount));
end $function$
;;

-- ===== Tandai talangan sebagai utang Kas Terpisah tertentu (NULL = lepas) =====
create function api.set_talangan_kas(p_client_id uuid, p_entry_id uuid, p_kas_account_id uuid)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_user();
  v_e   app.entries%rowtype;
  v_kas app.accounts%rowtype;
  v_r   jsonb;
begin
  v_r := private.idem_begin(v_uid, p_client_id, 'set_talangan_kas', private.req_hash(
           jsonb_build_object('entry', p_entry_id, 'kas', p_kas_account_id)));
  if v_r is not null then
    return v_r;
  end if;
  select * into v_e from app.entries where id = p_entry_id for update;
  if v_e.id is null or not (v_e.space_id = any (app.my_space_ids())) then
    raise exception using errcode = 'DK404', message = 'entry_not_found';
  end if;
  if v_e.kind <> 'expense' or not v_e.reimbursable or v_e.voided_at is not null
     or v_e.space_kind <> 'personal' then
    raise exception using errcode = 'DK422', message = 'not_reimbursable';
  end if;
  if p_kas_account_id is not null then
    perform private.lock_accounts(array[p_kas_account_id]);
    v_kas := private.get_account(p_kas_account_id, 'kas_account_id');
    if v_kas.pocket <> 'kantor' then
      raise exception using errcode = 'DK422', message = 'not_kas';
    end if;
    if v_kas.space_id <> v_e.space_id then
      raise exception using errcode = 'DK422', message = 'space_mismatch';
    end if;
    if v_kas.archived_at is not null then
      raise exception using errcode = 'DK422', message = 'account_archived';
    end if;
  end if;
  -- Pelunasan hidup dari kas lain mengunci kasnya: ganti/lepas ditolak agar piutang tidak yatim.
  if exists (select 1
               from app.entries r
               join app.entry_lines cl on cl.entry_id = r.id and cl.role = 'counter'
              where r.reimburses_entry_id = v_e.id and r.voided_at is null
                and cl.account_id is distinct from p_kas_account_id) then
    raise exception using errcode = 'DK422', message = 'kas_in_use';
  end if;
  update app.entries
     set kas_account_id = p_kas_account_id, version = version + 1,
         updated_by = v_uid, updated_at = app.now()
   where id = v_e.id;
  perform private.write_history(v_e.id, 'update', v_uid);
  return private.idem_finish(v_uid, p_client_id, jsonb_build_object(
    'entry_id', v_e.id, 'version', v_e.version + 1));
end $$;

-- ===== Daftar talangan terbuka + kas yang berutang =====
drop function api.open_reimbursables(uuid);
create function api.open_reimbursables(p_space_id uuid)
returns table (entry_id uuid, occurred_on date, description text, account_id uuid,
               amount bigint, reimbursed bigint, remaining bigint, kas_account_id uuid)
language plpgsql stable set search_path = '' as $$
begin
  perform app.assert_member(p_space_id);
  return query
  select x.id, x.occurred_on, x.description, x.account_id, x.amount, x.reimbursed,
         x.amount - x.reimbursed, x.kas_account_id
  from (
    select t.id, t.occurred_on, t.description, l.account_id, (-l.amount)::bigint as amount,
           coalesce((select sum(rl.amount)
                       from app.entries r
                       join app.entry_lines rl on rl.entry_id = r.id and rl.role = 'main'
                      where r.space_id = t.space_id and r.reimburses_entry_id = t.id
                        and r.voided_at is null), 0)::bigint as reimbursed,
           t.kas_account_id
    from app.entries t
    join app.entry_lines l on l.entry_id = t.id and l.role = 'main'
    where t.space_id = p_space_id and t.kind = 'expense' and t.reimbursable and t.voided_at is null
  ) x
  where x.amount - x.reimbursed > 0
  order by x.occurred_on, x.id;
end $$;

-- ===== Ikhtisar Kas Terpisah: saldo dan piutang talangan per kas =====
create function api.kas_overview(p_space_id uuid)
returns table (account_id uuid, name text, balance bigint, owed bigint, open_count int)
language plpgsql stable set search_path = '' as $$
begin
  perform app.assert_member(p_space_id);
  return query
  select a.id, a.name, coalesce(b.balance, 0)::bigint,
         coalesce(sum(o.remaining), 0)::bigint, count(o.entry_id)::int
  from app.accounts a
  left join app.account_balances b on b.account_id = a.id
  left join api.open_reimbursables(p_space_id) o on o.kas_account_id = a.id
  where a.space_id = p_space_id and a.pocket = 'kantor' and a.archived_at is null
  group by a.id, a.name, a.sort_order, b.balance
  order by a.sort_order, a.name, a.id;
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
-- Pelunasan dari kas (kaki counter reimburse) tidak ada di skema lama: hapus entrinya.
delete from app.entries e
 where e.kind = 'reimbursement'
   and exists (select 1 from app.entry_lines cl where cl.entry_id = e.id and cl.role = 'counter');
drop function api.kas_overview(uuid);
drop function api.open_reimbursables(uuid);
CREATE OR REPLACE FUNCTION api.open_reimbursables(p_space_id uuid)
 RETURNS TABLE(entry_id uuid, occurred_on date, description text, account_id uuid, amount bigint, reimbursed bigint, remaining bigint)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
  perform app.assert_member(p_space_id);
  return query
  select x.id, x.occurred_on, x.description, x.account_id, x.amount, x.reimbursed,
         x.amount - x.reimbursed
  from (
    select t.id, t.occurred_on, t.description, l.account_id, (-l.amount)::bigint as amount,
           coalesce((select sum(rl.amount)
                       from app.entries r
                       join app.entry_lines rl on rl.entry_id = r.id and rl.role = 'main'
                      where r.space_id = t.space_id and r.reimburses_entry_id = t.id
                        and r.voided_at is null), 0)::bigint as reimbursed
    from app.entries t
    join app.entry_lines l on l.entry_id = t.id and l.role = 'main'
    where t.space_id = p_space_id and t.kind = 'expense' and t.reimbursable and t.voided_at is null
  ) x
  where x.amount - x.reimbursed > 0
  order by x.occurred_on, x.id;
end $function$
;
drop function api.set_talangan_kas(uuid, uuid, uuid);
drop function api.create_reimbursement(uuid, uuid, uuid, bigint, date, text, uuid);
CREATE OR REPLACE FUNCTION api.create_reimbursement(p_client_id uuid, p_entry_id uuid, p_account_id uuid, p_amount bigint, p_occurred_on date DEFAULT NULL::date, p_description text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid   uuid := private.require_user();
  v_desc  text := private.clean_text(p_description, 'description');
  v_on    date;
  v_t     app.entries%rowtype;
  v_acc   app.accounts%rowtype;
  v_total bigint;
  v_done  bigint;
  v_entry uuid;
  v_r     jsonb;
begin
  set constraints all deferred;
  -- Hash dari argumen mentah (p_occurred_on sebelum default).
  v_r := private.idem_begin(v_uid, p_client_id, 'create_reimbursement', private.req_hash(
           jsonb_build_object('entry', p_entry_id, 'account', p_account_id, 'amount', p_amount,
                              'on', p_occurred_on, 'desc', v_desc)));
  if v_r is not null then
    return v_r;
  end if;
  perform private.check_amount(p_amount, 'amount');
  v_on := private.check_date(p_occurred_on);
  if p_account_id is null then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'account_id';
  end if;

  -- Entri dulu (talangan), lalu akun: lihat komentar urutan kunci di atas.
  select * into v_t from app.entries where id = p_entry_id for update;
  if v_t.id is null then
    raise exception using errcode = 'DK404', message = 'entry_not_found';
  end if;
  if v_t.kind <> 'expense' or not v_t.reimbursable or v_t.voided_at is not null then
    raise exception using errcode = 'DK422', message = 'not_reimbursable';
  end if;

  perform private.lock_accounts(array[p_account_id]);
  v_acc := private.get_account(p_account_id, 'account_id');
  if v_acc.space_id <> v_t.space_id then
    raise exception using errcode = 'DK422', message = 'space_mismatch';
  end if;
  if v_acc.archived_at is not null then
    raise exception using errcode = 'DK422', message = 'account_archived';
  end if;
  if v_on < v_acc.opened_on then
    raise exception using errcode = 'DK422', message = 'before_opening';
  end if;

  select -l.amount into v_total from app.entry_lines l where l.entry_id = v_t.id and l.role = 'main';
  select coalesce(sum(l.amount), 0)::bigint into v_done
    from app.entries r join app.entry_lines l on l.entry_id = r.id and l.role = 'main'
   where r.space_id = v_t.space_id and r.reimburses_entry_id = v_t.id and r.voided_at is null;
  if v_done + p_amount > v_total then
    raise exception using errcode = 'DK422', message = 'reimbursement_exceeds';
  end if;

  insert into app.entries (space_id, space_kind, kind, occurred_on, description,
                           reimburses_entry_id, created_by, updated_by)
  values (v_t.space_id, v_t.space_kind, 'reimbursement', v_on, v_desc, v_t.id, v_uid, v_uid)
  returning id into v_entry;
  insert into app.entry_lines (entry_id, space_id, role, account_id, amount)
  values (v_entry, v_t.space_id, 'main', v_acc.id, p_amount);
  perform private.write_history(v_entry, 'create', v_uid);

  set constraints all immediate;
  return private.idem_finish(v_uid, p_client_id, jsonb_build_object(
    'entry_id', v_entry, 'version', 1, 'warnings', '[]'::jsonb,
    'remaining', v_total - v_done - p_amount));
end $function$
;
CREATE OR REPLACE FUNCTION private.assert_entry_shape(p_entry_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  e  app.entries%rowtype;
  m  app.entry_lines%rowtype;
  c  app.entry_lines%rowtype;
  f  app.entry_lines%rowtype;
  d  app.debts%rowtype;
  ok boolean;
begin
  select * into e from app.entries where id = p_entry_id;
  if not found then
    return;
  end if;
  select * into m from app.entry_lines where entry_id = p_entry_id and role = 'main';
  select * into c from app.entry_lines where entry_id = p_entry_id and role = 'counter';
  select * into f from app.entry_lines where entry_id = p_entry_id and role = 'fee';
  if e.debt_id is not null then
    select * into d from app.debts where id = e.debt_id;
  end if;

  ok := m.entry_id is not null
        and (f.entry_id is null or (f.amount < 0 and f.account_id = m.account_id));
  ok := ok and case
    when e.kind = 'income'  then c.entry_id is null and f.entry_id is null and m.amount > 0
    when e.kind = 'expense' then c.entry_id is null and f.entry_id is null and m.amount < 0
    when e.kind = 'reimbursement' then c.entry_id is null and f.entry_id is null and m.amount > 0
    when e.kind = 'transfer' then
         c.entry_id is not null and m.amount < 0 and c.amount = -m.amount
         and c.account_id <> m.account_id
    when e.kind = 'space_transfer' then
         c.entry_id is null
         and case e.direction when 'out' then m.amount < 0
                              else m.amount > 0 and f.entry_id is null end
    when e.kind = 'opening_balance' then
         c.entry_id is null and f.entry_id is null and m.amount > 0
    when e.kind = 'adjustment' then c.entry_id is null and f.entry_id is null
    -- 0130: utang/piutang. borrowed: pokok masuk (+), cicilan keluar (-); lent: kebalikannya.
    when e.kind in ('debt_principal', 'debt_payment') then coalesce(
         c.entry_id is null and f.entry_id is null and d.id is not null
         and (e.voided_at is not null or d.voided_at is null)
         and not exists (select 1 from app.accounts a where a.id = m.account_id and a.pocket = 'kantor')
         and case when e.kind = 'debt_principal' then
                   d.mode = 'baru' and abs(m.amount) = d.principal
                   and case d.direction when 'borrowed' then m.amount > 0 when 'lent' then m.amount < 0 end
                  else
                   case d.direction when 'borrowed' then m.amount < 0 when 'lent' then m.amount > 0 end
             end, false)
    -- 0140: perubahan nilai aset. Satu line main (naik/turun, bukan nol: CHECK entry_lines), tanpa
    -- counter/fee, dompet ber-pocket aset (tidak negatif dan jalur lain dijaga private.tg_asset_ledger).
    when e.kind = 'valuation' then
         c.entry_id is null and f.entry_id is null
         and exists (select 1 from app.accounts a where a.id = m.account_id and a.pocket = 'aset')
    else false
  end;
  -- 0146 (K4): entri bertrip = pengeluaran biasa; bukan talangan dan bukan dompet utama Kantor. CHECK
  -- entries_trip_check menutup kind/talangan di tabel; dompet Kantor hanya terlihat dari line main.
  ok := ok and (e.trip_id is null
                or (e.kind = 'expense' and not e.reimbursable
                    and not exists (select 1 from app.accounts a where a.id = m.account_id and a.pocket = 'kantor')));
  if not ok then
    raise exception using errcode = 'DK500', message = 'entry_shape_invalid';
  end if;
  if e.kind = 'space_transfer' then
    perform private.assert_space_transfer_pair(e.link_id);
  end if;
end $function$
;
drop trigger entries_kas_clear on app.entries;
drop function private.tg_entry_kas_clear();
drop index app.entries_kas;
alter table app.entries drop constraint entries_kas_check;
alter table app.entries drop constraint entries_kas_fk;
alter table app.entries drop column kas_account_id;
