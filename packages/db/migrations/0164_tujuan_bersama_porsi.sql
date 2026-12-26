-- migrate:up
-- Tujuan Bersama: porsi setoran per orang (PR 1 dari 4, hanya database; desain disetujui pemilik 2026-12-25).
-- Expand-only: dua tabel baru, enam fungsi baru, tiga fungsi diganti (api.update_goal tambah satu parameter
-- dengan nilai bawaan, jobs.purge_closed_accounts, private.dq_run). Tidak menyentuh, mengunci, atau mengubah
-- baris yang sudah ada; tidak ada isi ulang data.
--
-- - app.goal_share_plans: satu baris per VERSI porsi (ruang Bersama, tujuan, tanggal mulai, siapa dan kapan
--   mengatur, kapan/mengapa berakhir). Indeks unik parsial = satu porsi aktif per tujuan. Versi lama tidak
--   ditimpa: ubah porsi = versi lama diberi ended_at/'replaced', baris baru dimasukkan. Satu-satunya UPDATE yang
--   diizinkan adalah mengisi ended_* sekali (hak kolom + trigger private.tg_goal_share_guard).
-- - app.goal_share_parts: persen bulat 0..100 per orang per versi, tanpa UPDATE/DELETE.
-- - Dua tabel: RLS ENABLE + FORCE per ruang (pola app.goals); web/api/auditor SELECT, tulis hanya lewat api.*.
-- - SATU rumus: app.goal_share_calc (INVOKER, STABLE). Setoran bersih seseorang = Σ kaki utama entri
--   space_transfer hidup di dompet tujuan yang DICATAT orang itu (created_by kaki Bersama; kaki Pribadi pasangannya
--   ada di ruang yang sama dengan pencatat) sejak tanggal mulai (occurred_on >= mulai); masuk = +, ambil kembali = -.
--   Entri batal tidak dihitung; kaki biaya (fee) tidak dihitung; uang dari Kas Rumah (transfer satu ruang)
--   bukan space_transfer jadi tidak atas nama siapa pun. Tidak dipotong ke 0: setoran bersih boleh negatif
--   (ambil lebih banyak daripada setor), supaya uang bersama + Σ setoran bersih = saldo SELALU berlaku.
--   Uang bersama = saldo - Σ setoran bersih. Dibagi = maks(target - uang bersama, 0); porsi rupiah = persen x
--   dibagi / 100 (dibulatkan ke bawah), sisa pembulatan masuk ke anggota ber-role 'owner' ruang. Setoran lebih =
--   maks(setoran bersih - porsi, 0); sisa porsi = maks(porsi - setoran bersih, 0); porsi pasangan tidak berubah.
-- - app.goal_share_view = calc + kolom tampilan. Kebutuhan bulan ini = min(ceil(maks(porsi SEKARANG - setoran bersih
--   orang itu sebelum awal periode gajian berjalan, 0) / periods_left), maks(target - saldo, 0) + maks(setoran bersih
--   periode ini, 0)); periods_left = app.goal_progress.periods_left (sama dengan Rencana). Setoran periode ini dan
--   sisa bulan ini (maks(kebutuhan - setoran periode ini, 0)) ikut. Semua angka bulanan hanya terisi untuk p_viewer
--   (pemanggil); baris pasangan NULL dari server. Tanpa tanggal target atau tanggal lewat = kebutuhan dan sisa NULL.
--   total_in / total_out = setor / diambil terpisah (total_in - total_out = net_deposit). Awal dan akhir periode
--   gajian berjalan ikut sebagai kolom.
-- - api.goal_shares(ruang), api.preview_goal_shares(tujuan, bagian, mulai) = tampilan di atas (preview memakai
--   fungsi yang sama dan tidak menulis), api.set_goal_shares(tujuan, bagian, versi_dilihat, mulai) menyimpan
--   versi baru, api.stop_goal_shares(tujuan, versi_dilihat) menghentikan. Bagian = jsonb
--   [{"user_id": uuid, "percent": int}, ...] persis dua orang = dua anggota ruang, total 100. Tanggal mulai:
--   'goal' (hari tujuan dibuat, WIB) atau 'today'; hanya dipakai untuk porsi pertama, versi berikutnya mewarisi
--   tanggal mulai sebelumnya (setoran tidak dihitung ulang dari nol saat porsi diubah).
-- - Versi dilihat (p_expected_plan) harus sama dengan versi aktif sekarang (NULL = belum ada porsi); beda =
--   DK409 goal_shares_changed, tanpa efek (dua orang menyimpan bersamaan: yang kedua ditolak).
-- - app.goals.version int not null default 1 (kolom baru di tabel yang sudah ada: ADD COLUMN dengan nilai bawaan
--   konstan = tanpa tulis ulang tabel di PG 11+, kunci ACCESS EXCLUSIVE sesaat; baris lama terbaca 1) + trigger BEFORE
--   UPDATE private.tg_goal_version yang menaikkan versi di setiap UPDATE (update/complete/archive/restore_goal),
--   tanpa mengganti fungsi tersebut. Web membaca langsung `select version from app.goals` (grant SELECT tabel sudah
--   mencakup kolom baru), api.list_goals TIDAK diubah, tanpa migrasi lagi.
-- - api.update_goal: parameter ke-5 p_share_version uuid dan ke-6 p_goal_version int, keduanya default null
--   (null = tanpa cek; p_goal_version beda = DK409 goal_changed). Fungsi 4-argumen DIHAPUS
--   dulu lalu fungsi 5-argumen dibuat, jadi hanya ada SATU api.update_goal (tanpa overload ambigu); panggilan lama
--   dengan empat argumen tetap jalan lewat nilai bawaan. EXECUTE web oleh private.own_api_functions seperti sebelumnya.
-- - api.list_goals TIDAK diubah (web lama membaca kolomnya menurut urutan).
-- - jobs.purge_closed_accounts: porsi aktif yang memuat orang yang akunnya benar-benar dihapus diakhiri
--   ('account_closed'); masa tenggang 30 hari tidak mengubah apa pun (job hanya jalan sesudah tenggang).
-- - private.dq_run: salinan 0158 + DQ22 (error): porsi aktif harus tepat dua bagian, total 100, orangnya anggota ruang.
-- Kode galat baru: DK404 goal_not_found (tidak terlihat); DK422 goal_not_shared, goal_not_active,
-- share_members_invalid, goal_share_immutable; DK409 goal_shares_changed, goal_changed; DK400 invalid_argument (parts, start).
-- Pesan/detail tanpa nominal dan nama.

alter table app.goals add column version int not null default 1;
create function private.tg_goal_version() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.version := old.version + 1;
  return new;
end $$;
create trigger goal_version before update on app.goals
  for each row execute function private.tg_goal_version();

create table app.goal_share_plans (
  id           uuid primary key default gen_random_uuid(),
  space_id     uuid not null,
  space_kind   app.space_kind not null default 'shared' check (space_kind = 'shared'),
  goal_id      uuid not null,
  starts_on    date not null check (starts_on >= date '2000-01-01'),
  set_by       uuid not null references auth."user" (id) on delete restrict,
  set_at       timestamptz not null default now(),
  ended_at     timestamptz,
  ended_by     uuid references auth."user" (id) on delete restrict,
  ended_reason text check (ended_reason in ('replaced', 'stopped', 'account_closed')),
  unique (space_id, id),
  foreign key (space_id, space_kind) references app.spaces (id, kind) on delete restrict,
  foreign key (space_id, goal_id) references app.goals (space_id, id) on delete restrict,
  check ((ended_at is null) = (ended_reason is null))
);
create unique index goal_share_one_active on app.goal_share_plans (goal_id) where ended_at is null;
create index on app.goal_share_plans (space_id, goal_id, set_at);
create index on app.goal_share_plans (space_id, space_kind);
create index on app.goal_share_plans (set_by);
create index on app.goal_share_plans (ended_by);

create table app.goal_share_parts (
  plan_id  uuid not null,
  space_id uuid not null,
  user_id  uuid not null references auth."user" (id) on delete restrict,
  percent  smallint not null check (percent between 0 and 100),
  primary key (plan_id, user_id),
  foreign key (space_id, plan_id) references app.goal_share_plans (space_id, id) on delete restrict
);
create index on app.goal_share_parts (space_id, plan_id);
create index on app.goal_share_parts (user_id);

-- Versi yang sudah berakhir tidak berubah lagi; isi lain (tujuan, ruang, mulai, pengatur) tidak pernah berubah.
create function private.tg_goal_share_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.ended_at is not null
     or (new.id, new.space_id, new.space_kind, new.goal_id, new.starts_on, new.set_by, new.set_at)
        is distinct from (old.id, old.space_id, old.space_kind, old.goal_id, old.starts_on, old.set_by, old.set_at) then
    raise exception using errcode = 'DK422', message = 'goal_share_immutable';
  end if;
  return new;
end $$;
create trigger goal_share_guard before update on app.goal_share_plans
  for each row execute function private.tg_goal_share_guard();

alter table app.goal_share_plans enable row level security;
alter table app.goal_share_plans force row level security;
alter table app.goal_share_parts enable row level security;
alter table app.goal_share_parts force row level security;
create policy member_read on app.goal_share_plans for select to dompetku_web, dompetku_api
  using (space_id = any ((select app.my_space_ids())::uuid[]));
create policy member_write on app.goal_share_plans for all to dompetku_api
  using (space_id = any ((select app.my_space_ids())::uuid[]))
  with check (space_id = any ((select app.my_space_ids())::uuid[]));
create policy member_read on app.goal_share_parts for select to dompetku_web, dompetku_api
  using (space_id = any ((select app.my_space_ids())::uuid[]));
create policy member_write on app.goal_share_parts for all to dompetku_api
  using (space_id = any ((select app.my_space_ids())::uuid[]))
  with check (space_id = any ((select app.my_space_ids())::uuid[]));
grant select on app.goal_share_plans, app.goal_share_parts to dompetku_web, dompetku_api, dompetku_auditor;
grant insert on app.goal_share_plans, app.goal_share_parts to dompetku_api;
grant update (ended_at, ended_by, ended_reason) on app.goal_share_plans to dompetku_api;

-- ===== Rumus tunggal =====
create function app.goal_share_calc(p_goal_id uuid, p_starts_on date, p_parts jsonb, p_before date default null)
returns table (user_id uuid, percent int, is_owner boolean, net_deposit bigint, total_in bigint,
               total_out bigint, share_amount bigint, shared_money bigint, balance bigint, target_amount bigint)
language sql stable set search_path = '' as $$
  with g as (
    select g.space_id, g.account_id, g.target_amount from app.goals g where g.id = p_goal_id
  ), pr as (
    select (x.value ->> 'user_id')::uuid as uid, (x.value ->> 'percent')::int as pct
      from jsonb_array_elements(p_parts) x
  ), bal as (
    select coalesce(sum(l.amount), 0)::bigint as v
      from g
      join app.entry_lines l on l.account_id = g.account_id
      join app.entries e on e.id = l.entry_id
     where e.voided_at is null and (p_before is null or e.occurred_on < p_before)
  ), net as (
    select pr.uid, pr.pct, t.n, t.n_in, t.n_out
      from pr
     cross join lateral (
       select coalesce(sum(l.amount), 0)::bigint as n,
              coalesce(sum(l.amount) filter (where l.amount > 0), 0)::bigint as n_in,
              coalesce(-sum(l.amount) filter (where l.amount < 0), 0)::bigint as n_out
         from g
         join app.entry_lines l on l.account_id = g.account_id and l.role = 'main'
         join app.entries e on e.id = l.entry_id
        where e.kind = 'space_transfer' and e.voided_at is null and e.created_by = pr.uid
          and e.occurred_on >= p_starts_on and (p_before is null or e.occurred_on < p_before)) t
  ), tot as (
    select bal.v as balance, bal.v - coalesce((select sum(net.n) from net), 0)::bigint as shared,
           g.target_amount
      from bal, g
  ), own as (
    select coalesce(
             (select m.user_id from app.space_members m, g
               where m.space_id = g.space_id and m.role = 'owner' and m.user_id in (select pr.uid from pr)
               order by m.joined_at, m.user_id limit 1),
             (select pr.uid from pr order by pr.uid limit 1)) as uid
  ), r as (
    select greatest(tot.target_amount - tot.shared, 0)::bigint as v from tot
  )
  select net.uid, net.pct, net.uid = own.uid, net.n, net.n_in, net.n_out,
         net.pct * r.v / 100
           + case when net.uid = own.uid then r.v - (select sum(n2.pct * r.v / 100) from net n2) else 0 end,
         tot.shared, tot.balance, tot.target_amount
    from net, tot, own, r
$$;

-- Tampilan: calc + sisa, lebih, dan angka bulan ini (hanya untuk p_viewer; baris pasangan NULL dari server).
-- Kebutuhan bulan ini = min(ceil(maks(porsi SEKARANG - setoran bersih orang itu sebelum awal periode gajian, 0)
-- / periods_left), maks(target - saldo, 0) + maks(setoran bersih orang itu di periode ini, 0)): setoran sendiri
-- tidak mengecilkan kebutuhan bulan itu, permintaan tidak pernah melebihi sisa tujuan. Sisa bulan ini =
-- maks(kebutuhan - setoran bersih periode ini, 0). Tanpa tanggal target (atau tanggal lewat): kebutuhan dan sisa NULL.
create function app.goal_share_view(p_goal_id uuid, p_starts_on date, p_parts jsonb, p_viewer uuid)
returns table (user_id uuid, percent int, is_owner boolean, net_deposit bigint, total_in bigint, total_out bigint,
               share_amount bigint, remaining_share bigint, over_amount bigint,
               need_this_month bigint, period_net bigint, period_remaining bigint,
               shared_money bigint, balance bigint, target_amount bigint,
               period_starts_on date, period_ends_on date)
language sql stable set search_path = '' as $$
  with per as (
    select pp.starts_on as ps, pp.ends_on as pe,
           (select gp.periods_left from app.goal_progress gp where gp.goal_id = p_goal_id) as n_periods
      from app.goals g, lateral app.pay_period(g.space_id, app.today()) pp
     where g.id = p_goal_id
  ), calc as (
    select c.*, s.net_deposit as net_before, per.ps, per.pe, per.n_periods
      from per
     cross join lateral app.goal_share_calc(p_goal_id, p_starts_on, p_parts, null) c
      join lateral app.goal_share_calc(p_goal_id, p_starts_on, p_parts, per.ps) s on s.user_id = c.user_id
  ), need as (
    select calc.*,
           (calc.net_deposit - calc.net_before) as pnet,
           case when calc.n_periods > 0 then
             least((greatest(calc.share_amount - calc.net_before, 0) + calc.n_periods - 1) / calc.n_periods,
                   greatest(calc.target_amount - calc.balance, 0)
                   + greatest(calc.net_deposit - calc.net_before, 0))
           end as need
      from calc
  )
  select n.user_id, n.percent, n.is_owner, n.net_deposit, n.total_in, n.total_out, n.share_amount,
         greatest(n.share_amount - n.net_deposit, 0)::bigint,
         greatest(n.net_deposit - n.share_amount, 0)::bigint,
         case when n.user_id = p_viewer then n.need end::bigint,
         case when n.user_id = p_viewer then n.pnet end::bigint,
         case when n.user_id = p_viewer and n.need is not null then greatest(n.need - n.pnet, 0) end::bigint,
         n.shared_money, n.balance, n.target_amount, n.ps, n.pe
    from need n
   order by n.user_id
$$;

-- Tanggal mulai: 'goal' = hari tujuan dibuat (WIB), 'today' = hari ini.
create function app.goal_share_start(p_created timestamptz, p_start text) returns date
language plpgsql stable set search_path = '' as $$
begin
  if p_start = 'goal' then
    return (p_created at time zone 'Asia/Jakarta')::date;
  elsif p_start = 'today' then
    return app.today();
  end if;
  raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'start';
end $$;

-- Bagian: tepat dua orang berbeda, persen bulat 0..100, total 100, keduanya anggota ruang yang hanya berisi
-- dua anggota. Kembalian dinormalkan dan terurut menurut user_id (dibandingkan sebagai jsonb).
create function app.goal_share_parts_check(p_space_id uuid, p_parts jsonb) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  v_ids uuid[];
  v_out jsonb;
  v_n   int;
begin
  begin
    if p_parts is null or jsonb_typeof(p_parts) <> 'array' or jsonb_array_length(p_parts) <> 2 then
      raise exception 'x';
    end if;
    if exists (select 1 from jsonb_array_elements(p_parts) x
                where jsonb_typeof(x.value) <> 'object'
                   or jsonb_typeof(x.value -> 'percent') <> 'number'
                   or jsonb_typeof(x.value -> 'user_id') <> 'string'
                   or (x.value ->> 'percent')::numeric <> trunc((x.value ->> 'percent')::numeric)
                   or (x.value ->> 'percent')::numeric not between 0 and 100) then
      raise exception 'x';
    end if;
    select jsonb_agg(jsonb_build_object('user_id', q.uid, 'percent', q.pct) order by q.uid),
           array_agg(q.uid order by q.uid), sum(q.pct)::int
      into v_out, v_ids, v_n
      from (select (x.value ->> 'user_id')::uuid as uid, (x.value ->> 'percent')::int as pct
              from jsonb_array_elements(p_parts) x) q;
    if v_ids[1] = v_ids[2] or v_n <> 100 then
      raise exception 'x';
    end if;
  exception when others then
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'parts';
  end;
  if (select count(*) from app.space_members m where m.space_id = p_space_id) <> 2
     or exists (select 1 from unnest(v_ids) u
                 where not exists (select 1 from app.space_members m
                                    where m.space_id = p_space_id and m.user_id = u)) then
    raise exception using errcode = 'DK422', message = 'share_members_invalid';
  end if;
  return v_out;
end $$;

grant execute on function app.goal_share_calc(uuid, date, jsonb, date),
  app.goal_share_view(uuid, date, jsonb, uuid), app.goal_share_start(timestamptz, text),
  app.goal_share_parts_check(uuid, jsonb) to dompetku_web, dompetku_api;

-- ===== API =====
create function api.goal_shares(p_space_id uuid)
returns table (goal_id uuid, plan_id uuid, version_no int, set_by uuid, set_at timestamptz, starts_on date,
               user_id uuid, display_name text, initial text, percent int, is_owner boolean,
               net_deposit bigint, total_in bigint, total_out bigint, share_amount bigint,
               remaining_share bigint, over_amount bigint, need_this_month bigint, period_net bigint,
               period_remaining bigint, shared_money bigint, balance bigint, target_amount bigint,
               period_starts_on date, period_ends_on date)
language plpgsql stable set search_path = '' as $$
#variable_conflict use_column
begin
  perform app.assert_member(p_space_id);
  return query
  select pl.goal_id, pl.id,
         (select count(*) from app.goal_share_plans p2 where p2.goal_id = pl.goal_id)::int,
         pl.set_by, pl.set_at, pl.starts_on,
         v.user_id, r.display_name, r.initial, v.percent, v.is_owner,
         v.net_deposit, v.total_in, v.total_out, v.share_amount, v.remaining_share, v.over_amount,
         v.need_this_month, v.period_net, v.period_remaining, v.shared_money, v.balance, v.target_amount,
         v.period_starts_on, v.period_ends_on
    from app.goal_share_plans pl
    join app.goals g on g.id = pl.goal_id and g.status = 'active'
   cross join lateral app.goal_share_view(
           pl.goal_id, pl.starts_on,
           (select jsonb_agg(jsonb_build_object('user_id', p.user_id, 'percent', p.percent) order by p.user_id)
              from app.goal_share_parts p where p.plan_id = pl.id),
           app.current_user_id()) v
    left join app.space_roster(p_space_id) r on r.user_id = v.user_id
   where pl.space_id = p_space_id and pl.ended_at is null
   order by pl.goal_id, v.user_id;
end $$;

create function api.preview_goal_shares(p_goal_id uuid, p_parts jsonb, p_start text default 'goal')
returns table (user_id uuid, percent int, is_owner boolean, net_deposit bigint, total_in bigint,
               total_out bigint, share_amount bigint, remaining_share bigint, over_amount bigint,
               need_this_month bigint, period_net bigint, period_remaining bigint,
               shared_money bigint, balance bigint, target_amount bigint,
               period_starts_on date, period_ends_on date, starts_on date)
language plpgsql stable set search_path = '' as $$
#variable_conflict use_column
declare
  v_g     app.goals%rowtype;
  v_parts jsonb;
  v_start date;
  v_cur   app.goal_share_plans%rowtype;
begin
  select * into v_g from app.goals g where g.id = p_goal_id;
  if v_g.id is null then
    raise exception using errcode = 'DK404', message = 'goal_not_found';
  end if;
  perform app.assert_member(v_g.space_id);
  if v_g.space_kind <> 'shared' then
    raise exception using errcode = 'DK422', message = 'goal_not_shared';
  end if;
  if v_g.status <> 'active' then
    raise exception using errcode = 'DK422', message = 'goal_not_active';
  end if;
  v_parts := app.goal_share_parts_check(v_g.space_id, p_parts);
  select * into v_cur from app.goal_share_plans pl where pl.goal_id = v_g.id and pl.ended_at is null;
  v_start := coalesce(v_cur.starts_on, app.goal_share_start(v_g.created_at, p_start));
  return query
  select v.user_id, v.percent, v.is_owner, v.net_deposit, v.total_in, v.total_out, v.share_amount,
         v.remaining_share, v.over_amount, v.need_this_month, v.period_net, v.period_remaining,
         v.shared_money, v.balance, v.target_amount, v.period_starts_on, v.period_ends_on, v_start
    from app.goal_share_view(v_g.id, v_start, v_parts, app.current_user_id()) v;
end $$;

create function api.set_goal_shares(p_goal_id uuid, p_parts jsonb, p_expected_plan uuid default null,
                                    p_start text default 'goal')
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid   uuid := private.require_user();
  v_g     app.goals%rowtype;
  v_parts jsonb;
  v_cur   app.goal_share_plans%rowtype;
  v_start date;
  v_new   uuid;
begin
  v_g := private.lock_goal(p_goal_id);
  if v_g.space_kind <> 'shared' then
    raise exception using errcode = 'DK422', message = 'goal_not_shared';
  end if;
  if v_g.status <> 'active' then
    raise exception using errcode = 'DK422', message = 'goal_not_active';
  end if;
  v_parts := app.goal_share_parts_check(v_g.space_id, p_parts);
  v_start := app.goal_share_start(v_g.created_at, p_start);
  select * into v_cur from app.goal_share_plans pl where pl.goal_id = v_g.id and pl.ended_at is null
    for no key update;
  if v_cur.id is distinct from p_expected_plan then
    raise exception using errcode = 'DK409', message = 'goal_shares_changed';
  end if;
  if v_cur.id is not null then
    if (select jsonb_agg(jsonb_build_object('user_id', p.user_id, 'percent', p.percent) order by p.user_id)
          from app.goal_share_parts p where p.plan_id = v_cur.id) = v_parts then
      return jsonb_build_object('goal_id', v_g.id, 'plan_id', v_cur.id, 'changed', false);
    end if;
    update app.goal_share_plans set ended_at = app.now(), ended_by = v_uid, ended_reason = 'replaced'
     where id = v_cur.id;
    v_start := v_cur.starts_on;
  end if;
  insert into app.goal_share_plans (space_id, space_kind, goal_id, starts_on, set_by, set_at)
  values (v_g.space_id, v_g.space_kind, v_g.id, v_start, v_uid, app.now())
  returning id into v_new;
  insert into app.goal_share_parts (plan_id, space_id, user_id, percent)
  select v_new, v_g.space_id, (x.value ->> 'user_id')::uuid, (x.value ->> 'percent')::int
    from jsonb_array_elements(v_parts) x;
  return jsonb_build_object('goal_id', v_g.id, 'plan_id', v_new, 'changed', true);
end $$;

create function api.stop_goal_shares(p_goal_id uuid, p_expected_plan uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_user();
  v_g   app.goals%rowtype;
  v_cur app.goal_share_plans%rowtype;
begin
  v_g := private.lock_goal(p_goal_id);
  select * into v_cur from app.goal_share_plans pl where pl.goal_id = v_g.id and pl.ended_at is null
    for no key update;
  if v_cur.id is null then
    return jsonb_build_object('goal_id', v_g.id, 'stopped', false);
  end if;
  if v_cur.id is distinct from p_expected_plan then
    raise exception using errcode = 'DK409', message = 'goal_shares_changed';
  end if;
  update app.goal_share_plans set ended_at = app.now(), ended_by = v_uid, ended_reason = 'stopped'
   where id = v_cur.id;
  return jsonb_build_object('goal_id', v_g.id, 'stopped', true);
end $$;

-- ===== update_goal: satu fungsi saja (hapus yang lama, buat yang baru dengan parameter bernilai bawaan) =====
drop function api.update_goal(uuid, text, bigint, date);

create function api.update_goal(p_goal_id uuid, p_name text, p_target_amount bigint, p_target_on date,
                                p_share_version uuid default null, p_goal_version int default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid  uuid := private.require_user();
  v_name text := private.check_goal(p_name, p_target_amount);
  v_g    app.goals%rowtype;
begin
  if p_target_on > date '2100-12-31' then  -- = CHECK app.goals (0137)
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'target_on';
  end if;
  v_g := private.lock_goal(p_goal_id);
  -- 0164: penanda versi porsi opsional (null = tanpa cek, jalur web lama). Dikirim klien yang baru saja
  -- menampilkan porsi; berbeda dari porsi aktif sekarang = DK409 goal_shares_changed, tanpa efek.
  -- Penanda versi TUJUAN (kolom app.goals.version, naik tiap UPDATE baris tujuan lewat trigger): berbeda dari
  -- versi yang dilihat klien = DK409 goal_changed, tanpa efek (pasangan mengubah nama/target/tanggal lebih dulu).
  -- Berlaku juga untuk tujuan tanpa porsi. NULL = tanpa cek.
  if p_goal_version is not null and p_goal_version is distinct from v_g.version then
    raise exception using errcode = 'DK409', message = 'goal_changed';
  end if;
  if p_share_version is not null and p_share_version is distinct from
     (select pl.id from app.goal_share_plans pl where pl.goal_id = v_g.id and pl.ended_at is null) then
    raise exception using errcode = 'DK409', message = 'goal_shares_changed';
  end if;
  if v_g.status <> 'active' then
    raise exception using errcode = 'DK422', message = 'goal_not_active';
  end if;
  if p_target_on is distinct from v_g.target_on and p_target_on < app.today() then
    raise exception using errcode = 'DK422', message = 'goal_target_past', detail = 'target_on';
  end if;
  update app.goals set name = v_name, target_amount = p_target_amount, target_on = p_target_on,
                       updated_by = v_uid, updated_at = app.now()
   where id = v_g.id;
  return jsonb_build_object('goal_id', v_g.id, 'status', 'active');
end $$;

-- ===== Purge akun: akhiri porsi =====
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

-- ===== Cek kualitas data: DQ22 =====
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

drop function api.update_goal(uuid, text, bigint, date, uuid, int);
create function api.update_goal(p_goal_id uuid, p_name text, p_target_amount bigint, p_target_on date)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid  uuid := private.require_user();
  v_name text := private.check_goal(p_name, p_target_amount);
  v_g    app.goals%rowtype;
begin
  if p_target_on > date '2100-12-31' then  -- = CHECK app.goals (0137)
    raise exception using errcode = 'DK400', message = 'invalid_argument', detail = 'target_on';
  end if;
  v_g := private.lock_goal(p_goal_id);
  if v_g.status <> 'active' then
    raise exception using errcode = 'DK422', message = 'goal_not_active';
  end if;
  if p_target_on is distinct from v_g.target_on and p_target_on < app.today() then
    raise exception using errcode = 'DK422', message = 'goal_target_past', detail = 'target_on';
  end if;
  update app.goals set name = v_name, target_amount = p_target_amount, target_on = p_target_on,
                       updated_by = v_uid, updated_at = app.now()
   where id = v_g.id;
  return jsonb_build_object('goal_id', v_g.id, 'status', 'active');
end $$;

drop function api.stop_goal_shares(uuid, uuid);
drop function api.set_goal_shares(uuid, jsonb, uuid, text);
drop function api.preview_goal_shares(uuid, jsonb, text);
drop function api.goal_shares(uuid);
drop function app.goal_share_parts_check(uuid, jsonb);
drop function app.goal_share_start(timestamptz, text);
drop function app.goal_share_view(uuid, date, jsonb, uuid);
drop function app.goal_share_calc(uuid, date, jsonb, date);
drop table app.goal_share_parts;
drop table app.goal_share_plans;
drop trigger goal_version on app.goals;
drop function private.tg_goal_version();
alter table app.goals drop column version;
drop function private.tg_goal_share_guard();

select private.own_api_functions();
