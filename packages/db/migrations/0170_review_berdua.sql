-- migrate:up
-- Review berdua (rancangan disetujui pemilik 2026-12-30). Expand-only: dua tabel baru, fungsi baru, dan dua
-- fungsi diganti (private.purge_space_rows, private.dq_run). Tidak mengubah baris yang sudah ada.
--
-- private.purge_space_rows di berkas ini = versi 0169 (Import CSV) + dua tabel baru. 0171 tidak mengubah
-- fungsi itu; di produksi 0171 sudah jalan lebih dulu dan 0170 tidak bergantung padanya.
--
-- - app.review_sendiri_mode (DEFINER): penanda ya/tidak untuk kalimat penjelasan mode Sendiri.
-- - app.space_agreements: satu baris per USULAN kesepakatan setoran (ruang Bersama, periode gajian yang
--   disepakati). Tidak ditimpa: usulan baru mengakhiri usulan terbuka ('replaced'); persetujuan mengakhiri
--   kesepakatan lama ('superseded'). Paling banyak satu usulan terbuka dan satu kesepakatan berlaku per ruang
--   dan periode (indeks unik parsial). Pengaju tidak bisa menyetujui usulannya sendiri (CHECK + fungsi).
-- - app.space_agreement_parts: nominal per orang (NULL = dikosongkan), tanpa UPDATE/DELETE.
-- - Fungsi baca (INVOKER): api.review_money, api.review_category_changes, api.space_agreement,
--   api.review_prompt, api.shared_money_change. Hanya membaca ruang yang diminta; semua hitungan uang di SQL.
--   Uang bersama = dompet operasional + tabungan; dompet sistem patungan dan aset tidak ikut.
--   awal + setoran + pemasukan - belanja - diambil + lainnya = akhir.
-- - Fungsi tulis (DEFINER milik dompetku_api): api.propose_agreement, api.approve_agreement. Membawa versi
--   yang dilihat; beda = DK409 agreement_changed tanpa efek.
-- - app.review_together_since (DEFINER): NULL bila tidak berdua (bukan ruang Bersama, bukan dua anggota,
--   ada akun yang sudah dianonimkan, atau ada yang memilih mode Sendiri). Selama masa tenggang hapus akun
--   hasilnya TIDAK berubah, jadi pasangan tidak bisa mengetahui permintaan itu dari layar.
-- Kode galat baru: DK404 agreement_not_found; DK409 agreement_changed; DK422 agreement_shared_only,
-- agreement_not_together, agreement_period, agreement_own_proposal, agreement_immutable;
-- DK400 invalid_argument (parts, note, period). Pesan tanpa nominal, nama, dan catatan.

create table app.space_agreements (
  id           uuid primary key default gen_random_uuid(),
  space_id     uuid not null,
  space_kind   app.space_kind not null default 'shared' check (space_kind = 'shared'),
  label_month  date not null check (extract(day from label_month) = 1 and label_month >= date '2000-01-01'),
  note         text check (char_length(note) between 1 and 200),
  proposed_by  uuid not null references auth."user" (id) on delete restrict,
  proposed_at  timestamptz not null default now(),
  approved_by  uuid references auth."user" (id) on delete restrict,
  approved_at  timestamptz,
  ended_at     timestamptz,
  ended_reason text check (ended_reason in ('replaced', 'superseded')),
  unique (space_id, id),
  foreign key (space_id, space_kind) references app.spaces (id, kind) on delete restrict,
  check ((approved_at is null) = (approved_by is null)),
  check (approved_by is distinct from proposed_by),
  check ((ended_at is null) = (ended_reason is null))
);
create unique index space_agreement_one_open on app.space_agreements (space_id, label_month)
  where approved_at is null and ended_at is null;
create unique index space_agreement_one_agreed on app.space_agreements (space_id, label_month)
  where approved_at is not null and ended_at is null;
create index on app.space_agreements (space_id, space_kind);
create index on app.space_agreements (proposed_by);
create index on app.space_agreements (approved_by);

create table app.space_agreement_parts (
  agreement_id uuid not null,
  space_id     uuid not null,
  user_id      uuid not null references auth."user" (id) on delete restrict,
  amount       bigint check (amount >= 0 and amount <= 10000000000000),
  primary key (agreement_id, user_id),
  foreign key (space_id, agreement_id) references app.space_agreements (space_id, id) on delete restrict
);
create index on app.space_agreement_parts (space_id, agreement_id);
create index on app.space_agreement_parts (user_id);

-- Satu-satunya perubahan yang sah: mengisi persetujuan sekali, atau mengakhiri sekali.
create function private.tg_space_agreement_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.ended_at is not null
     or (old.approved_at is not null and (new.approved_at, new.approved_by)
                                         is distinct from (old.approved_at, old.approved_by))
     or (new.id, new.space_id, new.space_kind, new.label_month, new.note, new.proposed_by, new.proposed_at)
        is distinct from (old.id, old.space_id, old.space_kind, old.label_month, old.note, old.proposed_by,
                          old.proposed_at) then
    raise exception using errcode = 'DK422', message = 'agreement_immutable';
  end if;
  return new;
end $$;
create trigger space_agreement_guard before update on app.space_agreements
  for each row execute function private.tg_space_agreement_guard();

alter table app.space_agreements enable row level security;
alter table app.space_agreements force row level security;
alter table app.space_agreement_parts enable row level security;
alter table app.space_agreement_parts force row level security;
create policy member_read on app.space_agreements for select to dompetku_web, dompetku_api
  using (space_id = any ((select app.my_space_ids())::uuid[]));
create policy member_write on app.space_agreements for all to dompetku_api
  using (space_id = any ((select app.my_space_ids())::uuid[]))
  with check (space_id = any ((select app.my_space_ids())::uuid[]));
create policy member_read on app.space_agreement_parts for select to dompetku_web, dompetku_api
  using (space_id = any ((select app.my_space_ids())::uuid[]));
create policy member_write on app.space_agreement_parts for all to dompetku_api
  using (space_id = any ((select app.my_space_ids())::uuid[]))
  with check (space_id = any ((select app.my_space_ids())::uuid[]));
grant select on app.space_agreements, app.space_agreement_parts to dompetku_web, dompetku_api, dompetku_auditor;
grant insert on app.space_agreements, app.space_agreement_parts to dompetku_api;
grant update (approved_by, approved_at, ended_at, ended_reason) on app.space_agreements to dompetku_api;

-- ===== "Masih berdua?" =====
-- Kembalian = saat anggota terakhir bergabung; NULL = tidak berdua. DEFINER karena baris penutupan akun dan
-- pengaturan pasangan tidak terbaca pemanggil; yang keluar hanya satu waktu.
create function app.review_together_since(p_space_id uuid) returns timestamptz
language sql stable security definer set search_path = '' as $$
  select max(m.joined_at)
    from app.space_members m
    join app.spaces s on s.id = m.space_id and s.kind = 'shared'
   where m.space_id = p_space_id and p_space_id = any (app.my_space_ids())
  having count(*) = 2
     and not exists (select 1 from app.space_members x
                       join app.account_closures c on c.user_id = x.user_id and c.anonymized_at is not null
                      where x.space_id = p_space_id)
     and not exists (select 1 from app.space_members x
                       join app.user_settings u on u.user_id = x.user_id and u.space_mode = 'sendiri'
                      where x.space_id = p_space_id)
$$;
revoke all on function app.review_together_since(uuid) from public;
grant execute on function app.review_together_since(uuid) to dompetku_web, dompetku_api;

-- true hanya bila ruang Bersama berisi dua orang (tidak ada yang terhapus) dan salah satunya masih memakai
-- mode Sendiri: satu-satunya sebab yang dijelaskan di layar. Tidak menyebut siapa.
create function app.review_sendiri_mode(p_space_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
      from app.space_members m
      join app.spaces s on s.id = m.space_id and s.kind = 'shared'
     where m.space_id = p_space_id and p_space_id = any (app.my_space_ids())
    having count(*) = 2
       and not exists (select 1 from app.space_members x
                         join app.account_closures c on c.user_id = x.user_id and c.anonymized_at is not null
                        where x.space_id = p_space_id)
       and exists (select 1 from app.space_members x
                     join app.user_settings u on u.user_id = x.user_id and u.space_mode = 'sendiri'
                    where x.space_id = p_space_id)
  )
$$;
revoke all on function app.review_sendiri_mode(uuid) from public;
grant execute on function app.review_sendiri_mode(uuid) to dompetku_web, dompetku_api;

-- ===== Baca =====
-- Jembatan uang bersama satu periode gajian, plus angka per orang. Pembanding (periode sebelumnya) hanya
-- tanggalnya di sini. Setoran/diambil = api.member_contributions (= Laporan). Kalau setoran masuk ke dompet
-- aset (di luar uang bersama), "lainnya" menguranginya kembali sehingga jumlahnya tetap cocok.
create function api.review_money(p_space_id uuid, p_label_month date) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  v_from  date;
  v_to    date;
  v_pfrom date;
  v_pto   date;
  v       jsonb;
begin
  perform app.assert_member(p_space_id);
  if (select s.kind from app.spaces s where s.id = p_space_id) <> 'shared' then
    raise exception using errcode = 'DK422', message = 'agreement_shared_only';
  end if;
  if p_label_month is null or extract(day from p_label_month) <> 1 then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'period';
  end if;
  select p.starts_on, p.ends_on into v_from, v_to from app.period_of_label(p_space_id, p_label_month) p;
  select p.starts_on, p.ends_on into v_pfrom, v_pto
    from app.period_of_label(p_space_id, (p_label_month - interval '1 month')::date) p;

  with l as (
    select r.*, r.pocket in ('operasional', 'tabungan') as money
      from app.report_lines r
     where r.space_id = p_space_id and r.occurred_on <= v_to
  ), per as (
    select * from l where l.occurred_on >= v_from
  ), t as (
    select coalesce(sum(l.amount) filter (where l.money and l.occurred_on < v_from), 0)::bigint as opening,
           coalesce(sum(l.amount) filter (where l.money), 0)::bigint as closing
      from l
  ), f as (
    select coalesce(sum(per.amount) filter (where per.money and per.report_class = 'income'), 0)::bigint
             as income,
           coalesce(-sum(per.amount) filter (where per.money
                    and per.report_class in ('expense', 'expense_fee')), 0)::bigint as spending,
           coalesce(sum(per.amount) filter (where per.money and per.report_class like 'x\_%'
                    and per.report_class not in ('x_setoran_anggota', 'x_diambil_anggota')), 0)::bigint
             -- setoran/diambil lewat dompet di luar uang bersama sudah ikut angka per orang: dinetralkan.
             - coalesce(sum(per.amount) filter (where not per.money and per.role = 'main'
                    and per.report_class in ('x_setoran_anggota', 'x_diambil_anggota')), 0)::bigint
             as other
      from per
  ), m as (
    select c.user_id, r.display_name, c.setoran, c.diambil,
           coalesce((select sum(s.amount)
                       from app.splits s
                       join app.entries e on e.space_id = s.space_id and e.id = s.expense_entry_id
                      where s.space_id = p_space_id and s.payer_id = c.user_id and s.voided_at is null
                        and e.voided_at is null and e.occurred_on between v_from and v_to), 0)::bigint
             as split_paid
      from api.member_contributions(p_space_id, v_from, v_to) c
      join app.space_roster(p_space_id) r on r.user_id = c.user_id
  )
  select jsonb_build_object(
           'from', v_from, 'to', v_to, 'days', v_to - v_from + 1,
           'prev_from', v_pfrom, 'prev_to', v_pto, 'prev_days', v_pto - v_pfrom + 1,
           'opening', t.opening, 'closing', t.closing, 'income', f.income, 'spending', f.spending,
           'other', f.other,
           'has_activity', exists (select 1 from per where per.entry_kind <> 'opening_balance'),
           'members', (select coalesce(jsonb_agg(jsonb_build_object(
                         'user_id', m.user_id, 'name', m.display_name, 'setoran', m.setoran,
                         'diambil', m.diambil, 'split_paid', m.split_paid) order by m.user_id), '[]'::jsonb)
                         from m))
    into v from t, f;
  return v;
end $$;

-- Perubahan uang bersama (saldo dompet operasional + tabungan) dalam satu rentang tanggal; dipakai Laporan
-- Bersama ("Uang bersama naik/turun"). Rumus sama dengan akhir - awal pada api.review_money.
create function api.shared_money_change(p_space_id uuid, p_from date, p_to date) returns bigint
language plpgsql stable set search_path = '' as $$
begin
  perform app.assert_member(p_space_id);
  if (select s.kind from app.spaces s where s.id = p_space_id) <> 'shared' then
    raise exception using errcode = 'DK422', message = 'agreement_shared_only';
  end if;
  return (select coalesce(sum(r.amount), 0)::bigint from app.report_lines r
           where r.space_id = p_space_id and r.pocket in ('operasional', 'tabungan')
             and r.occurred_on between p_from and p_to);
end $$;

-- Paling banyak 3 kategori induk dengan selisih rupiah terbesar terhadap periode sebelumnya. Kelas =
-- pengeluaran Laporan (patungan ikut; biaya transfer dan tanpa kategori tidak). Sama dengan Tren Laporan:
-- tanpa hasil bila periode pembanding kosong atau memuat catatan tertua ruang (data awal bisa sebagian).
create function api.review_category_changes(p_space_id uuid, p_label_month date)
returns table (root_category_id uuid, name text, amount bigint, previous_amount bigint, delta bigint)
language plpgsql stable set search_path = '' as $$
#variable_conflict use_column
declare
  v_from   date;
  v_to     date;
  v_pfrom  date;
  v_pto    date;
  v_oldest date;
begin
  perform app.assert_member(p_space_id);
  if p_label_month is null or extract(day from p_label_month) <> 1 then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'period';
  end if;
  select p.starts_on, p.ends_on into v_from, v_to from app.period_of_label(p_space_id, p_label_month) p;
  select p.starts_on, p.ends_on into v_pfrom, v_pto
    from app.period_of_label(p_space_id, (p_label_month - interval '1 month')::date) p;
  select min(r.occurred_on) into v_oldest from app.report_lines r where r.space_id = p_space_id;
  if v_oldest is null or v_oldest >= v_pfrom
     or not exists (select 1 from app.report_lines r
                     where r.space_id = p_space_id and r.occurred_on between v_pfrom and v_pto) then
    return;
  end if;
  return query
  with s as (
    select r.root_category_id as root_id,
           coalesce(-sum(r.amount) filter (where r.occurred_on >= v_from), 0)::bigint as cur,
           coalesce(-sum(r.amount) filter (where r.occurred_on < v_from), 0)::bigint as prev
      from app.report_lines r
     where r.space_id = p_space_id and r.occurred_on between v_pfrom and v_to
       and r.report_class = 'expense' and r.root_category_id is not null
     group by r.root_category_id
  )
  select s.root_id, c.name, s.cur, s.prev, s.cur - s.prev
    from s
    join app.categories c on c.space_id = p_space_id and c.id = s.root_id
   where s.cur <> s.prev
   order by abs(s.cur - s.prev) desc, c.name, s.root_id
   limit 3;
end $$;

-- Kesepakatan satu periode: yang berlaku, usulan terbuka, setoran nyata, isi awal formulir, dan sisa bagian
-- PEMANGGIL saja. Boleh mengusulkan hanya untuk periode berjalan dan berikutnya.
create function api.space_agreement(p_space_id uuid, p_label_month date) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  v_uid     uuid := app.current_user_id();
  v_from    date;
  v_to      date;
  v_pfrom   date;
  v_pto     date;
  v_current date;
  v_agreed  app.space_agreements%rowtype;
  v_open    app.space_agreements%rowtype;
  v_base    uuid;
  v_together boolean;
  v         jsonb;
begin
  perform app.assert_member(p_space_id);
  if (select s.kind from app.spaces s where s.id = p_space_id) <> 'shared' then
    raise exception using errcode = 'DK422', message = 'agreement_shared_only';
  end if;
  if p_label_month is null or extract(day from p_label_month) <> 1 then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'period';
  end if;
  select p.starts_on, p.ends_on into v_from, v_to from app.period_of_label(p_space_id, p_label_month) p;
  select p.starts_on, p.ends_on into v_pfrom, v_pto
    from app.period_of_label(p_space_id, (p_label_month - interval '1 month')::date) p;
  select p.label_month into v_current from app.pay_period(p_space_id, app.today()) p;
  select * into v_agreed from app.space_agreements g
   where g.space_id = p_space_id and g.label_month = p_label_month
     and g.approved_at is not null and g.ended_at is null;
  select * into v_open from app.space_agreements g
   where g.space_id = p_space_id and g.label_month = p_label_month
     and g.approved_at is null and g.ended_at is null;
  v_together := app.review_together_since(p_space_id) is not null;
  -- Isi awal formulir: usulan terbuka, kesepakatan periode ini, kesepakatan terakhir sebelumnya, atau
  -- setoran nyata periode sebelumnya (0 = kosong).
  v_base := coalesce(v_open.id, v_agreed.id,
              (select g.id from app.space_agreements g
                where g.space_id = p_space_id and g.label_month < p_label_month
                  and g.approved_at is not null and g.ended_at is null
                order by g.label_month desc limit 1));

  with m as (
    select c.user_id, r.display_name, c.setoran,
           (select p.amount from app.space_agreement_parts p
             where p.agreement_id = v_agreed.id and p.user_id = c.user_id) as agreed,
           (select p.amount from app.space_agreement_parts p
             where p.agreement_id = v_open.id and p.user_id = c.user_id) as proposed,
           case when v_base is not null then
                  (select p.amount from app.space_agreement_parts p
                    where p.agreement_id = v_base and p.user_id = c.user_id)
                else nullif((select q.setoran from api.member_contributions(p_space_id, v_pfrom, v_pto) q
                              where q.user_id = c.user_id), 0)
           end as prefill
      from api.member_contributions(p_space_id, v_from, v_to) c
      join app.space_roster(p_space_id) r on r.user_id = c.user_id
  )
  select jsonb_build_object(
    'label_month', p_label_month, 'from', v_from, 'to', v_to,
    'together', v_together,
    'sendiri_mode', app.review_sendiri_mode(p_space_id),
    'can_propose', v_together and p_label_month between v_current
                   and (v_current + interval '1 month')::date,
    'agreed', case when v_agreed.id is not null then jsonb_build_object(
                'id', v_agreed.id, 'note', v_agreed.note, 'proposed_by', v_agreed.proposed_by,
                'approved_on', (v_agreed.approved_at at time zone 'Asia/Jakarta')::date) end,
    'open', case when v_open.id is not null then jsonb_build_object(
              'id', v_open.id, 'note', v_open.note, 'proposed_by', v_open.proposed_by,
              'mine', v_open.proposed_by = v_uid) end,
    'prefill_note', case when v_open.id is not null then v_open.note else v_agreed.note end,
    'my_remaining', (select greatest(m.agreed - m.setoran, 0) from m where m.user_id = v_uid),
    'members', (select coalesce(jsonb_agg(jsonb_build_object(
                  'user_id', m.user_id, 'name', m.display_name, 'is_me', m.user_id = v_uid,
                  'deposited', m.setoran, 'agreed', m.agreed, 'proposed', m.proposed,
                  'prefill', m.prefill) order by m.user_id), '[]'::jsonb) from m))
    into v;
  return v;
end $$;

-- Ajakan review: hanya penanda dan label periode, tanpa nominal atau catatan.
-- Syarat: berdua; hari ini di 10 hari pertama periode; periode yang baru selesai punya catatan selain saldo
-- awal; kedua orang sudah bergabung sebelum periode itu berakhir; periode berjalan belum punya kesepakatan.
create function api.review_prompt(p_space_id uuid) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  v_since  timestamptz;
  v_today  date := app.today();
  v_cur    record;
  v_label  date;
  v_from   date;
  v_to     date;
begin
  perform app.assert_member(p_space_id);
  v_since := app.review_together_since(p_space_id);
  if v_since is null then
    return jsonb_build_object('ready', false);
  end if;
  select p.starts_on, p.label_month into v_cur from app.pay_period(p_space_id, v_today) p;
  v_label := (v_cur.label_month - interval '1 month')::date;
  select p.starts_on, p.ends_on into v_from, v_to from app.period_of_label(p_space_id, v_label) p;
  if v_today - v_cur.starts_on >= 10
     or (v_since at time zone 'Asia/Jakarta')::date > v_to
     or not exists (select 1 from app.entries e
                     where e.space_id = p_space_id and e.voided_at is null and e.kind <> 'opening_balance'
                       and e.occurred_on between v_from and v_to)
     or exists (select 1 from app.space_agreements g
                 where g.space_id = p_space_id and g.label_month = v_cur.label_month
                   and g.approved_at is not null and g.ended_at is null) then
    return jsonb_build_object('ready', false);
  end if;
  return jsonb_build_object('ready', true, 'label_month', v_label, 'from', v_from, 'to', v_to,
                            'next_label_month', v_cur.label_month);
end $$;

-- ===== Tulis =====
-- Kunci per ruang untuk kedua fungsi tulis: dua usulan atau persetujuan bersamaan berurutan, yang kedua
-- membaca keadaan sesudah yang pertama commit (read committed).
create function private.lock_agreements(p_space_id uuid) returns void
language plpgsql set search_path = '' as $$
begin
  perform app.assert_member(p_space_id);
  if app.review_together_since(p_space_id) is null then
    raise exception using errcode = 'DK422', message = 'agreement_not_together';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('dompetku.agreement:' || p_space_id::text, 0));
end $$;

create function private.check_agreement_period(p_space_id uuid, p_label_month date) returns void
language plpgsql stable set search_path = '' as $$
declare v_current date;
begin
  select p.label_month into v_current from app.pay_period(p_space_id, app.today()) p;
  if p_label_month is null or p_label_month not in (v_current, (v_current + interval '1 month')::date) then
    raise exception using errcode = 'DK422', message = 'agreement_period';
  end if;
end $$;

-- p_parts = [{"user_id": uuid, "amount": int|null}, ...] persis kedua anggota. p_expected_open dan
-- p_expected_agreed = id yang sedang dilihat pemanggil (NULL = tidak ada). Isi yang sama dengan usulan
-- terbuka = tanpa baris baru.
create function api.propose_agreement(p_space_id uuid, p_label_month date, p_parts jsonb, p_note text default null,
                                      p_expected_open uuid default null, p_expected_agreed uuid default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid    uuid := private.require_user();
  v_note   text := nullif(pg_catalog.btrim(p_note), '');
  v_parts  jsonb;
  v_open   app.space_agreements%rowtype;
  v_agreed uuid;
  v_new    uuid;
begin
  perform private.lock_agreements(p_space_id);
  perform private.check_agreement_period(p_space_id, p_label_month);
  if char_length(v_note) > 200 then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'note';
  end if;
  begin
    if p_parts is null or jsonb_typeof(p_parts) <> 'array' or jsonb_array_length(p_parts) <> 2
       or exists (select 1 from jsonb_array_elements(p_parts) x
                   where jsonb_typeof(x.value) <> 'object'
                      or jsonb_typeof(x.value -> 'user_id') is distinct from 'string'
                      or coalesce(jsonb_typeof(x.value -> 'amount'), 'null') not in ('number', 'null')
                      or (x.value ->> 'amount')::numeric <> trunc((x.value ->> 'amount')::numeric)
                      or (x.value ->> 'amount')::numeric not between 0 and 10000000000000) then
      raise exception 'x';
    end if;
    select jsonb_agg(jsonb_build_object('user_id', q.uid, 'amount', q.amt) order by q.uid) into v_parts
      from (select (x.value ->> 'user_id')::uuid as uid, (x.value ->> 'amount')::bigint as amt
              from jsonb_array_elements(p_parts) x) q;
    if (v_parts -> 0 ->> 'user_id') = (v_parts -> 1 ->> 'user_id')
       or exists (select 1 from jsonb_array_elements(v_parts) x
                   where not exists (select 1 from app.space_members m
                                      where m.space_id = p_space_id
                                        and m.user_id = (x.value ->> 'user_id')::uuid)) then
      raise exception 'x';
    end if;
  exception when others then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'parts';
  end;
  select * into v_open from app.space_agreements g
   where g.space_id = p_space_id and g.label_month = p_label_month
     and g.approved_at is null and g.ended_at is null;
  select g.id into v_agreed from app.space_agreements g
   where g.space_id = p_space_id and g.label_month = p_label_month
     and g.approved_at is not null and g.ended_at is null;
  if v_open.id is distinct from p_expected_open or v_agreed is distinct from p_expected_agreed then
    raise exception using errcode = 'DK409', message = 'agreement_changed';
  end if;
  if v_open.id is not null then
    if v_open.note is not distinct from v_note
       and (select jsonb_agg(jsonb_build_object('user_id', p.user_id, 'amount', p.amount) order by p.user_id)
              from app.space_agreement_parts p where p.agreement_id = v_open.id) = v_parts then
      return jsonb_build_object('agreement_id', v_open.id, 'changed', false);
    end if;
    update app.space_agreements set ended_at = app.now(), ended_reason = 'replaced' where id = v_open.id;
  end if;
  insert into app.space_agreements (space_id, label_month, note, proposed_by, proposed_at)
  values (p_space_id, p_label_month, v_note, v_uid, app.now())
  returning id into v_new;
  insert into app.space_agreement_parts (agreement_id, space_id, user_id, amount)
  select v_new, p_space_id, (x.value ->> 'user_id')::uuid, (x.value ->> 'amount')::bigint
    from jsonb_array_elements(v_parts) x;
  return jsonb_build_object('agreement_id', v_new, 'changed', true);
end $$;

-- Id usulan = versi yang dilihat: usulan yang sudah diganti = DK409. Menyetujui ulang = tanpa efek.
create function api.approve_agreement(p_agreement_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_user();
  v_g   app.space_agreements%rowtype;
begin
  -- RLS: baris ruang lain tidak terlihat, jadi sama dengan tidak ada.
  select * into v_g from app.space_agreements g where g.id = p_agreement_id;
  if v_g.id is null then
    raise exception using errcode = 'DK404', message = 'agreement_not_found';
  end if;
  perform private.lock_agreements(v_g.space_id);
  select * into v_g from app.space_agreements g where g.id = p_agreement_id;
  if v_g.ended_at is not null then
    raise exception using errcode = 'DK409', message = 'agreement_changed';
  end if;
  if v_g.proposed_by = v_uid then
    raise exception using errcode = 'DK422', message = 'agreement_own_proposal';
  end if;
  if v_g.approved_at is not null then
    return jsonb_build_object('agreement_id', v_g.id, 'changed', false);
  end if;
  perform private.check_agreement_period(v_g.space_id, v_g.label_month);
  update app.space_agreements set ended_at = app.now(), ended_reason = 'superseded'
   where space_id = v_g.space_id and label_month = v_g.label_month
     and approved_at is not null and ended_at is null;
  update app.space_agreements set approved_by = v_uid, approved_at = app.now() where id = v_g.id;
  return jsonb_build_object('agreement_id', v_g.id, 'changed', true);
end $$;

grant execute on function private.lock_agreements(uuid), private.check_agreement_period(uuid, date)
  to dompetku_api;

-- ===== Hapus akun tuntas: kedua tabel ikut dibersihkan (salinan 0169) =====
create or replace function private.purge_space_rows(p_space_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform pg_catalog.set_config('dompetku.purge', 'on', true);
  insert into private.split_ctx values (pg_catalog.pg_current_xact_id()) on conflict do nothing;
  insert into private.stock_ctx values (pg_catalog.pg_current_xact_id()) on conflict do nothing;

  delete from app.split_shares  where space_id = p_space_id;
  delete from app.settlements   where space_id = p_space_id;
  delete from app.splits        where space_id = p_space_id;
  delete from app.reminder_deliveries where space_id = p_space_id;
  -- 0169: jejak kelompok impor dihapus sebelum app.entries (FK entry_id dan opening_entry_id restrict).
  delete from app.import_batch_items where space_id = p_space_id;
  delete from app.import_batches where space_id = p_space_id;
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
  delete from app.space_agreement_parts where space_id = p_space_id;
  delete from app.space_agreements      where space_id = p_space_id;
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

-- ===== Cek data harian: salinan 0167 + DQ25 =====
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
  union all
  -- DQ25 (0170) kesepakatan setoran: tepat dua bagian, keduanya anggota ruang itu.
  select 'DQ25', 'error', count(*)::int from app.space_agreements g
   where (select count(*) from app.space_agreement_parts p where p.agreement_id = g.id) <> 2
      or exists (select 1 from app.space_agreement_parts p
                  where p.agreement_id = g.id
                    and not exists (select 1 from app.space_members m
                                     where m.space_id = g.space_id and m.user_id = p.user_id))
$$;

select private.own_api_functions();

-- migrate:down
-- Hanya lokal/CI (BSD §12: maju-saja di produksi). Ditolak bila app.settings env = 'prod'.
do $$
begin
  if (select s.value from app.settings s where s.key = 'env') = 'prod' then
    raise exception using errcode = 'DK500', message = 'migrate_down_blocked_prod';
  end if;
end $$;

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

create or replace function private.purge_space_rows(p_space_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform pg_catalog.set_config('dompetku.purge', 'on', true);
  insert into private.split_ctx values (pg_catalog.pg_current_xact_id()) on conflict do nothing;
  insert into private.stock_ctx values (pg_catalog.pg_current_xact_id()) on conflict do nothing;

  delete from app.split_shares  where space_id = p_space_id;
  delete from app.settlements   where space_id = p_space_id;
  delete from app.splits        where space_id = p_space_id;
  delete from app.reminder_deliveries where space_id = p_space_id;
  -- 0169: jejak kelompok impor dihapus sebelum app.entries (FK entry_id dan opening_entry_id restrict).
  delete from app.import_batch_items where space_id = p_space_id;
  delete from app.import_batches where space_id = p_space_id;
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

drop function api.approve_agreement(uuid);
drop function api.propose_agreement(uuid, date, jsonb, text, uuid, uuid);
drop function private.check_agreement_period(uuid, date);
drop function private.lock_agreements(uuid);
drop function api.review_prompt(uuid);
drop function api.space_agreement(uuid, date);
drop function api.review_category_changes(uuid, date);
drop function api.review_money(uuid, date);
drop function api.shared_money_change(uuid, date, date);
drop function app.review_sendiri_mode(uuid);
drop function app.review_together_since(uuid);
drop table app.space_agreement_parts;
drop table app.space_agreements;
drop function private.tg_space_agreement_guard();
