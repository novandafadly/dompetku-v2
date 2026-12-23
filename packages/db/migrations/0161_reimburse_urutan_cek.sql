-- BUG-19: urutan cek api.create_reimbursement.
-- Sebelumnya entri dikunci (`for update`) dan dibaca tanpa penyaring ruang; ruang orang lain hanya tertolak
-- karena RLS FORCE. Sekarang entri dicari hanya di ruang milik pemanggil sebelum dikunci, jadi entri ruang lain
-- tidak pernah dikunci atau dibaca, dan tidak ada galat lain (dompet, nominal, ruang) yang mendahului
-- DK404 entry_not_found untuk bukan anggota. Perilaku untuk anggota tidak berubah. Maju-saja di produksi.

-- migrate:up
create or replace function api.create_reimbursement(p_client_id uuid, p_entry_id uuid, p_account_id uuid, p_amount bigint, p_occurred_on date DEFAULT NULL::date, p_description text DEFAULT NULL::text, p_from_kas_account_id uuid DEFAULT NULL::uuid)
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
  select * into v_t from app.entries
   where id = p_entry_id and space_id = any (app.my_space_ids()) for update;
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
;

select private.own_api_functions();

-- migrate:down
-- Hanya lokal/CI (BSD §12: maju-saja di produksi). Ditolak bila app.settings env = 'prod'.
do $$
begin
  if (select s.value from app.settings s where s.key = 'env') = 'prod' then
    raise exception using errcode = 'DK500', message = 'migrate_down_blocked_prod';
  end if;
end $$;
create or replace function api.create_reimbursement(p_client_id uuid, p_entry_id uuid, p_account_id uuid, p_amount bigint, p_occurred_on date DEFAULT NULL::date, p_description text DEFAULT NULL::text, p_from_kas_account_id uuid DEFAULT NULL::uuid)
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
;

select private.own_api_functions();
