import 'server-only';
import { createHash } from 'node:crypto';
import type pg from 'pg';
import { z } from 'zod';
import { parseNominal } from '@dompetku/domain';
import { NEAR_PCT } from '@/features/rencana/copy';
import type {
  BudgetComparisonVM,
  BudgetInsightSnapshotVM,
  BudgetSimulationOutcomeVM,
  BudgetSimulationResultVM,
} from '@/features/rencana/types';
import { periodLabel } from './read';
import { namaBiayaTetap } from './rencana';
import { withLedger } from './retry';
import { NotInSpaceError, type LedgerCtx } from './write';

/**
 * Smart Budget Insight tahap 2 (#151): batas per hari, perbandingan N hari penuh pertama dengan
 * periode gajian sebelumnya, dan simulasi nominal anggaran induk tanpa menyimpan.
 *
 * Aturan inti:
 * - seluruh hitungan uang di SQL (`bigint`), tanpa AI dan tanpa migrasi;
 * - semua data dibaca berurutan di satu transaksi `withLedger` dengan hak akses ruang aktif;
 * - kueri dipecah menjadi tiga pernyataan kecil agar planner PostgreSQL + RLS selalu cepat;
 * - kategori lintas ruang / subkategori / bukan pengeluaran ditolak (`NotInSpaceError` = DK404);
 * - proyeksi belanja memakai penyaring dan rumus #150 (tanpa biaya tetap, langganan, tagihan
 *   terjadwal, atau belanja trip);
 * - dampak ke Aman Dipakai hanya untuk anggaran Wajib (cadangan minimal nol; biasa tetap sama);
 * - perubahan data (oleh pasangan / pergantian periode) terdeteksi lewat sidik jari `versi`.
 */

const nominalPositif = z
  .number()
  .int()
  .positive()
  .max(10 ** 13);

export const muatInsightAnggaranSchema = z.object({
  categoryId: z.uuid(),
});

export const simulasiAnggaranSchema = z.object({
  categoryId: z.uuid(),
  nominal: z.string().max(32).transform(parseNominal).pipe(nominalPositif),
  versi: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
});

export const simulasiAnggaranNominalSchema = z.object({
  categoryId: z.uuid(),
  nominal: nominalPositif,
  versi: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
});

const baseRowSchema = z.object({
  category_id: z.guid(),
  name: z.string(),
  wajib: z.boolean(),
  budget: z.number().int(),
  spent: z.number().int(),
  remaining: z.number().int(),
  pct: z.number().int(),
  sub_allocated: z.number().int().nonnegative(),
  is_system: z.boolean(),
  created_date: z.iso.date(),
  sisa_hari: z.number().int(),
  hari: z.iso.date(),
  periode_valid: z.boolean(),
  period_from: z.iso.date(),
  period_to: z.iso.date(),
  label_month: z.iso.date(),
  prev_from: z.iso.date(),
  prev_to: z.iso.date(),
  prev_label: z.iso.date(),
  n_hari: z.number().int().nonnegative(),
  daily_limit: z.number().int().nonnegative(),
  aman_aktual: z.number().int().nullable(),
  ada_dompet: z.boolean(),
});

const comparisonRowSchema = z.object({
  comp_available: z.boolean(),
  comp_curr_from: z.iso.date().nullable(),
  comp_curr_to: z.iso.date().nullable(),
  comp_curr_spent: z.number().int().nonnegative(),
  comp_prev_from: z.iso.date().nullable(),
  comp_prev_to: z.iso.date().nullable(),
  comp_prev_spent: z.number().int().nonnegative(),
  comp_delta: z.number().int(),
});

const simRowSchema = z.object({
  projected_spend: z.number().int().nonnegative().nullable(),
  perkiraan_lewat: z.number().int().positive().nullable(),
  sub_exceeds_parent: z.boolean(),
  sim_budget: z.number().int().nullable(),
  sim_remaining: z.number().int().nullable(),
  sim_pct: z.number().int().nullable(),
  sim_status: z.enum(['ok', 'full', 'over']).nullable(),
  sim_daily_limit: z.number().int().nonnegative().nullable(),
  sim_perkiraan_lewat: z.number().int().positive().nullable(),
  sim_covered: z.boolean(),
  sim_aman: z.number().int().nullable(),
});

const BASE_SQL = `
  with pk as materialized (
    select p.starts_on awal, p.ends_on akhir, p.label_month label, p.days_left sisa_hari,
           app.today() hari
      from api.pay_period($1) p
  ), pl as materialized (
    select l.starts_on awal, l.ends_on akhir, (pk.label - interval '1 month')::date label
      from pk
     cross join lateral app.period_of_label($1, (pk.label - interval '1 month')::date) l
  ), aman as materialized (
    select s.total aman_aktual,
           exists (
             select 1 from app.accounts a
              where a.space_id = $1 and a.pocket = 'operasional' and a.archived_at is null
           ) ada_dompet
      from api.safe_to_spend(p_space_id => $1) s
  )
  select
    b.category_id, b.name, b.wajib, b.budget, b.spent, b.remaining, b.pct,
    coalesce(b.sub_allocated, 0)::bigint sub_allocated,
    c.is_system,
    to_char((c.created_at at time zone 'Asia/Jakarta')::date, 'YYYY-MM-DD') created_date,
    pk.sisa_hari,
    to_char(pk.hari, 'YYYY-MM-DD') hari,
    (pk.hari >= pk.awal and pk.hari <= pk.akhir and pk.sisa_hari > 0) periode_valid,
    to_char(pk.awal, 'YYYY-MM-DD') period_from,
    to_char(pk.akhir, 'YYYY-MM-DD') period_to,
    to_char(pk.label, 'YYYY-MM-DD') label_month,
    to_char(pl.awal, 'YYYY-MM-DD') prev_from,
    to_char(pl.akhir, 'YYYY-MM-DD') prev_to,
    to_char(pl.label, 'YYYY-MM-DD') prev_label,
    least(
      greatest(0, least(pk.hari - pk.awal, pk.akhir - pk.awal + 1)),
      greatest(0, pl.akhir - pl.awal + 1)
    )::int n_hari,
    case when pk.sisa_hari > 0 and b.remaining > 0
         then (b.remaining / pk.sisa_hari)::bigint else 0::bigint end daily_limit,
    case when aman.ada_dompet then aman.aman_aktual end aman_aktual,
    aman.ada_dompet
  from pk
  cross join pl
  cross join aman
  join api.budget_overview($1, pk.label) b on b.category_id = $2
  join app.categories c on c.space_id = $1 and c.id = b.category_id
 where b.parent_id is null and not b.archived and b.budget is not null`;

const COMPARISON_SQL = `
  with param as (
    select $1::uuid space_id, $2::uuid cat_id, $3::date awal_kini, $4::date akhir_kini,
           $5::date awal_lalu, $6::date akhir_lalu, $7::date label_lalu, $8::int n_hari,
           $9::boolean wajib_kini, $10::boolean is_system, $11::date created_date
  ), wajib_lalu as (
    select exists (
      select 1 from app.budgets bl, param p
       where bl.space_id = p.space_id and bl.category_id = p.cat_id
         and bl.month = p.label_lalu and bl.wajib
    ) is_wajib
  ), cakupan as (
    -- Bedakan nol yang diketahui dari riwayat yang belum tersedia. Ruang cukup bila sudah punya entri
    -- hidup pada atau sebelum awal periode lalu; anggaran periode lalu BUKAN bukti (anggaran bisa
    -- dibuat untuk periode yang berjalan di ruang yang baru dibuka). Kategori bukan kategori kustom
    -- baru: sistem, dibuat sebelum periode lalu, atau punya belanja pada rentang yang sebanding
    -- (awal periode lalu sepanjang jumlah hari yang dibandingkan).
    select
      (p.n_hari > 0
       and exists (
         select 1 from app.entries e
          where e.space_id = p.space_id and e.voided_at is null and e.occurred_on <= p.awal_lalu
       )
       and (
         p.is_system
         or p.created_date <= p.awal_lalu
         or exists (
           select 1 from app.report_lines r
            where r.space_id = p.space_id and r.root_category_id = p.cat_id
              and r.report_class = 'expense' and r.occurred_on <= p.awal_lalu + p.n_hari - 1
         )
       )
      ) tersedia
      from param p
  ), kini as (
    select coalesce(-sum(r.amount) filter (
             where not p.wajib_kini or not exists (
               select 1 from app.bill_occurrences o
                where o.space_id = r.space_id and o.entry_id = r.entry_id
                  and o.due_on not between p.awal_kini and p.akhir_kini
             )
           ), 0)::bigint total
      from param p
      left join app.report_lines r
        on p.n_hari > 0
       and r.space_id = p.space_id and r.root_category_id = p.cat_id
       and r.report_class = 'expense'
       and r.occurred_on between p.awal_kini and (p.awal_kini + p.n_hari - 1)
  ), lalu as (
    select coalesce(-sum(r.amount) filter (
             where not wl.is_wajib or not exists (
               select 1 from app.bill_occurrences o
                where o.space_id = r.space_id and o.entry_id = r.entry_id
                  and o.due_on not between p.awal_lalu and p.akhir_lalu
             )
           ), 0)::bigint total
      from param p cross join wajib_lalu wl
      left join app.report_lines r
        on p.n_hari > 0
       and r.space_id = p.space_id and r.root_category_id = p.cat_id
       and r.report_class = 'expense'
       and r.occurred_on between p.awal_lalu and (p.awal_lalu + p.n_hari - 1)
  )
  select
    ck.tersedia comp_available,
    case when p.n_hari > 0 then to_char(p.awal_kini, 'YYYY-MM-DD') end comp_curr_from,
    case when p.n_hari > 0 then to_char(p.awal_kini + p.n_hari - 1, 'YYYY-MM-DD') end comp_curr_to,
    k.total comp_curr_spent,
    case when p.n_hari > 0 then to_char(p.awal_lalu, 'YYYY-MM-DD') end comp_prev_from,
    case when p.n_hari > 0 then to_char(p.awal_lalu + p.n_hari - 1, 'YYYY-MM-DD') end comp_prev_to,
    l.total comp_prev_spent,
    (k.total - l.total)::bigint comp_delta
  from param p, cakupan ck, kini k, lalu l`;

const PROJECTION_SIM_SQL = `
  with param as (
    select $1::uuid space_id, $2::uuid cat_id, $3::text nama_cat, $4::text biaya_tetap,
           $5::date awal, $6::date akhir, $7::date hari, $8::int sisa_hari,
           $9::bigint spent, $10::bigint remaining, $11::int pct, $12::boolean wajib,
           $13::bigint sub_allocated, $14::bigint aman_aktual, $15::boolean ada_dompet,
           $16::bigint nominal_baru, $17::int near_pct
  ), boleh_ramal as materialized (
    -- Penyaring pola belanja yang sama persis dengan #150 (tanpa syarat pct >= 80 agar simulasi
    -- tetap memakai proyeksi belanja yang sama walau persentase simulasi turun di bawah 80%).
    select p.cat_id
      from param p
     where p.hari >= p.awal and p.hari - p.awal >= 7 and p.hari < p.akhir
       and p.nama_cat !~* p.biaya_tetap
       and not exists (
         select 1 from app.bills t
         join app.categories k on k.space_id = t.space_id and k.id = t.category_id
         cross join lateral app.bill_dues(t.repeat_unit, t.repeat_every, t.day_of_month,
           t.starts_on, p.awal, least(t.ends_on, p.akhir)) d
         where t.space_id = p.space_id and t.archived_at is null
           and coalesce(k.parent_id, k.id) = p.cat_id
       )
  ), harian as (
    select r.category_id kategori, r.occurred_on tanggal, (-sum(r.amount))::bigint jumlah
      from boleh_ramal br cross join param p
      join app.report_lines r on r.space_id = p.space_id and r.root_category_id = br.cat_id
       and r.occurred_on >= p.awal and r.occurred_on < p.hari
      join app.categories k on k.space_id = r.space_id and k.id = r.category_id
     where r.report_class = 'expense' and k.archived_at is null
       and k.name !~* p.biaya_tetap
       and not exists (select 1 from app.bill_occurrences o
                        where o.space_id = r.space_id and o.entry_id = r.entry_id)
       and not exists (select 1 from app.entries e
                        where e.space_id = r.space_id and e.id = r.entry_id
                          and e.trip_id is not null)
     group by r.category_id, r.occurred_on
    having sum(r.amount) < 0
  ), urutan as (
    select h.*, row_number() over (partition by kategori order by jumlah desc, tanggal) posisi
      from harian h
  ), rutin as (
    select sum(jumlah) filter (where posisi > 1) dasar
      from urutan cross join param p
     group by kategori, p.hari
    having count(*) >= 3 and max(jumlah) <= sum(jumlah) / 2
       and max(tanggal) filter (where posisi > 1) >= p.hari - 7
  ), proyeksi as (
    select case when count(r.dasar) > 0 and (p.hari - p.awal - 1) > 0
                then (sum(r.dasar)::bigint * (p.akhir - p.hari) / (p.hari - p.awal - 1))::bigint
           end belanja_besok
      from param p left join rutin r on true
     group by p.akhir, p.hari, p.awal
  )
  select
    pr.belanja_besok projected_spend,
    case when p.pct >= p.near_pct and p.remaining > 0 and pr.belanja_besok is not null
              and pr.belanja_besok > p.remaining
         then (pr.belanja_besok - p.remaining)::bigint end perkiraan_lewat,
    (p.nominal_baru is not null and p.nominal_baru < p.sub_allocated) sub_exceeds_parent,
    p.nominal_baru sim_budget,
    (p.nominal_baru - p.spent)::bigint sim_remaining,
    case when p.nominal_baru is not null
         then least(floor(p.spent * 100.0 / p.nominal_baru), 2147483647)::int end sim_pct,
    case when p.nominal_baru is null then null
         when (p.nominal_baru - p.spent) > 0 then 'ok'
         when (p.nominal_baru - p.spent) = 0 then 'full'
         else 'over' end sim_status,
    case when p.nominal_baru is not null and p.sisa_hari > 0 and (p.nominal_baru - p.spent) > 0
         then ((p.nominal_baru - p.spent) / p.sisa_hari)::bigint
         when p.nominal_baru is not null then 0::bigint end sim_daily_limit,
    case when p.nominal_baru is not null and (p.nominal_baru - p.spent) > 0
              and pr.belanja_besok is not null and pr.belanja_besok > (p.nominal_baru - p.spent)
         then (pr.belanja_besok - (p.nominal_baru - p.spent))::bigint end sim_perkiraan_lewat,
    case when p.nominal_baru is not null and (p.nominal_baru - p.spent) > 0
              and pr.belanja_besok is not null and pr.belanja_besok <= (p.nominal_baru - p.spent)
         then true else false end sim_covered,
    case when p.nominal_baru is null or not p.ada_dompet then null
         when p.wajib then (
           p.aman_aktual
           + greatest(0::bigint, p.remaining)
           - greatest(0::bigint, p.nominal_baru - p.spent)
         )::bigint
         else p.aman_aktual end sim_aman
  from param p cross join proyeksi pr`;

async function assertRootExpenseCategoryInSpace(
  c: pg.PoolClient,
  categoryId: string,
  spaceId: string,
): Promise<void> {
  const { rows } = await c.query<{ n: number }>(
    `select count(*)::int as n
       from app.categories
      where id = $1 and space_id = $2 and parent_id is null and type = 'expense'`,
    [categoryId, spaceId],
  );
  if (rows[0]?.n !== 1) throw new NotInSpaceError();
}

function buildSnapshot(
  spaceId: string,
  base: z.output<typeof baseRowSchema>,
  comp: z.output<typeof comparisonRowSchema>,
  sim: z.output<typeof simRowSchema>,
): BudgetInsightSnapshotVM {
  const comparison: BudgetComparisonVM | null =
    comp.comp_available &&
    base.n_hari > 0 &&
    comp.comp_curr_from !== null &&
    comp.comp_curr_to !== null &&
    comp.comp_prev_from !== null &&
    comp.comp_prev_to !== null
      ? {
          days: base.n_hari,
          currentFrom: comp.comp_curr_from,
          currentTo: comp.comp_curr_to,
          currentSpent: comp.comp_curr_spent,
          previousFrom: comp.comp_prev_from,
          previousTo: comp.comp_prev_to,
          previousSpent: comp.comp_prev_spent,
          delta: comp.comp_delta,
        }
      : null;

  const versi = createHash('sha256')
    .update(
      JSON.stringify([
        spaceId,
        base.label_month,
        base.period_from,
        base.period_to,
        base.sisa_hari,
        base.category_id,
        base.budget,
        base.wajib,
        base.spent,
        base.sub_allocated,
        sim.projected_spend,
        sim.perkiraan_lewat,
        // Aman Dipakai hanya tampil (dan berubah oleh simulasi) untuk anggaran Wajib; untuk yang biasa,
        // belanja pasangan di kategori lain tidak boleh membuat simulasi dianggap usang.
        base.wajib ? base.aman_aktual : null,
        comparison,
      ]),
    )
    .digest('hex');

  return {
    versi,
    categoryId: base.category_id,
    name: base.name,
    wajib: base.wajib,
    budget: base.budget,
    spent: base.spent,
    remaining: base.remaining,
    pct: base.pct,
    subAllocated: base.sub_allocated,
    dailyLimit: base.daily_limit,
    daysLeft: base.sisa_hari,
    periodFrom: base.period_from,
    periodTo: base.period_to,
    periodLabel: periodLabel(base.label_month, base.period_from, base.period_to),
    projectedSpend: sim.projected_spend,
    perkiraanLewat: sim.perkiraan_lewat,
    amanAktual: base.aman_aktual,
    comparison,
  };
}

async function queryInsightTx(
  c: pg.PoolClient,
  ctx: LedgerCtx,
  categoryId: string,
  nominalBaru: number | null,
): Promise<{
  snapshot: BudgetInsightSnapshotVM;
  sim: z.output<typeof simRowSchema>;
} | null> {
  await assertRootExpenseCategoryInSpace(c, categoryId, ctx.spaceId);

  const baseRes = await c.query<Record<string, unknown>>(BASE_SQL, [ctx.spaceId, categoryId]);
  const baseRaw = baseRes.rows[0];
  if (!baseRaw) return null;
  const base = baseRowSchema.parse(baseRaw);
  if (!base.periode_valid) return null;

  const compRes = await c.query<Record<string, unknown>>(COMPARISON_SQL, [
    ctx.spaceId,
    categoryId,
    base.period_from,
    base.period_to,
    base.prev_from,
    base.prev_to,
    base.prev_label,
    base.n_hari,
    base.wajib,
    base.is_system,
    base.created_date,
  ]);
  const comp = comparisonRowSchema.parse(compRes.rows[0]);

  const simRes = await c.query<Record<string, unknown>>(PROJECTION_SIM_SQL, [
    ctx.spaceId,
    categoryId,
    base.name,
    namaBiayaTetap,
    base.period_from,
    base.period_to,
    base.hari,
    base.sisa_hari,
    base.spent,
    base.remaining,
    base.pct,
    base.wajib,
    base.sub_allocated,
    base.aman_aktual,
    base.ada_dompet,
    nominalBaru,
    NEAR_PCT,
  ]);
  const sim = simRowSchema.parse(simRes.rows[0]);

  return {
    snapshot: buildSnapshot(ctx.spaceId, base, comp, sim),
    sim,
  };
}

/** Muat snapshot awal panel Smart Budget Insight tahap 2 untuk satu kategori induk beranggaran. */
export async function muatInsightAnggaran(
  ctx: LedgerCtx,
  input: z.output<typeof muatInsightAnggaranSchema>,
): Promise<BudgetInsightSnapshotVM | null> {
  const v = muatInsightAnggaranSchema.parse(input);
  return withLedger(ctx.pools, ctx.userId, ctx.spaceId, async (c) => {
    const res = await queryInsightTx(c, ctx, v.categoryId, null);
    return res ? res.snapshot : null;
  });
}

/**
 * Jalankan simulasi nominal anggaran induk baru tanpa mengubah data apa pun.
 * Selalu membaca ulang data terkini dari DB; bila `versi` berubah, kembalikan `stale: true`
 * beserta snapshot terbaru tanpa hasil simulasi usang agar pengguna meninjau ulang.
 */
export async function simulasiAnggaran(
  ctx: LedgerCtx,
  input: z.output<typeof simulasiAnggaranNominalSchema>,
): Promise<BudgetSimulationResultVM | null> {
  const v = simulasiAnggaranNominalSchema.parse(input);
  return withLedger(ctx.pools, ctx.userId, ctx.spaceId, async (c) => {
    const res = await queryInsightTx(c, ctx, v.categoryId, v.nominal);
    if (!res) return null;
    const { snapshot, sim } = res;
    const stale = v.versi !== undefined && v.versi !== snapshot.versi;
    if (stale) {
      return { snapshot, stale: true, simulation: null };
    }
    if (sim.sub_exceeds_parent) {
      return {
        snapshot,
        stale: false,
        simulation: null,
        validationError: 'sub_exceeds_parent',
      };
    }
    if (
      sim.sim_budget === null ||
      sim.sim_remaining === null ||
      sim.sim_pct === null ||
      sim.sim_status === null ||
      sim.sim_daily_limit === null
    ) {
      throw new Error('Hasil simulasi anggaran tidak lengkap');
    }
    const simulation: BudgetSimulationOutcomeVM = {
      budget: sim.sim_budget,
      remaining: sim.sim_remaining,
      pct: sim.sim_pct,
      status: sim.sim_status,
      dailyLimit: sim.sim_daily_limit,
      perkiraanLewat: sim.sim_perkiraan_lewat,
      covered: sim.sim_covered,
      amanSimulasi: sim.sim_aman,
    };
    return { snapshot, stale: false, simulation };
  });
}
