-- 0167: hapus akun yang tuntas (PR 2 rancangan #131) + job malam yang terisolasi per rumah tangga.
--
-- Hapus akun:
-- - private.purge_space_rows(space): satu fungsi isi ruang, dipakai dua pintu: purge_personal_space (Pribadi,
--   tetap menolak ruang selain Pribadi) dan purge_dead_shared (Bersama yang SEMUA anggotanya sudah dianonimkan).
--   Konteks patungan/saham dibuka selama transaksi; entri penggantian dan subkategori dihapus lebih dulu.
-- - jobs.purge_closed_accounts: per akun dalam sub-transaksi sendiri (satu gagal tidak menggagalkan yang lain),
--   email undangan diganti sebelum auth."user" dianonimkan, + ai_usage/rate_hits/price_refresh_requests.
-- - DQ04b menerima satu kaki space_transfer di Bersama milik pencatat yang sudah dianonimkan; DQ23 (penutupan
--   akun macet > 24 jam); DQ24 (jumlah tagihan/ruang yang gagal di job malam); DQ07 memakai (select app.today()).
-- - dompetku_auditor boleh membaca app.account_closures (RLS FORCE tanpa kebijakan auditor = nol baris).
-- Job malam: jobs.materialize_bills (per tagihan) dan jobs.net_worth_snapshot (per ruang) tidak lagi berhenti
-- karena satu galat. Tanpa tabel/kolom baru; tanda tangan, nilai balik, izin, dan jadwal worker tetap.

-- migrate:up

-- ===== Isi ruang: satu fungsi, dua pintu (Pribadi sesudah penutupan akun; Bersama yang semua anggotanya terhapus) =====
-- Menghapus seluruh isi satu ruang (urutan anak dulu). Baris app.spaces dan app.space_members tetap
-- (tanpa data pribadi). Konteks patungan dan saham dibuka hanya selama transaksi ini, lalu ditutup.
create function private.purge_space_rows(p_space_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform pg_catalog.set_config('dompetku.purge', 'on', true);
  insert into private.split_ctx values (pg_catalog.pg_current_xact_id()) on conflict do nothing;
  insert into private.stock_ctx values (pg_catalog.pg_current_xact_id()) on conflict do nothing;

  delete from app.split_shares  where space_id = p_space_id;
  delete from app.settlements   where space_id = p_space_id;
  delete from app.splits        where space_id = p_space_id;
  delete from app.bill_occurrences where space_id = p_space_id;
  -- entry_lines, entry_history, entry_attachments ikut terhapus lewat ON DELETE CASCADE; trigger
  -- append-only mengizinkan DELETE selama dompetku.purge = on. Entri penggantian dihapus lebih dulu
  -- karena menunjuk entri talangan (reimburses_entry_id wajib terisi pada kind reimbursement).
  delete from app.entries       where space_id = p_space_id and reimburses_entry_id is not null;
  delete from app.entries       where space_id = p_space_id;
  delete from app.stock_trades  where space_id = p_space_id;
  delete from app.stock_holdings where space_id = p_space_id;
  delete from app.stock_prices  where space_id = p_space_id;
  delete from app.asset_details where space_id = p_space_id;
  delete from app.bills         where space_id = p_space_id;
  delete from app.budgets       where space_id = p_space_id;
  delete from app.goal_share_parts where space_id = p_space_id;
  delete from app.goal_share_plans where space_id = p_space_id;
  delete from app.goals         where space_id = p_space_id;
  delete from app.debts         where space_id = p_space_id;
  delete from app.contacts      where space_id = p_space_id;
  delete from app.trips         where space_id = p_space_id;
  delete from app.no_spend_days where space_id = p_space_id;
  delete from app.entry_tombstones where space_id = p_space_id;
  delete from app.net_worth_snapshots where space_id = p_space_id;
  delete from app.nw_dirty      where space_id = p_space_id;
  delete from app.subscription_dismissals where space_id = p_space_id;
  delete from app.price_refresh_requests where space_id = p_space_id;
  -- Subkategori dihapus lebih dulu: dua subkategori sama nama di bawah induk berbeda akan bertemu di
  -- tingkat atas bila parent_id dikosongkan.
  delete from app.categories    where space_id = p_space_id and parent_id is not null;
  delete from app.categories    where space_id = p_space_id;
  delete from app.accounts      where space_id = p_space_id;

  delete from private.split_ctx where xid = pg_catalog.pg_current_xact_id();
  delete from private.stock_ctx where xid = pg_catalog.pg_current_xact_id();
  perform pg_catalog.set_config('dompetku.purge', 'off', true);
end $$;
revoke all on function private.purge_space_rows(uuid) from public;

create or replace function private.purge_personal_space(p_space_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from app.spaces s where s.id = p_space_id and s.kind = 'personal') then
    raise exception using errcode = 'DK422', message = 'not_personal_space';
  end if;
  perform private.purge_space_rows(p_space_id);
end $$;

-- Bersama milik orang ini dikosongkan hanya bila SEMUA anggotanya sudah dianonimkan (termasuk
-- pengguna Sendiri yang Bersamanya tidak punya anggota lain). Ruang yang kosong dibersihkan ulang tanpa efek.
create function private.purge_dead_shared(p_user_id uuid) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_sp uuid;
  v_n  int := 0;
begin
  for v_sp in
    select s.id from app.spaces s
      join app.space_members m on m.space_id = s.id and m.user_id = p_user_id
     where s.kind = 'shared'
       and not exists (
         select 1 from app.space_members x
          where x.space_id = s.id
            and not exists (select 1 from app.account_closures c
                             where c.user_id = x.user_id and c.anonymized_at is not null))
     order by s.id
  loop
    perform private.purge_space_rows(v_sp);
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;
revoke all on function private.purge_dead_shared(uuid) from public;

-- ===== Job purge akun: satu akun gagal tidak menggagalkan yang lain =====
-- Tiap akun dikerjakan dalam sub-transaksi sendiri. Akun yang gagal tidak ditandai selesai dan dicoba
-- lagi malam berikutnya; peringatan hanya memuat SQLSTATE. Kegagalan terlihat lewat DQ23 (penutupan
-- yang lewat dari batas 24 jam), bukan lewat raise yang akan membatalkan akun yang berhasil.
create or replace function jobs.purge_closed_accounts() returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_c   record;
  v_n   int := 0;
  v_sp  uuid;
begin
  perform private.require_read_committed();
  for v_c in
    select c.user_id from app.account_closures c
     where c.cancelled_at is null and c.anonymized_at is null and c.purge_after <= app.now()
     order by c.user_id
       for update
  loop
    v_sp := null;
    begin
      select s.id into v_sp from app.spaces s where s.kind = 'personal' and s.owner_user_id = v_c.user_id;
      if v_sp is not null then
        perform private.purge_personal_space(v_sp);
      end if;
      -- 0164: porsi setoran Tujuan Bersama yang memuat orang ini berakhir (versi tidak dihapus, dicatat berakhir).
      update app.goal_share_plans p
         set ended_at = app.now(), ended_by = null, ended_reason = 'account_closed'
       where p.ended_at is null
         and exists (select 1 from app.goal_share_parts x where x.plan_id = p.id and x.user_id = v_c.user_id);
      delete from app.wa_link_codes where user_id = v_c.user_id;
      delete from app.wa_links where user_id = v_c.user_id;
      delete from app.wa_messages where user_id = v_c.user_id;
      delete from app.wa_outbox where user_id = v_c.user_id;
      delete from app.wa_reminder_prefs where user_id = v_c.user_id;
      delete from app.user_settings where user_id = v_c.user_id;
      delete from app.product_events where user_id = v_c.user_id;
      delete from app.idempotency_keys where user_id = v_c.user_id;
      delete from app.ai_usage where user_id = v_c.user_id;
      delete from app.rate_hits where user_id = v_c.user_id;
      delete from app.price_refresh_requests where requested_by = v_c.user_id;
      -- Email undangan diganti SEBELUM auth."user" dianonimkan: email lamanya masih dibutuhkan untuk
      -- mencari undangan yang dicabut atau dikirim ulang (tanpa used_by).
      update app.invitations i
         set email = 'hapus-' || i.id::text || '@dompetku.invalid'
       where i.used_by = v_c.user_id
          or i.email = (select pg_catalog.lower(u.email) from auth."user" u where u.id = v_c.user_id);
      delete from auth.session where "userId" = v_c.user_id;
      delete from auth.account where "userId" = v_c.user_id;
      delete from auth.passkey where "userId" = v_c.user_id;
      delete from auth."twoFactor" where "userId" = v_c.user_id;
      delete from auth.recovery_codes where user_id = v_c.user_id;
      update app.profiles set display_name = 'Pengguna terhapus', initial = '?', payday_day = null,
             updated_at = app.now()
       where user_id = v_c.user_id;
      perform pg_catalog.set_config('dompetku.purge', 'on', true);
      update auth."user"
         set name = 'Pengguna terhapus',
             email = 'hapus-' || v_c.user_id::text || '@dompetku.invalid',
             image = null, "emailVerified" = false, "updatedAt" = app.now()
       where id = v_c.user_id;
      perform pg_catalog.set_config('dompetku.purge', 'off', true);
      update app.account_closures set anonymized_at = app.now() where user_id = v_c.user_id;
      perform private.closure_audit(v_c.user_id, 'account_closed');
      perform private.purge_dead_shared(v_c.user_id);
      -- Trigger bertunda (bentuk entri, penjaga aset) diperiksa di sini, bukan saat commit: galatnya
      -- harus membatalkan akun ini saja.
      set constraints all immediate;
      set constraints all deferred;
      v_n := v_n + 1;
    exception when others then
      raise warning 'purge_closed_account_failed sqlstate=%', sqlstate;
    end;
  end loop;
  return v_n;
end $$;

-- ===== Job tagihan: galat satu tagihan tidak menghentikan yang lain =====
-- Jumlah tagihan yang gagal pada run terakhir dicatat di app.settings ('gagal_materialize_bills') dan
-- dihitung DQ24; run yang tuntas menghapusnya. Peringatan hanya memuat SQLSTATE.
create or replace function jobs.materialize_bills(p_through date default null) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_n  int := 0;
  v_f  int := 0;
begin
  for v_id in select b.id from app.bills b where b.archived_at is null order by b.id loop
    begin
      v_n := v_n + private.materialize_bill(v_id, p_through);
      set constraints all immediate;
      set constraints all deferred;
    exception when others then
      v_f := v_f + 1;
      raise warning 'materialize_bill_failed sqlstate=%', sqlstate;
    end;
  end loop;
  if v_f > 0 then
    insert into app.settings (key, value) values ('gagal_materialize_bills', v_f::text)
    on conflict (key) do update set value = excluded.value;
  else
    delete from app.settings where key = 'gagal_materialize_bills';
  end if;
  return v_n;
end $$;

-- ===== Job snapshot: per ruang, galat satu ruang tidak menghentikan yang lain =====
-- Arti tetap: rentang dari tanda hari kotor atau dari hari sesudah snapshot terakhir (paling lama 400 hari);
-- tanda nw_dirty hanya dihapus untuk versi xmin yang dibaca, dan ruang yang gagal tetap bertanda kotor.
-- Jumlah ruang yang gagal dicatat di app.settings ('gagal_net_worth_snapshot') dan dihitung DQ24.
create or replace function jobs.net_worth_snapshot() returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_y    date := app.today() - 1;
  v_min  date := app.today() - 400;
  v_sp   uuid[];
  v_xmin xid[];
  v_id   uuid;
  v_n    int := 0;
  v_got  int;
  v_f    int := 0;
begin
  select coalesce(array_agg(d.space_id), '{}'), coalesce(array_agg(d.xmin), '{}') into v_sp, v_xmin
    from app.nw_dirty d;
  for v_id in select sp.id from app.spaces sp order by sp.id loop
    begin
      insert into app.net_worth_snapshots as s (space_id, on_date, kas, aset, saham_pasar, saham_tanpa_harga, piutang,
                                                utang, total, price_as_of, computed_at)
      select r.id, g.d::date, n.kas, n.aset, n.saham_pasar, n.saham_tanpa_harga, n.piutang, n.utang, n.total,
             n.price_as_of, app.now()
        -- Mulai dari tanda hari kotor atau dari hari sesudah snapshot terakhir ruang itu (malam yang terlewat
        -- karena worker mati diisi ulang), tidak lebih lama dari 400 hari.
        from (select sp.id, greatest(least(coalesce(d.from_date, v_y),
                     coalesce((select max(s2.on_date) + 1 from app.net_worth_snapshots s2 where s2.space_id = sp.id), v_y),
                     v_y), v_min) as f
                from app.spaces sp left join app.nw_dirty d on d.space_id = sp.id
               where sp.id = v_id) r
       cross join lateral pg_catalog.generate_series(r.f::timestamp, v_y::timestamp, interval '1 day') g (d)
       cross join lateral app.net_worth_at(r.id, g.d::date) n
      on conflict (space_id, on_date) do update
        set kas = excluded.kas, aset = excluded.aset, saham_pasar = excluded.saham_pasar,
            saham_tanpa_harga = excluded.saham_tanpa_harga, piutang = excluded.piutang, utang = excluded.utang,
            total = excluded.total, price_as_of = excluded.price_as_of, computed_at = excluded.computed_at;
      get diagnostics v_got = row_count;
      -- Hanya versi tanda yang dibaca di atas (xmin sama); tanda yang diperbarui sesudahnya menunggu run berikutnya.
      delete from app.nw_dirty d using unnest(v_sp, v_xmin) x (s, xm)
       where d.space_id = v_id and d.space_id = x.s and d.xmin = x.xm;
      set constraints all immediate;
      set constraints all deferred;
      v_n := v_n + v_got;
    exception when others then
      v_f := v_f + 1;
      raise warning 'net_worth_snapshot_failed sqlstate=%', sqlstate;
    end;
  end loop;
  if v_f > 0 then
    insert into app.settings (key, value) values ('gagal_net_worth_snapshot', v_f::text)
    on conflict (key) do update set value = excluded.value;
  else
    delete from app.settings where key = 'gagal_net_worth_snapshot';
  end if;
  return v_n;
end $$;

-- ===== Cek kualitas data: DQ04b, DQ07, DQ23, DQ24 =====
create or replace function private.dq_run()
returns table (check_id text, severity text, violations int)
language sql stable security definer set search_path = '' as $$
  -- DQ01 saldo view = Σ ulang lines (query independen dari view)
  select 'DQ01', 'error', count(*)::int from (
    select a.id from app.accounts a
    left join app.entry_lines l on l.account_id = a.id
    left join app.entries e on e.id = l.entry_id and e.voided_at is null
    group by a.id
    having coalesce(sum(case when e.id is not null then l.amount end), 0)
           <> (select ab.balance from app.account_balances ab where ab.account_id = a.id)
  ) x
  union all
  -- DQ03 bentuk line per kind, entri hidup (aturan private.assert_entry_shape, 0101; utang 0130; valuasi 0140)
  select 'DQ03', 'error', count(*)::int from (
    select e.id
    from app.entries e
    left join lateral (
      select count(*) filter (where l.role = 'main')    as n_main,
             count(*) filter (where l.role = 'counter') as n_counter,
             count(*) filter (where l.role = 'fee')     as n_fee,
             sum(l.amount) filter (where l.role = 'main')    as m_amt,
             sum(l.amount) filter (where l.role = 'counter') as c_amt,
             sum(l.amount) filter (where l.role = 'fee')     as f_amt,
             (array_agg(l.account_id) filter (where l.role = 'main'))[1]    as m_acc,
             (array_agg(l.account_id) filter (where l.role = 'counter'))[1] as c_acc,
             (array_agg(l.account_id) filter (where l.role = 'fee'))[1]     as f_acc
      from app.entry_lines l where l.entry_id = e.id
    ) s on true
    left join app.debts d on d.id = e.debt_id
    left join app.accounts ma on ma.id = s.m_acc
    where e.voided_at is null
      and not coalesce(
        s.n_main = 1
        and (s.n_fee = 0 or (s.f_amt < 0 and s.f_acc = s.m_acc))
        and case
          when e.kind in ('income', 'reimbursement', 'opening_balance') then
               s.n_counter = 0 and s.n_fee = 0 and s.m_amt > 0
          when e.kind = 'expense' then s.n_counter = 0 and s.n_fee = 0 and s.m_amt < 0
          when e.kind = 'transfer' then
               s.n_counter = 1 and s.m_amt < 0 and s.c_amt = -s.m_amt and s.c_acc <> s.m_acc
          when e.kind = 'space_transfer' then
               s.n_counter = 0
               and case e.direction when 'out' then s.m_amt < 0
                                    else s.m_amt > 0 and s.n_fee = 0 end
          when e.kind = 'adjustment' then s.n_counter = 0 and s.n_fee = 0
          -- Paritas dengan assert_entry_shape 0130 (entri hidup saja, jadi utang harus hidup).
          when e.kind = 'debt_principal' then
               s.n_counter = 0 and s.n_fee = 0 and d.voided_at is null and ma.pocket <> 'kantor'
               and d.mode = 'baru' and abs(s.m_amt) = d.principal
               and case d.direction when 'borrowed' then s.m_amt > 0 when 'lent' then s.m_amt < 0 end
          when e.kind = 'debt_payment' then
               s.n_counter = 0 and s.n_fee = 0 and d.voided_at is null and ma.pocket <> 'kantor'
               and case d.direction when 'borrowed' then s.m_amt < 0 when 'lent' then s.m_amt > 0 end
          -- 0140: paritas dengan assert_entry_shape cabang valuation (satu line main di dompet aset).
          when e.kind = 'valuation' then s.n_counter = 0 and s.n_fee = 0 and ma.pocket = 'aset'
          else false
        end, false)
  ) x
  union all
  -- DQ05 (0131) sisa utang tidak negatif: Σ |main| cicilan hidup per utang <= principal. Kueri
  -- independen dari app.debt_balances; api.pay_debt dan pulihkan cicilan menjaga saat tulis.
  select 'DQ05', 'error', count(*)::int from app.debts d
  where d.principal < (select coalesce(sum(abs(l.amount)), 0) from app.entries e
                       join app.entry_lines l on l.entry_id = e.id and l.role = 'main'
                       where e.debt_id = d.id and e.kind = 'debt_payment' and e.voided_at is null)
  union all
  -- DQ04 transfer satu ruang: Σ = −fee
  select 'DQ04', 'error', count(*)::int from (
    select e.id from app.entries e join app.entry_lines l on l.entry_id = e.id
    where e.kind = 'transfer' group by e.id
    having sum(l.amount) <> coalesce(sum(l.amount) filter (where l.role = 'fee'), 0)
  ) x
  union all
  -- DQ04b pasangan space_transfer: 2 kaki, Σ main = 0, status void seragam
  select 'DQ04b', 'error', count(*)::int from (
    select e.link_id from app.entries e
    join app.entry_lines l on l.entry_id = e.id and l.role = 'main'
    where e.kind = 'space_transfer' group by e.link_id
    -- 0167: satu kaki saja diterima bila kaki itu ada di Bersama dan pencatatnya sudah dianonimkan (kaki
    -- Pribadi dihapus bersama akunnya); bentuk lain tetap pelanggaran.
    having (count(*) <> 2 or sum(l.amount) <> 0 or count(distinct (e.voided_at is null)) <> 1)
       and not (count(*) = 1 and bool_and(
             e.space_kind = 'shared'
             and exists (select 1 from app.account_closures c
                          where c.user_id = e.created_by and c.anonymized_at is not null)))
  ) x
  union all
  -- DQ06 version = jumlah history
  select 'DQ06', 'warn', count(*)::int from app.entries e
  where e.version <> (select count(*) from app.entry_history h where h.entry_id = e.id)
  union all
  -- DQ07 tabungan negatif sekarang, atau negatif di akhir 3 hari WIB terakhir berturut-turut
  select 'DQ07', 'warn', count(*)::int from (
    select a.id
    from app.accounts a
    left join (
      select l.account_id, l.amount, e.occurred_on
      from app.entry_lines l join app.entries e on e.id = l.entry_id
      where e.voided_at is null
    ) v on v.account_id = a.id
    where a.pocket <> 'patungan'  -- 0136: dompet sistem dijaga DQ16
    group by a.id, a.pocket
    having (a.pocket = 'tabungan' and coalesce(sum(v.amount), 0) < 0)
        or (coalesce(sum(v.amount) filter (where v.occurred_on <= (select app.today()) - 1), 0) < 0
            and coalesce(sum(v.amount) filter (where v.occurred_on <= (select app.today()) - 2), 0) < 0
            and coalesce(sum(v.amount) filter (where v.occurred_on <= (select app.today()) - 3), 0) < 0)
  ) x
  union all
  -- DQ08 (S14, 0144) snapshot H−1 = app.net_worth_at dihitung ulang; ruang bertanda kotor <= H−1 menunggu job
  select 'DQ08', 'warn', count(*)::int from app.net_worth_snapshots s
  cross join lateral app.net_worth_at(s.space_id, s.on_date) n
  where s.on_date = app.today() - 1
    and not exists (select 1 from app.nw_dirty d where d.space_id = s.space_id and d.from_date <= s.on_date)
    and (s.kas, s.aset, s.saham_pasar, s.saham_tanpa_harga, s.piutang, s.utang, s.total, s.price_as_of)
        is distinct from (n.kas, n.aset, n.saham_pasar, n.saham_tanpa_harga, n.piutang, n.utang, n.total, n.price_as_of)
  union all
  -- DQ09 line menunjuk akun ruang lain
  select 'DQ09', 'error', count(*)::int from app.entry_lines l
  join app.accounts a on a.id = l.account_id where a.space_id <> l.space_id
  union all
  -- DQ10 purge macet
  select 'DQ10', 'warn', count(*)::int from app.entries e
  where e.voided_at < app.now() - interval '97 days'
  union all
  -- DQ11 reimburse hidup menunjuk talangan hidup reimbursable di ruang yang sama
  select 'DQ11', 'error', count(*)::int from app.entries r
  where r.kind = 'reimbursement' and r.voided_at is null
    and not exists (
      select 1 from app.entries t
      where t.id = r.reimburses_entry_id and t.space_id = r.space_id and t.kind = 'expense'
        and t.reimbursable and t.voided_at is null)
  union all
  -- DQ12 Σ nominal reimburse hidup per talangan <= nominal talangan
  select 'DQ12', 'error', count(*)::int from (
    select r.reimburses_entry_id
    from app.entries r join app.entry_lines l on l.entry_id = r.id and l.role = 'main'
    where r.kind = 'reimbursement' and r.voided_at is null
    group by r.reimburses_entry_id
    having sum(l.amount) > (select -tl.amount from app.entry_lines tl
                            where tl.entry_id = r.reimburses_entry_id and tl.role = 'main')
  ) x
  union all
  -- DQ13 satu kewajiban: tagihan aktif + anggaran wajib, kategori induk sama, kemunculan tagihan
  -- (mulai bill_first_on; periode tagihan 0152: mingguan/tiap N bulan) di periode berlabel bulan
  -- anggaran. Dihitung per pasangan. Hanya label
  -- periode berjalan ke depan: label lampau yang bergeser karena payday_rule/app.holidays berubah
  -- tidak lagi memengaruhi aman dipakai, jadi tidak membuat alert merah selamanya.
  select 'DQ13', 'error', count(*)::int from app.bills b
  join app.categories c on c.id = b.category_id
  join app.budgets bu on bu.space_id = b.space_id and bu.wajib
                     and bu.category_id = coalesce(c.parent_id, c.id)
  where b.archived_at is null
    and bu.month >= (select pp.label_month from app.pay_period(b.space_id, app.today()) pp)
    and private.bill_due_in_label(b.space_id, b.day_of_month,
          private.bill_first_on(b.starts_on, b.created_at), b.ends_on, bu.month,
          b.repeat_unit, b.repeat_every, b.starts_on)
  union all
  -- DQ14 pohon anggaran (S10): rincian tanpa anggaran induk di label yang sama, atau jumlah rincian
  -- satu induk melewati anggaran induknya. Trigger private.tg_budget_tree menjaga saat tulis; cek ini
  -- menangkap baris yang lolos jalan lain (UPDATE massal/restore manual). Dihitung per (ruang, induk, label).
  select 'DQ14', 'error', count(*)::int from (
    select bu.space_id, c.parent_id, bu.month
    from app.budgets bu join app.categories c on c.id = bu.category_id
    where c.parent_id is not null
    group by bu.space_id, c.parent_id, bu.month
    having sum(bu.amount) > coalesce((select p.amount from app.budgets p
             where p.space_id = bu.space_id and p.category_id = c.parent_id and p.month = bu.month), 0)
  ) x
  union all
  -- DQ15 modal trading (S12, 0134; K7 S14 0142: tanpa transfer dompet trading <-> dompet saham): app.trading_capital = Σ ulang transfer hidup antara dompet
  -- trading dan dompet non-trading satu ruang (kueri independen membaca −main, view membaca
  -- counter) ditambah kaki space_transfer hidup di dompet trading (kueri independen membaca kaki
  -- pasangan di Bersama, view membaca kaki trading), capital_left/realized tidak negatif dan
  -- capital_left - realized = setor - tarik; dompet trading wajib di Pribadi (B10, CHECK) dan wajib
  -- ada di view.
  select 'DQ15', 'error', count(*)::int from (
    select a.id
    from app.accounts a
    left join app.trading_capital tc on tc.account_id = a.id
    left join lateral (
      select coalesce(sum(-m.amount) filter (where c.account_id = a.id), 0) as cin,
             coalesce(sum(-m.amount) filter (where m.account_id = a.id), 0) as cout
      from app.entries e
      join app.entry_lines m on m.entry_id = e.id and m.role = 'main'
      join app.entry_lines c on c.entry_id = e.id and c.role = 'counter'
      join app.accounts ma on ma.id = m.account_id
      join app.accounts ca on ca.id = c.account_id
      where e.kind = 'transfer' and e.voided_at is null
        and a.id in (m.account_id, c.account_id)
        and (ma.pocket = 'trading') <> (ca.pocket = 'trading')
        -- 0142 (K7): transfer dompet trading <-> dompet saham internal, bukan modal.
        and not exists (select 1 from app.asset_details d
                         where d.account_id in (m.account_id, c.account_id) and d.asset_kind = 'saham')
    ) s on true
    left join lateral (
      select coalesce(sum(-p.amount) filter (where e.direction = 'in'), 0) as cin,
             coalesce(sum(p.amount) filter (where e.direction = 'out'), 0) as cout
      from app.entries e
      join app.entry_lines l on l.entry_id = e.id and l.role = 'main' and l.account_id = a.id
      join app.entries pe on pe.link_id = e.link_id and pe.id <> e.id
      join app.entry_lines p on p.entry_id = pe.id and p.role = 'main'
      where e.kind = 'space_transfer' and e.voided_at is null
    ) st on true
    where a.pocket = 'trading'
      and (a.space_kind <> 'personal' or tc.account_id is null
           or tc.capital_in <> s.cin + st.cin or tc.capital_out <> s.cout + st.cout
           or tc.capital_left < 0 or tc.realized < 0
           or tc.capital_left - tc.realized <> s.cin + st.cin - s.cout - st.cout)
  ) x
  union all
  -- DQ16 patungan (S12, 0136): (a) saldo dompet sistem = Σ pelunasan hidup belum diterima; (b) per
  -- tagihan Σ bagian = nominal, kaki masuk dan pengeluaran ada di dompet sistem ruang itu senominal
  -- dengan status batal sama; (c) per pelunasan kaki masuk cocok, kaki terima (bila ada) hidup dan
  -- cocok; (d) entri hidup di dompet sistem wajib dirujuk baris patungan hidup; (e) Σ saldo anggota per
  -- ruang = 0. Kueri independen dari fungsi tulis 0136.
  select 'DQ16', 'error', count(*)::int from (
    select a.id from app.accounts a
    where a.pocket = 'patungan'
      and (select coalesce(sum(l.amount), 0) from app.entry_lines l join app.entries e on e.id = l.entry_id
            where l.account_id = a.id and e.voided_at is null)
          <> (select coalesce(sum(t.amount), 0) from app.settlements t
               where t.space_id = a.space_id and t.voided_at is null and t.received_entry_id is null)
    union all
    select s.id from app.splits s
    where s.amount <> (select coalesce(sum(sh.amount), 0) from app.split_shares sh
                        where sh.space_id = s.space_id and sh.split_id = s.id)
       or not exists (select 1 from app.entries e
                      join app.entry_lines l on l.entry_id = e.id and l.role = 'main'
                      join app.accounts a on a.id = l.account_id
                      where e.id = s.in_entry_id and e.kind = 'space_transfer' and e.direction = 'in'
                        and a.pocket = 'patungan' and a.space_id = s.space_id and l.amount = s.amount
                        and (e.voided_at is null) = (s.voided_at is null))
       or not exists (select 1 from app.entries e
                      join app.entry_lines l on l.entry_id = e.id and l.role = 'main'
                      join app.accounts a on a.id = l.account_id
                      where e.id = s.expense_entry_id and e.kind = 'expense'
                        and a.pocket = 'patungan' and a.space_id = s.space_id and l.amount = -s.amount
                        and (e.voided_at is null) = (s.voided_at is null))
    union all
    select t.id from app.settlements t
    where not exists (select 1 from app.entries e
                      join app.entry_lines l on l.entry_id = e.id and l.role = 'main'
                      join app.accounts a on a.id = l.account_id
                      where e.id = t.in_entry_id and e.kind = 'space_transfer' and e.direction = 'in'
                        and a.pocket = 'patungan' and a.space_id = t.space_id and l.amount = t.amount
                        and (e.voided_at is null) = (t.voided_at is null))
       or (t.received_entry_id is not null and not exists (
                      select 1 from app.entries e
                      join app.entry_lines l on l.entry_id = e.id and l.role = 'main'
                      join app.accounts a on a.id = l.account_id
                      where e.id = t.received_entry_id and e.kind = 'space_transfer' and e.direction = 'out'
                        and a.pocket = 'patungan' and a.space_id = t.space_id and l.amount = -t.amount
                        and e.voided_at is null))
    union all
    select e.id from app.entries e
    join app.entry_lines l on l.entry_id = e.id
    join app.accounts a on a.id = l.account_id
    where a.pocket = 'patungan' and e.voided_at is null
      and not exists (select 1 from app.splits s
                      where s.voided_at is null and e.id in (s.in_entry_id, s.expense_entry_id))
      and not exists (select 1 from app.settlements t where t.voided_at is null and t.in_entry_id = e.id)
      and not exists (select 1 from app.settlements t where t.received_entry_id = e.id)
    union all
    select b.space_id from app.member_balances b group by b.space_id having sum(b.balance) <> 0
  ) x
  union all
  -- DQ17 tujuan (S13, 0137): tujuan aktif pada dompet terarsip, bukan tabungan, atau di ruang lain.
  -- private.tg_goal_guard dan api.archive_account (0138) menjaga saat tulis; cek ini menangkap baris yang
  -- lolos jalan lain (UPDATE massal/restore manual).
  select 'DQ17', 'error', count(*)::int from app.goals g
  join app.accounts a on a.id = g.account_id
  where g.status = 'active'
    and (a.archived_at is not null or a.pocket <> 'tabungan' or a.space_id <> g.space_id)
  union all
  -- DQ19 aset (S14, 0140): (a) dompet aset bersaldo negatif; (b) entri hidup di dompet aset selain transfer,
  -- transfer antar ruang, saldo awal, Cocokkan saldo, dan valuasi (pemasukan, pengeluaran/talangan,
  -- reimburse, utang), atau kaki antar ruang yang pasangannya dompet sistem patungan; (c) tagihan rutin
  -- menunjuk dompet aset; (d) rincian 1:1: dompet aset tanpa app.asset_details, rincian pada dompet bukan
  -- aset atau ruang lain, saham di Bersama. Penjaga private.tg_asset_ledger/tg_asset_guard dan
  -- private.assert_balance menjaga saat tulis; cek ini menangkap baris yang lolos jalan lain.
  select 'DQ19', 'error', count(*)::int from (
    select a.id from app.accounts a
    where a.pocket = 'aset'
      and (select coalesce(sum(l.amount), 0) from app.entry_lines l join app.entries e on e.id = l.entry_id
            where l.account_id = a.id and e.voided_at is null) < 0
    union all
    select e.id from app.entries e
    join app.entry_lines l on l.entry_id = e.id
    join app.accounts a on a.id = l.account_id and a.pocket = 'aset'
    where e.voided_at is null
      and (e.kind not in ('transfer', 'space_transfer', 'opening_balance', 'adjustment', 'valuation')
           or (e.kind = 'space_transfer' and exists (
                 select 1 from app.entries p
                 join app.entry_lines pl on pl.entry_id = p.id and pl.role = 'main'
                 join app.accounts pa on pa.id = pl.account_id
                 where p.link_id = e.link_id and p.id <> e.id and pa.pocket = 'patungan')))
    union all
    select b.id from app.bills b join app.accounts a on a.id = b.account_id where a.pocket = 'aset'
    union all
    select a.id from app.accounts a
    where a.pocket = 'aset' and not exists (select 1 from app.asset_details d where d.account_id = a.id)
    union all
    select d.account_id from app.asset_details d join app.accounts a on a.id = d.account_id
    where a.pocket <> 'aset' or a.space_id <> d.space_id or (d.asset_kind = 'saham' and a.space_kind <> 'personal')
  ) x
  union all
  -- DQ18 saham (S14, 0142; kueri independen dari app.stock_positions untuk (a)): (a) saldo buku dompet saham =
  -- Σ biaya perolehan trade hidup (beli lembar·harga + biaya, saham berjalan lembar·harga, jual −cost_removed);
  -- (b) per kode lembar dan biaya tidak negatif, lembar 0 = biaya 0; (c) tiap trade punya tepat entri yang
  -- diharapkan (beli/jual = satu transfer, saham berjalan = satu opening_balance, jual dengan untung/rugi ≠ 0 =
  -- + satu valuasi) dengan status batal sama dan nominal di dompet saham holding-nya; (d) entri hidup di dompet
  -- saham wajib tertaut trade dompet itu. private.tg_stock_guard menutup jalur generik saat tulis.
  select 'DQ18', 'error', count(*)::int from (
    select d.account_id from app.asset_details d
    where d.asset_kind = 'saham'
      and (select coalesce(sum(l.amount), 0) from app.entry_lines l join app.entries e on e.id = l.entry_id
            where l.account_id = d.account_id and e.voided_at is null)
          <> (select coalesce(sum(case t.side when 'buy' then t.shares * t.price + t.fee
                                              when 'opening' then t.shares * t.price
                                              else -t.cost_removed end), 0)
                from app.stock_trades t join app.stock_holdings h on h.id = t.holding_id
               where h.account_id = d.account_id and t.voided_at is null)
    union all
    select p.holding_id from app.stock_positions p
    where p.shares < 0 or p.cost_total < 0 or (p.shares = 0 and p.cost_total <> 0)
    union all
    select t.id from app.stock_trades t join app.stock_holdings h on h.id = t.holding_id
    cross join lateral (
      select t.shares * t.price - t.fee - t.tax as net,
             t.shares * t.price - t.fee - t.tax - t.cost_removed as pl
    ) v
    where (select count(*) from app.entries e where e.stock_trade_id = t.id)
            <> 1 + (t.side = 'sell' and v.pl <> 0)::int
       or not exists (
            select 1 from app.entries e join app.entry_lines l on l.entry_id = e.id and l.account_id = h.account_id
             where e.stock_trade_id = t.id and (e.voided_at is null) = (t.voided_at is null)
               and e.kind = case t.side when 'opening' then 'opening_balance' else 'transfer' end::app.entry_kind
               and l.amount = case t.side when 'buy' then t.shares * t.price + t.fee
                                          when 'opening' then t.shares * t.price else -v.net end)
       or (t.side = 'sell' and v.pl <> 0 and not exists (
            select 1 from app.entries e join app.entry_lines l on l.entry_id = e.id and l.account_id = h.account_id
             where e.stock_trade_id = t.id and e.kind = 'valuation' and (e.voided_at is null) = (t.voided_at is null)
               and l.amount = v.pl))
    union all
    select e.id from app.entries e
    join app.entry_lines l on l.entry_id = e.id
    join app.asset_details d on d.account_id = l.account_id and d.asset_kind = 'saham'
    where e.voided_at is null
      and not exists (select 1 from app.stock_trades t join app.stock_holdings h on h.id = t.holding_id
                       where t.id = e.stock_trade_id and h.account_id = l.account_id)
  ) x
  union all
  -- DQ20 trip (S15, 0146): entri hidup bertrip yang bukan pengeluaran biasa (bukan expense, talangan, atau
  -- dompet utama Kantor; K4) atau yang trip-nya bukan trip ruang entri itu. entries_trip_check, FK komposit,
  -- private.assert_entry_shape, dan fungsi tulis (0148) menjaga saat tulis; cek ini menangkap baris yang
  -- lolos jalan lain (UPDATE massal/restore manual). Total trip memakai kelas expense, jadi pelanggaran
  -- di sini akan memasukkan Kantor/talangan ke angka trip.
  select 'DQ20', 'error', count(*)::int from app.entries e
  where e.trip_id is not null and e.voided_at is null
    and (e.kind <> 'expense' or e.reimbursable
         or exists (select 1 from app.entry_lines l join app.accounts a on a.id = l.account_id
                     where l.entry_id = e.id and l.role = 'main' and a.pocket = 'kantor')
         or not exists (select 1 from app.trips t where t.id = e.trip_id and t.space_id = e.space_id))
  union all
  -- DQ21 saldo historis aset (BUG-13, 0158): dompet aset yang saldonya pernah negatif di tanggal lampau
  -- (setoran/tarik atau Cocokkan saldo bertanggal mundur). Hanya saldo sekarang yang dijaga saat tulis
  -- (DQ19a), jadi ini peringatan, bukan galat: catatan lama tetap boleh diisi (keputusan pemilik 2026-12-21).
  -- Saldo berjalan dihitung per tanggal transaksi (total per hari), sehingga urutan dalam satu hari tidak dihitung.
  select 'DQ21', 'warn', count(distinct t.account_id)::int from (
    select l.account_id,
           sum(sum(l.amount)) over (partition by l.account_id order by e.occurred_on) as running
      from app.entry_lines l
      join app.entries e on e.id = l.entry_id and e.voided_at is null
      join app.accounts a on a.id = l.account_id and a.pocket = 'aset'
     group by l.account_id, e.occurred_on
  ) t
  where t.running < 0
  union all
  -- DQ22 (0164) porsi setoran Tujuan Bersama aktif: tepat dua bagian, total persen 100, kedua orang anggota ruang,
  -- tujuan ada di ruang Bersama yang sama. Kueri independen dari fungsi tulis api.set_goal_shares.
  select 'DQ22', 'error', count(*)::int from app.goal_share_plans pl
  where pl.ended_at is null
    and ((select coalesce(sum(p.percent), 0) from app.goal_share_parts p where p.plan_id = pl.id) <> 100
         or (select count(*) from app.goal_share_parts p where p.plan_id = pl.id) <> 2
         or exists (select 1 from app.goal_share_parts p
                    where p.plan_id = pl.id
                      and not exists (select 1 from app.space_members m
                                      where m.space_id = pl.space_id and m.user_id = p.user_id))
         or not exists (select 1 from app.goals g
                        where g.id = pl.goal_id and g.space_id = pl.space_id and g.space_kind = 'shared'))
  union all
  -- DQ23 (0167) penutupan akun yang lewat dari jadwal hapus lebih dari 24 jam dan belum dianonimkan.
  -- DQ jalan 01.00 WIB dan penghapusan 01.29 WIB, jadi akun yang normal tidak menyentuh batas ini.
  select 'DQ23', 'error', count(*)::int from app.account_closures c
  where c.cancelled_at is null and c.anonymized_at is null
    and c.purge_after < app.now() - interval '24 hours'
  union all
  -- DQ24 (0167) kegagalan job malam yang diisolasi per tagihan/per ruang: jumlah tagihan (materialize_bills)
  -- dan ruang (net_worth_snapshot) yang gagal pada run terakhir; run yang tuntas mengosongkannya.
  select 'DQ24', 'error', coalesce(sum(s.value::int), 0)::int from app.settings s
  where s.key in ('gagal_materialize_bills', 'gagal_net_worth_snapshot')
$$;

-- ===== Rapikan akun yang sudah dianonimkan sebelum migrasi ini =====
-- Email lamanya tidak tersimpan lagi: undangan hanya bisa dicari lewat used_by. Lalu kosongkan Bersama
-- rumah tangga yang semua anggotanya sudah terhapus.
update app.invitations i
   set email = 'hapus-' || i.id::text || '@dompetku.invalid'
 where i.used_by in (select c.user_id from app.account_closures c where c.anonymized_at is not null)
   and i.email not like 'hapus-%@dompetku.invalid';
select private.purge_dead_shared(c.user_id) from app.account_closures c
 where c.anonymized_at is not null order by c.user_id;

create policy auditor_read on app.account_closures for select to dompetku_auditor using (true);

select private.own_api_functions();

-- migrate:down
-- Hanya lokal/CI (BSD §12: maju-saja di produksi). Ditolak bila app.settings env = 'prod'.
do $$
begin
  if (select s.value from app.settings s where s.key = 'env') = 'prod' then
    raise exception using errcode = 'DK500', message = 'migrate_down_blocked_prod';
  end if;
end $$;
drop policy auditor_read on app.account_closures;
delete from app.settings where key in ('gagal_materialize_bills', 'gagal_net_worth_snapshot');
create or replace function private.dq_run()
returns table (check_id text, severity text, violations int)
language sql stable security definer set search_path = '' as $$
  -- DQ01 saldo view = Σ ulang lines (query independen dari view)
  select 'DQ01', 'error', count(*)::int from (
    select a.id from app.accounts a
    left join app.entry_lines l on l.account_id = a.id
    left join app.entries e on e.id = l.entry_id and e.voided_at is null
    group by a.id
    having coalesce(sum(case when e.id is not null then l.amount end), 0)
           <> (select ab.balance from app.account_balances ab where ab.account_id = a.id)
  ) x
  union all
  -- DQ03 bentuk line per kind, entri hidup (aturan private.assert_entry_shape, 0101; utang 0130; valuasi 0140)
  select 'DQ03', 'error', count(*)::int from (
    select e.id
    from app.entries e
    left join lateral (
      select count(*) filter (where l.role = 'main')    as n_main,
             count(*) filter (where l.role = 'counter') as n_counter,
             count(*) filter (where l.role = 'fee')     as n_fee,
             sum(l.amount) filter (where l.role = 'main')    as m_amt,
             sum(l.amount) filter (where l.role = 'counter') as c_amt,
             sum(l.amount) filter (where l.role = 'fee')     as f_amt,
             (array_agg(l.account_id) filter (where l.role = 'main'))[1]    as m_acc,
             (array_agg(l.account_id) filter (where l.role = 'counter'))[1] as c_acc,
             (array_agg(l.account_id) filter (where l.role = 'fee'))[1]     as f_acc
      from app.entry_lines l where l.entry_id = e.id
    ) s on true
    left join app.debts d on d.id = e.debt_id
    left join app.accounts ma on ma.id = s.m_acc
    where e.voided_at is null
      and not coalesce(
        s.n_main = 1
        and (s.n_fee = 0 or (s.f_amt < 0 and s.f_acc = s.m_acc))
        and case
          when e.kind in ('income', 'reimbursement', 'opening_balance') then
               s.n_counter = 0 and s.n_fee = 0 and s.m_amt > 0
          when e.kind = 'expense' then s.n_counter = 0 and s.n_fee = 0 and s.m_amt < 0
          when e.kind = 'transfer' then
               s.n_counter = 1 and s.m_amt < 0 and s.c_amt = -s.m_amt and s.c_acc <> s.m_acc
          when e.kind = 'space_transfer' then
               s.n_counter = 0
               and case e.direction when 'out' then s.m_amt < 0
                                    else s.m_amt > 0 and s.n_fee = 0 end
          when e.kind = 'adjustment' then s.n_counter = 0 and s.n_fee = 0
          -- Paritas dengan assert_entry_shape 0130 (entri hidup saja, jadi utang harus hidup).
          when e.kind = 'debt_principal' then
               s.n_counter = 0 and s.n_fee = 0 and d.voided_at is null and ma.pocket <> 'kantor'
               and d.mode = 'baru' and abs(s.m_amt) = d.principal
               and case d.direction when 'borrowed' then s.m_amt > 0 when 'lent' then s.m_amt < 0 end
          when e.kind = 'debt_payment' then
               s.n_counter = 0 and s.n_fee = 0 and d.voided_at is null and ma.pocket <> 'kantor'
               and case d.direction when 'borrowed' then s.m_amt < 0 when 'lent' then s.m_amt > 0 end
          -- 0140: paritas dengan assert_entry_shape cabang valuation (satu line main di dompet aset).
          when e.kind = 'valuation' then s.n_counter = 0 and s.n_fee = 0 and ma.pocket = 'aset'
          else false
        end, false)
  ) x
  union all
  -- DQ05 (0131) sisa utang tidak negatif: Σ |main| cicilan hidup per utang <= principal. Kueri
  -- independen dari app.debt_balances; api.pay_debt dan pulihkan cicilan menjaga saat tulis.
  select 'DQ05', 'error', count(*)::int from app.debts d
  where d.principal < (select coalesce(sum(abs(l.amount)), 0) from app.entries e
                       join app.entry_lines l on l.entry_id = e.id and l.role = 'main'
                       where e.debt_id = d.id and e.kind = 'debt_payment' and e.voided_at is null)
  union all
  -- DQ04 transfer satu ruang: Σ = −fee
  select 'DQ04', 'error', count(*)::int from (
    select e.id from app.entries e join app.entry_lines l on l.entry_id = e.id
    where e.kind = 'transfer' group by e.id
    having sum(l.amount) <> coalesce(sum(l.amount) filter (where l.role = 'fee'), 0)
  ) x
  union all
  -- DQ04b pasangan space_transfer: 2 kaki, Σ main = 0, status void seragam
  select 'DQ04b', 'error', count(*)::int from (
    select e.link_id from app.entries e
    join app.entry_lines l on l.entry_id = e.id and l.role = 'main'
    where e.kind = 'space_transfer' group by e.link_id
    having count(*) <> 2 or sum(l.amount) <> 0 or count(distinct (e.voided_at is null)) <> 1
  ) x
  union all
  -- DQ06 version = jumlah history
  select 'DQ06', 'warn', count(*)::int from app.entries e
  where e.version <> (select count(*) from app.entry_history h where h.entry_id = e.id)
  union all
  -- DQ07 tabungan negatif sekarang, atau negatif di akhir 3 hari WIB terakhir berturut-turut
  select 'DQ07', 'warn', count(*)::int from (
    select a.id
    from app.accounts a
    left join (
      select l.account_id, l.amount, e.occurred_on
      from app.entry_lines l join app.entries e on e.id = l.entry_id
      where e.voided_at is null
    ) v on v.account_id = a.id
    where a.pocket <> 'patungan'  -- 0136: dompet sistem dijaga DQ16
    group by a.id, a.pocket
    having (a.pocket = 'tabungan' and coalesce(sum(v.amount), 0) < 0)
        or (coalesce(sum(v.amount) filter (where v.occurred_on <= app.today() - 1), 0) < 0
            and coalesce(sum(v.amount) filter (where v.occurred_on <= app.today() - 2), 0) < 0
            and coalesce(sum(v.amount) filter (where v.occurred_on <= app.today() - 3), 0) < 0)
  ) x
  union all
  -- DQ08 (S14, 0144) snapshot H−1 = app.net_worth_at dihitung ulang; ruang bertanda kotor <= H−1 menunggu job
  select 'DQ08', 'warn', count(*)::int from app.net_worth_snapshots s
  cross join lateral app.net_worth_at(s.space_id, s.on_date) n
  where s.on_date = app.today() - 1
    and not exists (select 1 from app.nw_dirty d where d.space_id = s.space_id and d.from_date <= s.on_date)
    and (s.kas, s.aset, s.saham_pasar, s.saham_tanpa_harga, s.piutang, s.utang, s.total, s.price_as_of)
        is distinct from (n.kas, n.aset, n.saham_pasar, n.saham_tanpa_harga, n.piutang, n.utang, n.total, n.price_as_of)
  union all
  -- DQ09 line menunjuk akun ruang lain
  select 'DQ09', 'error', count(*)::int from app.entry_lines l
  join app.accounts a on a.id = l.account_id where a.space_id <> l.space_id
  union all
  -- DQ10 purge macet
  select 'DQ10', 'warn', count(*)::int from app.entries e
  where e.voided_at < app.now() - interval '97 days'
  union all
  -- DQ11 reimburse hidup menunjuk talangan hidup reimbursable di ruang yang sama
  select 'DQ11', 'error', count(*)::int from app.entries r
  where r.kind = 'reimbursement' and r.voided_at is null
    and not exists (
      select 1 from app.entries t
      where t.id = r.reimburses_entry_id and t.space_id = r.space_id and t.kind = 'expense'
        and t.reimbursable and t.voided_at is null)
  union all
  -- DQ12 Σ nominal reimburse hidup per talangan <= nominal talangan
  select 'DQ12', 'error', count(*)::int from (
    select r.reimburses_entry_id
    from app.entries r join app.entry_lines l on l.entry_id = r.id and l.role = 'main'
    where r.kind = 'reimbursement' and r.voided_at is null
    group by r.reimburses_entry_id
    having sum(l.amount) > (select -tl.amount from app.entry_lines tl
                            where tl.entry_id = r.reimburses_entry_id and tl.role = 'main')
  ) x
  union all
  -- DQ13 satu kewajiban: tagihan aktif + anggaran wajib, kategori induk sama, kemunculan tagihan
  -- (mulai bill_first_on; periode tagihan 0152: mingguan/tiap N bulan) di periode berlabel bulan
  -- anggaran. Dihitung per pasangan. Hanya label
  -- periode berjalan ke depan: label lampau yang bergeser karena payday_rule/app.holidays berubah
  -- tidak lagi memengaruhi aman dipakai, jadi tidak membuat alert merah selamanya.
  select 'DQ13', 'error', count(*)::int from app.bills b
  join app.categories c on c.id = b.category_id
  join app.budgets bu on bu.space_id = b.space_id and bu.wajib
                     and bu.category_id = coalesce(c.parent_id, c.id)
  where b.archived_at is null
    and bu.month >= (select pp.label_month from app.pay_period(b.space_id, app.today()) pp)
    and private.bill_due_in_label(b.space_id, b.day_of_month,
          private.bill_first_on(b.starts_on, b.created_at), b.ends_on, bu.month,
          b.repeat_unit, b.repeat_every, b.starts_on)
  union all
  -- DQ14 pohon anggaran (S10): rincian tanpa anggaran induk di label yang sama, atau jumlah rincian
  -- satu induk melewati anggaran induknya. Trigger private.tg_budget_tree menjaga saat tulis; cek ini
  -- menangkap baris yang lolos jalan lain (UPDATE massal/restore manual). Dihitung per (ruang, induk, label).
  select 'DQ14', 'error', count(*)::int from (
    select bu.space_id, c.parent_id, bu.month
    from app.budgets bu join app.categories c on c.id = bu.category_id
    where c.parent_id is not null
    group by bu.space_id, c.parent_id, bu.month
    having sum(bu.amount) > coalesce((select p.amount from app.budgets p
             where p.space_id = bu.space_id and p.category_id = c.parent_id and p.month = bu.month), 0)
  ) x
  union all
  -- DQ15 modal trading (S12, 0134; K7 S14 0142: tanpa transfer dompet trading <-> dompet saham): app.trading_capital = Σ ulang transfer hidup antara dompet
  -- trading dan dompet non-trading satu ruang (kueri independen membaca −main, view membaca
  -- counter) ditambah kaki space_transfer hidup di dompet trading (kueri independen membaca kaki
  -- pasangan di Bersama, view membaca kaki trading), capital_left/realized tidak negatif dan
  -- capital_left - realized = setor - tarik; dompet trading wajib di Pribadi (B10, CHECK) dan wajib
  -- ada di view.
  select 'DQ15', 'error', count(*)::int from (
    select a.id
    from app.accounts a
    left join app.trading_capital tc on tc.account_id = a.id
    left join lateral (
      select coalesce(sum(-m.amount) filter (where c.account_id = a.id), 0) as cin,
             coalesce(sum(-m.amount) filter (where m.account_id = a.id), 0) as cout
      from app.entries e
      join app.entry_lines m on m.entry_id = e.id and m.role = 'main'
      join app.entry_lines c on c.entry_id = e.id and c.role = 'counter'
      join app.accounts ma on ma.id = m.account_id
      join app.accounts ca on ca.id = c.account_id
      where e.kind = 'transfer' and e.voided_at is null
        and a.id in (m.account_id, c.account_id)
        and (ma.pocket = 'trading') <> (ca.pocket = 'trading')
        -- 0142 (K7): transfer dompet trading <-> dompet saham internal, bukan modal.
        and not exists (select 1 from app.asset_details d
                         where d.account_id in (m.account_id, c.account_id) and d.asset_kind = 'saham')
    ) s on true
    left join lateral (
      select coalesce(sum(-p.amount) filter (where e.direction = 'in'), 0) as cin,
             coalesce(sum(p.amount) filter (where e.direction = 'out'), 0) as cout
      from app.entries e
      join app.entry_lines l on l.entry_id = e.id and l.role = 'main' and l.account_id = a.id
      join app.entries pe on pe.link_id = e.link_id and pe.id <> e.id
      join app.entry_lines p on p.entry_id = pe.id and p.role = 'main'
      where e.kind = 'space_transfer' and e.voided_at is null
    ) st on true
    where a.pocket = 'trading'
      and (a.space_kind <> 'personal' or tc.account_id is null
           or tc.capital_in <> s.cin + st.cin or tc.capital_out <> s.cout + st.cout
           or tc.capital_left < 0 or tc.realized < 0
           or tc.capital_left - tc.realized <> s.cin + st.cin - s.cout - st.cout)
  ) x
  union all
  -- DQ16 patungan (S12, 0136): (a) saldo dompet sistem = Σ pelunasan hidup belum diterima; (b) per
  -- tagihan Σ bagian = nominal, kaki masuk dan pengeluaran ada di dompet sistem ruang itu senominal
  -- dengan status batal sama; (c) per pelunasan kaki masuk cocok, kaki terima (bila ada) hidup dan
  -- cocok; (d) entri hidup di dompet sistem wajib dirujuk baris patungan hidup; (e) Σ saldo anggota per
  -- ruang = 0. Kueri independen dari fungsi tulis 0136.
  select 'DQ16', 'error', count(*)::int from (
    select a.id from app.accounts a
    where a.pocket = 'patungan'
      and (select coalesce(sum(l.amount), 0) from app.entry_lines l join app.entries e on e.id = l.entry_id
            where l.account_id = a.id and e.voided_at is null)
          <> (select coalesce(sum(t.amount), 0) from app.settlements t
               where t.space_id = a.space_id and t.voided_at is null and t.received_entry_id is null)
    union all
    select s.id from app.splits s
    where s.amount <> (select coalesce(sum(sh.amount), 0) from app.split_shares sh
                        where sh.space_id = s.space_id and sh.split_id = s.id)
       or not exists (select 1 from app.entries e
                      join app.entry_lines l on l.entry_id = e.id and l.role = 'main'
                      join app.accounts a on a.id = l.account_id
                      where e.id = s.in_entry_id and e.kind = 'space_transfer' and e.direction = 'in'
                        and a.pocket = 'patungan' and a.space_id = s.space_id and l.amount = s.amount
                        and (e.voided_at is null) = (s.voided_at is null))
       or not exists (select 1 from app.entries e
                      join app.entry_lines l on l.entry_id = e.id and l.role = 'main'
                      join app.accounts a on a.id = l.account_id
                      where e.id = s.expense_entry_id and e.kind = 'expense'
                        and a.pocket = 'patungan' and a.space_id = s.space_id and l.amount = -s.amount
                        and (e.voided_at is null) = (s.voided_at is null))
    union all
    select t.id from app.settlements t
    where not exists (select 1 from app.entries e
                      join app.entry_lines l on l.entry_id = e.id and l.role = 'main'
                      join app.accounts a on a.id = l.account_id
                      where e.id = t.in_entry_id and e.kind = 'space_transfer' and e.direction = 'in'
                        and a.pocket = 'patungan' and a.space_id = t.space_id and l.amount = t.amount
                        and (e.voided_at is null) = (t.voided_at is null))
       or (t.received_entry_id is not null and not exists (
                      select 1 from app.entries e
                      join app.entry_lines l on l.entry_id = e.id and l.role = 'main'
                      join app.accounts a on a.id = l.account_id
                      where e.id = t.received_entry_id and e.kind = 'space_transfer' and e.direction = 'out'
                        and a.pocket = 'patungan' and a.space_id = t.space_id and l.amount = -t.amount
                        and e.voided_at is null))
    union all
    select e.id from app.entries e
    join app.entry_lines l on l.entry_id = e.id
    join app.accounts a on a.id = l.account_id
    where a.pocket = 'patungan' and e.voided_at is null
      and not exists (select 1 from app.splits s
                      where s.voided_at is null and e.id in (s.in_entry_id, s.expense_entry_id))
      and not exists (select 1 from app.settlements t where t.voided_at is null and t.in_entry_id = e.id)
      and not exists (select 1 from app.settlements t where t.received_entry_id = e.id)
    union all
    select b.space_id from app.member_balances b group by b.space_id having sum(b.balance) <> 0
  ) x
  union all
  -- DQ17 tujuan (S13, 0137): tujuan aktif pada dompet terarsip, bukan tabungan, atau di ruang lain.
  -- private.tg_goal_guard dan api.archive_account (0138) menjaga saat tulis; cek ini menangkap baris yang
  -- lolos jalan lain (UPDATE massal/restore manual).
  select 'DQ17', 'error', count(*)::int from app.goals g
  join app.accounts a on a.id = g.account_id
  where g.status = 'active'
    and (a.archived_at is not null or a.pocket <> 'tabungan' or a.space_id <> g.space_id)
  union all
  -- DQ19 aset (S14, 0140): (a) dompet aset bersaldo negatif; (b) entri hidup di dompet aset selain transfer,
  -- transfer antar ruang, saldo awal, Cocokkan saldo, dan valuasi (pemasukan, pengeluaran/talangan,
  -- reimburse, utang), atau kaki antar ruang yang pasangannya dompet sistem patungan; (c) tagihan rutin
  -- menunjuk dompet aset; (d) rincian 1:1: dompet aset tanpa app.asset_details, rincian pada dompet bukan
  -- aset atau ruang lain, saham di Bersama. Penjaga private.tg_asset_ledger/tg_asset_guard dan
  -- private.assert_balance menjaga saat tulis; cek ini menangkap baris yang lolos jalan lain.
  select 'DQ19', 'error', count(*)::int from (
    select a.id from app.accounts a
    where a.pocket = 'aset'
      and (select coalesce(sum(l.amount), 0) from app.entry_lines l join app.entries e on e.id = l.entry_id
            where l.account_id = a.id and e.voided_at is null) < 0
    union all
    select e.id from app.entries e
    join app.entry_lines l on l.entry_id = e.id
    join app.accounts a on a.id = l.account_id and a.pocket = 'aset'
    where e.voided_at is null
      and (e.kind not in ('transfer', 'space_transfer', 'opening_balance', 'adjustment', 'valuation')
           or (e.kind = 'space_transfer' and exists (
                 select 1 from app.entries p
                 join app.entry_lines pl on pl.entry_id = p.id and pl.role = 'main'
                 join app.accounts pa on pa.id = pl.account_id
                 where p.link_id = e.link_id and p.id <> e.id and pa.pocket = 'patungan')))
    union all
    select b.id from app.bills b join app.accounts a on a.id = b.account_id where a.pocket = 'aset'
    union all
    select a.id from app.accounts a
    where a.pocket = 'aset' and not exists (select 1 from app.asset_details d where d.account_id = a.id)
    union all
    select d.account_id from app.asset_details d join app.accounts a on a.id = d.account_id
    where a.pocket <> 'aset' or a.space_id <> d.space_id or (d.asset_kind = 'saham' and a.space_kind <> 'personal')
  ) x
  union all
  -- DQ18 saham (S14, 0142; kueri independen dari app.stock_positions untuk (a)): (a) saldo buku dompet saham =
  -- Σ biaya perolehan trade hidup (beli lembar·harga + biaya, saham berjalan lembar·harga, jual −cost_removed);
  -- (b) per kode lembar dan biaya tidak negatif, lembar 0 = biaya 0; (c) tiap trade punya tepat entri yang
  -- diharapkan (beli/jual = satu transfer, saham berjalan = satu opening_balance, jual dengan untung/rugi ≠ 0 =
  -- + satu valuasi) dengan status batal sama dan nominal di dompet saham holding-nya; (d) entri hidup di dompet
  -- saham wajib tertaut trade dompet itu. private.tg_stock_guard menutup jalur generik saat tulis.
  select 'DQ18', 'error', count(*)::int from (
    select d.account_id from app.asset_details d
    where d.asset_kind = 'saham'
      and (select coalesce(sum(l.amount), 0) from app.entry_lines l join app.entries e on e.id = l.entry_id
            where l.account_id = d.account_id and e.voided_at is null)
          <> (select coalesce(sum(case t.side when 'buy' then t.shares * t.price + t.fee
                                              when 'opening' then t.shares * t.price
                                              else -t.cost_removed end), 0)
                from app.stock_trades t join app.stock_holdings h on h.id = t.holding_id
               where h.account_id = d.account_id and t.voided_at is null)
    union all
    select p.holding_id from app.stock_positions p
    where p.shares < 0 or p.cost_total < 0 or (p.shares = 0 and p.cost_total <> 0)
    union all
    select t.id from app.stock_trades t join app.stock_holdings h on h.id = t.holding_id
    cross join lateral (
      select t.shares * t.price - t.fee - t.tax as net,
             t.shares * t.price - t.fee - t.tax - t.cost_removed as pl
    ) v
    where (select count(*) from app.entries e where e.stock_trade_id = t.id)
            <> 1 + (t.side = 'sell' and v.pl <> 0)::int
       or not exists (
            select 1 from app.entries e join app.entry_lines l on l.entry_id = e.id and l.account_id = h.account_id
             where e.stock_trade_id = t.id and (e.voided_at is null) = (t.voided_at is null)
               and e.kind = case t.side when 'opening' then 'opening_balance' else 'transfer' end::app.entry_kind
               and l.amount = case t.side when 'buy' then t.shares * t.price + t.fee
                                          when 'opening' then t.shares * t.price else -v.net end)
       or (t.side = 'sell' and v.pl <> 0 and not exists (
            select 1 from app.entries e join app.entry_lines l on l.entry_id = e.id and l.account_id = h.account_id
             where e.stock_trade_id = t.id and e.kind = 'valuation' and (e.voided_at is null) = (t.voided_at is null)
               and l.amount = v.pl))
    union all
    select e.id from app.entries e
    join app.entry_lines l on l.entry_id = e.id
    join app.asset_details d on d.account_id = l.account_id and d.asset_kind = 'saham'
    where e.voided_at is null
      and not exists (select 1 from app.stock_trades t join app.stock_holdings h on h.id = t.holding_id
                       where t.id = e.stock_trade_id and h.account_id = l.account_id)
  ) x
  union all
  -- DQ20 trip (S15, 0146): entri hidup bertrip yang bukan pengeluaran biasa (bukan expense, talangan, atau
  -- dompet utama Kantor; K4) atau yang trip-nya bukan trip ruang entri itu. entries_trip_check, FK komposit,
  -- private.assert_entry_shape, dan fungsi tulis (0148) menjaga saat tulis; cek ini menangkap baris yang
  -- lolos jalan lain (UPDATE massal/restore manual). Total trip memakai kelas expense, jadi pelanggaran
  -- di sini akan memasukkan Kantor/talangan ke angka trip.
  select 'DQ20', 'error', count(*)::int from app.entries e
  where e.trip_id is not null and e.voided_at is null
    and (e.kind <> 'expense' or e.reimbursable
         or exists (select 1 from app.entry_lines l join app.accounts a on a.id = l.account_id
                     where l.entry_id = e.id and l.role = 'main' and a.pocket = 'kantor')
         or not exists (select 1 from app.trips t where t.id = e.trip_id and t.space_id = e.space_id))
  union all
  -- DQ21 saldo historis aset (BUG-13, 0158): dompet aset yang saldonya pernah negatif di tanggal lampau
  -- (setoran/tarik atau Cocokkan saldo bertanggal mundur). Hanya saldo sekarang yang dijaga saat tulis
  -- (DQ19a), jadi ini peringatan, bukan galat: catatan lama tetap boleh diisi (keputusan pemilik 2026-12-21).
  -- Saldo berjalan dihitung per tanggal transaksi (total per hari), sehingga urutan dalam satu hari tidak dihitung.
  select 'DQ21', 'warn', count(distinct t.account_id)::int from (
    select l.account_id,
           sum(sum(l.amount)) over (partition by l.account_id order by e.occurred_on) as running
      from app.entry_lines l
      join app.entries e on e.id = l.entry_id and e.voided_at is null
      join app.accounts a on a.id = l.account_id and a.pocket = 'aset'
     group by l.account_id, e.occurred_on
  ) t
  where t.running < 0
  union all
  -- DQ22 (0164) porsi setoran Tujuan Bersama aktif: tepat dua bagian, total persen 100, kedua orang anggota ruang,
  -- tujuan ada di ruang Bersama yang sama. Kueri independen dari fungsi tulis api.set_goal_shares.
  select 'DQ22', 'error', count(*)::int from app.goal_share_plans pl
  where pl.ended_at is null
    and ((select coalesce(sum(p.percent), 0) from app.goal_share_parts p where p.plan_id = pl.id) <> 100
         or (select count(*) from app.goal_share_parts p where p.plan_id = pl.id) <> 2
         or exists (select 1 from app.goal_share_parts p
                    where p.plan_id = pl.id
                      and not exists (select 1 from app.space_members m
                                      where m.space_id = pl.space_id and m.user_id = p.user_id))
         or not exists (select 1 from app.goals g
                        where g.id = pl.goal_id and g.space_id = pl.space_id and g.space_kind = 'shared'))
$$;

create or replace function jobs.purge_closed_accounts() returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_c   record;
  v_n   int := 0;
  v_sp  uuid;
begin
  perform private.require_read_committed();
  for v_c in
    select c.user_id from app.account_closures c
     where c.cancelled_at is null and c.anonymized_at is null and c.purge_after <= app.now()
     order by c.user_id
       for update
  loop
    select s.id into v_sp from app.spaces s where s.kind = 'personal' and s.owner_user_id = v_c.user_id;
    if v_sp is not null then
      perform private.purge_personal_space(v_sp);
    end if;
    -- 0164: porsi setoran Tujuan Bersama yang memuat orang ini berakhir (versi tidak dihapus, dicatat berakhir).
    update app.goal_share_plans p
       set ended_at = app.now(), ended_by = null, ended_reason = 'account_closed'
     where p.ended_at is null
       and exists (select 1 from app.goal_share_parts x where x.plan_id = p.id and x.user_id = v_c.user_id);
    delete from app.wa_link_codes where user_id = v_c.user_id;
    delete from app.wa_links where user_id = v_c.user_id;
    delete from app.wa_messages where user_id = v_c.user_id;
    delete from app.wa_outbox where user_id = v_c.user_id;
    delete from app.wa_reminder_prefs where user_id = v_c.user_id;
    delete from app.user_settings where user_id = v_c.user_id;
    delete from app.product_events where user_id = v_c.user_id;
    delete from app.idempotency_keys where user_id = v_c.user_id;
    delete from auth.session where "userId" = v_c.user_id;
    delete from auth.account where "userId" = v_c.user_id;
    delete from auth.passkey where "userId" = v_c.user_id;
    delete from auth."twoFactor" where "userId" = v_c.user_id;
    delete from auth.recovery_codes where user_id = v_c.user_id;
    update app.profiles set display_name = 'Pengguna terhapus', initial = '?', payday_day = null,
           updated_at = app.now()
     where user_id = v_c.user_id;
    perform pg_catalog.set_config('dompetku.purge', 'on', true);
    update auth."user"
       set name = 'Pengguna terhapus',
           email = 'hapus-' || v_c.user_id::text || '@dompetku.invalid',
           image = null, "emailVerified" = false, "updatedAt" = app.now()
     where id = v_c.user_id;
    perform pg_catalog.set_config('dompetku.purge', 'off', true);
    update app.account_closures set anonymized_at = app.now() where user_id = v_c.user_id;
    perform private.closure_audit(v_c.user_id, 'account_closed');
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

create or replace function private.purge_personal_space(p_space_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from app.spaces s where s.id = p_space_id and s.kind = 'personal') then
    raise exception using errcode = 'DK422', message = 'not_personal_space';
  end if;
  perform pg_catalog.set_config('dompetku.purge', 'on', true);

  delete from app.split_shares  where space_id = p_space_id;
  delete from app.settlements   where space_id = p_space_id;
  delete from app.splits        where space_id = p_space_id;
  delete from app.bill_occurrences where space_id = p_space_id;
  -- entry_lines, entry_history, entry_attachments ikut terhapus lewat ON DELETE CASCADE; trigger
  -- append-only mengizinkan DELETE selama dompetku.purge = on.
  update app.entries set reimburses_entry_id = null
   where space_id = p_space_id and reimburses_entry_id is not null;
  delete from app.entries       where space_id = p_space_id;
  delete from app.stock_trades  where space_id = p_space_id;
  delete from app.stock_holdings where space_id = p_space_id;
  delete from app.stock_prices  where space_id = p_space_id;
  delete from app.asset_details where space_id = p_space_id;
  delete from app.bills         where space_id = p_space_id;
  delete from app.budgets       where space_id = p_space_id;
  delete from app.goals         where space_id = p_space_id;
  delete from app.debts         where space_id = p_space_id;
  delete from app.contacts      where space_id = p_space_id;
  delete from app.trips         where space_id = p_space_id;
  delete from app.no_spend_days where space_id = p_space_id;
  delete from app.net_worth_snapshots where space_id = p_space_id;
  delete from app.nw_dirty      where space_id = p_space_id;
  delete from app.subscription_dismissals where space_id = p_space_id;
  update app.categories set parent_id = null where space_id = p_space_id;
  delete from app.categories    where space_id = p_space_id;
  delete from app.accounts      where space_id = p_space_id;

  perform pg_catalog.set_config('dompetku.purge', 'off', true);
end $$;

create or replace function jobs.materialize_bills(p_through date default null) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_n  int := 0;
begin
  for v_id in select b.id from app.bills b where b.archived_at is null order by b.id loop
    v_n := v_n + private.materialize_bill(v_id, p_through);
  end loop;
  return v_n;
end $$;

create or replace function jobs.net_worth_snapshot() returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_y    date := app.today() - 1;
  v_min  date := app.today() - 400;
  v_sp   uuid[];
  v_xmin xid[];
  v_n    int;
begin
  select coalesce(array_agg(d.space_id), '{}'), coalesce(array_agg(d.xmin), '{}') into v_sp, v_xmin
    from app.nw_dirty d;
  insert into app.net_worth_snapshots as s (space_id, on_date, kas, aset, saham_pasar, saham_tanpa_harga, piutang,
                                            utang, total, price_as_of, computed_at)
  select r.id, g.d::date, n.kas, n.aset, n.saham_pasar, n.saham_tanpa_harga, n.piutang, n.utang, n.total,
         n.price_as_of, app.now()
    -- Mulai dari tanda hari kotor atau dari hari sesudah snapshot terakhir ruang itu (malam yang terlewat
    -- karena worker mati diisi ulang), tidak lebih lama dari 400 hari.
    from (select sp.id, greatest(least(coalesce(d.from_date, v_y),
                 coalesce((select max(s2.on_date) + 1 from app.net_worth_snapshots s2 where s2.space_id = sp.id), v_y),
                 v_y), v_min) as f
            from app.spaces sp left join app.nw_dirty d on d.space_id = sp.id) r
   cross join lateral pg_catalog.generate_series(r.f::timestamp, v_y::timestamp, interval '1 day') g (d)
   cross join lateral app.net_worth_at(r.id, g.d::date) n
  on conflict (space_id, on_date) do update
    set kas = excluded.kas, aset = excluded.aset, saham_pasar = excluded.saham_pasar,
        saham_tanpa_harga = excluded.saham_tanpa_harga, piutang = excluded.piutang, utang = excluded.utang,
        total = excluded.total, price_as_of = excluded.price_as_of, computed_at = excluded.computed_at;
  get diagnostics v_n = row_count;
  -- Hanya versi tanda yang dibaca di atas (xmin sama); tanda yang diperbarui sesudahnya menunggu run berikutnya.
  delete from app.nw_dirty d using unnest(v_sp, v_xmin) x (s, xm) where d.space_id = x.s and d.xmin = x.xm;
  return v_n;
end $$;

drop function private.purge_dead_shared(uuid);
drop function private.purge_space_rows(uuid);
