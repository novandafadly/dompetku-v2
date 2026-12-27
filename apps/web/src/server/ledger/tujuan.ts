import 'server-only';
import type pg from 'pg';
import { z } from 'zod';
import type {
  GoalLatest,
  GoalData,
  GoalLineVM,
  GoalSharePerson,
  GoalSharePreview,
  GoalShareContext,
  GoalShareVM,
  GoalStatus,
  GoalVM,
} from '@/features/tujuan/types';
import { rosterTx } from './bersama';
import { withLedger } from './retry';
import { assertInSpace, callApi, NotInSpaceError, type LedgerCtx } from './write';

/**
 * Tujuan tabungan (S13, plan Task 4; API DB `0138_tujuan_api.sql`). Pola `utang.ts`:
 * - Zod sebelum pool; hasil `jsonb`/baris divalidasi Zod di dalam transaksi (hasil asing = rollback);
 * - `loadTujuan` satu `withLedger` (hanya saat segmen Tujuan dibuka, terpisah dari `loadRencana`);
 * - `api.create_goal` menerima `p_space_id` (anggota ruang terbukti `app.assert_member`); fungsi yang
 *   hanya menerima id tujuan (`update/complete/archive/restore_goal`) dijaga DB: tujuan di luar
 *   ruang pemanggil tidak terlihat (RLS) = DK404 `goal_not_found` seragam. Dompet pada
 *   `create_goal` wajib di ruang konteks (cek `assertInSpace` sebelum DB; ruang lain = `not_found`);
 * - uang = bilangan bulat rupiah dari SQL (bigint dibaca string lalu dikonversi), tanpa
 *   penjumlahan atau persen di sini. Tidak ada log di sini.
 */

// ===== Skema input (diekspor untuk server action: satu sumber batas) =====
const id = z.uuid();
const target = z
  .number()
  .int()
  .positive()
  .max(10 ** 13);
const name = z.string().trim().min(1).max(60);
// Batas sama dengan DB (0137): 2000-01-01..2100-12-31.
const isoDate = z.iso
  .date()
  .regex(/^(20\d{2}|2100)-/)
  .refine((d) => d <= '2100-12-31');

export const createGoalSchema = z.object({
  clientId: id,
  accountId: id,
  name,
  target,
  targetOn: isoDate.optional(),
});

/** `targetOn: null` = hapus tanggal (K7); dompet tidak bisa diganti. */
export const updateGoalSchema = z.object({
  goalId: id,
  name,
  target,
  targetOn: isoDate.nullable(),
  /** Versi yang dilihat saat lembar dibuka; tanpa = klien rilis lama (tanpa cek, B5). */
  goalVersion: z.number().int().min(1).optional(),
});

/** Dua bagian porsi: total 100 dan dua orang berbeda dicek DB (`goal_share_parts_check`); di sini hanya bentuk. */
const partsSchema = z
  .array(z.object({ userId: id, percent: z.number().int().min(0).max(100) }))
  .length(2);
const startChoice = z.enum(['goal', 'today']);

/** Pratinjau porsi (read-only, `api.preview_goal_shares`). */
export const previewSharesSchema = z.object({
  goalId: id,
  parts: partsSchema,
  start: startChoice.optional(),
});

/** Simpan porsi; `expectedPlan` = versi porsi yang dilihat (`null` = belum ada porsi aktif). */
export const setSharesSchema = z.object({
  goalId: id,
  parts: partsSchema,
  expectedPlan: id.nullable(),
  start: startChoice.optional(),
});

/** Hentikan porsi yang dilihat. */
export const stopSharesSchema = z.object({ goalId: id, expectedPlan: id });

/** Selesaikan, arsipkan, pulihkan: idempoten alami di DB (tanpa `clientId`). */
export const goalIdSchema = z.object({ goalId: id });

// ===== Skema hasil =====
const status = z.enum(['active', 'completed', 'archived']);
const createResult = z.object({
  goal_id: z.uuid(),
  status: z.literal('active'),
  replayed: z.boolean(),
});
const statusResult = z.object({ goal_id: z.uuid(), status });

// bigint dari pg = string; Zod mengubahnya, nilai di atas 2^53 ditolak (ledger tidak sampai sana).
const money = z.coerce.number().int().max(Number.MAX_SAFE_INTEGER);
const goalRow = z.object({
  goal_id: z.guid(),
  name: z.string(),
  account_id: z.guid(),
  account_name: z.string(),
  account_archived: z.boolean(),
  status,
  target_amount: money.positive(),
  target_on: z.iso.date().nullable(),
  completed_on: z.iso.date().nullable(),
  archived_on: z.iso.date().nullable(),
  created_on: z.iso.date(),
  created_by: z.guid(),
  balance: money,
  saved: money.min(0),
  remaining: money.min(0),
  pct: z.number().int().min(0).max(100),
  reached: z.boolean(),
  periods_left: z.number().int().min(1).nullable(),
  per_period: money.min(0).nullable(),
  account_has_other_active: z.boolean(),
});

const versionRow = z.object({ id: z.guid(), version: z.number().int().min(1) });

const goalLine = z.object({
  account_id: z.guid(),
  name: z.string(),
  pct: z.number().int().min(0).max(100),
  reached: z.boolean(),
});

// ===== Baca =====
const GOAL_COLS = `g.goal_id, g.name, g.account_id, g.account_name, g.account_archived, g.status,
            g.target_amount, g.target_on,
            (g.completed_at at time zone 'Asia/Jakarta')::date::text as completed_on,
            (g.archived_at at time zone 'Asia/Jakarta')::date::text as archived_on,
            (g.created_at at time zone 'Asia/Jakarta')::date::text as created_on,
            g.created_by, g.balance, g.saved, g.remaining, g.pct, g.reached, g.periods_left,
            g.per_period, g.account_has_other_active`;

/** Anggota ruang: nama pembuat dan anggota lain hanya untuk Bersama dua anggota (Pribadi/solo = `null`). */
async function rosterNames(c: pg.PoolClient, ctx: LedgerCtx) {
  const roster = await rosterTx(c, ctx);
  const two = roster.length === 2;
  return {
    two,
    byId: new Map(roster.map((m) => [m.id, m.name])),
    partnerName: (two ? roster.find((m) => m.id !== ctx.userId)?.name : undefined) ?? null,
  };
}

const shareRow = z.object({
  goal_id: z.guid(),
  plan_id: z.guid(),
  version_no: z.number().int().min(1),
  set_by: z.guid(),
  set_on: z.iso.date(),
  starts_on: z.iso.date(),
  user_id: z.guid(),
  display_name: z.string().nullable(),
  percent: z.number().int().min(0).max(100),
  net_deposit: z.coerce.number().int(),
  total_in: money.min(0),
  total_out: money.min(0),
  share_amount: money.min(0),
  remaining_share: money.min(0),
  over_amount: money.min(0),
  need_this_month: money.min(0).nullable(),
  period_net: z.coerce.number().int().nullable(),
  period_remaining: money.min(0).nullable(),
  shared_money: z.coerce.number().int(),
  period_starts_on: z.iso.date(),
  period_ends_on: z.iso.date(),
});
const personRow = shareRow.omit({
  goal_id: true,
  plan_id: true,
  version_no: true,
  set_by: true,
  set_on: true,
  display_name: true,
});
const previewRow = personRow.extend({ target_amount: money.positive(), to_share: money.min(0) });
const sourceRow = z.object({
  goal_id: z.guid(),
  grp: z.coerce.number().int(),
  label: z.string().nullable(),
});
const prevPartRow = z.object({
  goal_id: z.guid(),
  user_id: z.guid(),
  percent: z.number().int().min(0).max(100),
});
const stoppedRow = z.object({ goal_id: z.guid() });

const EMPTY_SHARES: GoalShareContext = {
  canShare: false,
  shares: {},
  stoppedShares: [],
  members: [],
};

interface Roster {
  two: boolean;
  byId: ReadonlyMap<string, string>;
  partnerName: string | null;
}

function toPerson(
  r: z.output<typeof personRow>,
  name: string,
  userId: string,
  me: string,
): GoalSharePerson {
  return {
    userId,
    name,
    isYou: userId === me,
    percent: r.percent,
    netDeposit: r.net_deposit,
    totalIn: r.total_in,
    totalOut: r.total_out,
    shareAmount: r.share_amount,
    remainingShare: r.remaining_share,
    overAmount: r.over_amount,
    needThisMonth: r.need_this_month,
    periodNet: r.period_net,
    periodRemaining: r.period_remaining,
  };
}

/** Pemanggil lebih dulu, lalu pasangan. */
function youFirst<T extends { isYou: boolean }>(a: T[]): [T, T] | null {
  const you = a.find((p) => p.isYou);
  const other = a.find((p) => !p.isYou);
  return you === undefined || other === undefined ? null : [you, other];
}

/**
 * Porsi setoran aktif (`api.goal_shares`, satu panggilan per ruang) + versi sebelumnya dan tujuan yang
 * porsinya dihentikan. Hanya Bersama dua anggota; selain itu kosong. Rupiah dari SQL (tidak dihitung
 * di sini); angka bulanan pasangan `null` dari server.
 */
async function loadShares(
  c: pg.PoolClient,
  ctx: LedgerCtx,
  roster: Roster,
  goalIds: readonly string[],
): Promise<GoalShareContext> {
  // Porsi yang berakhir (dihentikan atau akun pasangan ditutup) tetap diberi tahu, juga bila ruang
  // kini bukan dua anggota; hanya `canShare` yang mati.
  const stoppedShares = await loadStopped(c, goalIds);
  if (!roster.two) return { ...EMPTY_SHARES, stoppedShares };
  const members = [...roster.byId].map(([userId, name]) => ({ userId, name }));
  const ordered = [
    ...members.filter((m) => m.userId === ctx.userId),
    ...members.filter((m) => m.userId !== ctx.userId),
  ];
  const { rows } = await c.query<Record<string, unknown>>(
    `select s.goal_id, s.plan_id, s.version_no, s.set_by,
            (s.set_at at time zone 'Asia/Jakarta')::date::text as set_on,
            s.starts_on::text as starts_on, s.user_id, s.display_name, s.percent, s.net_deposit,
            s.total_in, s.total_out, s.share_amount, s.remaining_share, s.over_amount,
            s.need_this_month, s.period_net, s.period_remaining, s.shared_money,
            s.period_starts_on::text as period_starts_on, s.period_ends_on::text as period_ends_on
       from api.goal_shares(p_space_id => $1) s`,
    [ctx.spaceId],
  );
  const byGoal = new Map<string, z.output<typeof shareRow>[]>();
  for (const raw of rows) {
    const r = shareRow.parse(raw);
    byGoal.set(r.goal_id, [...(byGoal.get(r.goal_id) ?? []), r]);
  }
  // Versi sebelumnya = versi tepat sebelum yang aktif, hanya bila versi itu DIGANTI oleh yang aktif
  // (bukan dihentikan): sesudah berhenti lalu diatur lagi, tidak ada "Sebelumnya".
  const prev = new Map<string, { userId: string; percent: number }[]>();
  const sources = new Map<string, { names: string[]; other: boolean }>();
  if (byGoal.size > 0) {
    const { rows: pr } = await c.query<Record<string, unknown>>(
      `select act.goal_id, pp.user_id, pp.percent
         from app.goal_share_plans act
         join lateral (select p2.id, p2.ended_reason
                         from app.goal_share_plans p2
                        where p2.goal_id = act.goal_id and p2.set_at < act.set_at
                        order by p2.set_at desc limit 1) pl on pl.ended_reason = 'replaced'
         join app.goal_share_parts pp on pp.plan_id = pl.id
        where act.goal_id = any($1::uuid[]) and act.ended_at is null`,
      [[...byGoal.keys()]],
    );
    for (const raw of pr) {
      const r = prevPartRow.parse(raw);
      prev.set(r.goal_id, [
        ...(prev.get(r.goal_id) ?? []),
        { userId: r.user_id, percent: r.percent },
      ]);
    }
    // Asal uang bersama: isi dompet tujuan yang bukan setoran anggota sejak porsi mulai. Hanya
    // label (nama), tanpa nominal; sumber bersaldo bersih positif saja.
    const { rows: sr } = await c.query<Record<string, unknown>>(
      `select x.goal_id, x.grp, x.label
         from (
           select act.goal_id,
                  case e.kind when 'opening_balance' then 0 when 'transfer' then 1 else 2 end as grp,
                  case when e.kind = 'transfer' then
                    (select a2.name from app.entry_lines l2
                       join app.accounts a2 on a2.id = l2.account_id
                      where l2.entry_id = e.id and l2.account_id <> g.account_id and l2.role <> 'fee'
                      order by l2.role limit 1)
                  end as label,
                  sum(l.amount) as amt
             from app.goal_share_plans act
             join app.goals g on g.id = act.goal_id
             join app.entry_lines l on l.account_id = g.account_id
             join app.entries e on e.id = l.entry_id
            where act.goal_id = any($1::uuid[]) and act.ended_at is null and e.voided_at is null
              and not (e.kind = 'space_transfer' and l.role = 'main' and e.occurred_on >= act.starts_on
                       and exists (select 1 from app.goal_share_parts pp
                                    where pp.plan_id = act.id and pp.user_id = e.created_by))
            group by act.goal_id, grp, label
         ) x
        where x.amt > 0
        order by x.goal_id, x.grp, x.label`,
      [[...byGoal.keys()]],
    );
    for (const raw of sr) {
      const r = sourceRow.parse(raw);
      const cur = sources.get(r.goal_id) ?? { names: [], other: false };
      if (r.grp === 0) cur.names.push('Saldo awal');
      else if (r.grp === 1 && r.label !== null) cur.names.push(r.label);
      else cur.other = true;
      sources.set(r.goal_id, cur);
    }
  }
  const shares: Record<string, GoalShareVM> = {};
  for (const [goalId, list] of byGoal) {
    const first = list[0];
    if (first === undefined || list.length !== 2) continue;
    const people = youFirst(
      list.map((r) =>
        toPerson(r, roster.byId.get(r.user_id) ?? r.display_name ?? '', r.user_id, ctx.userId),
      ),
    );
    if (people === null) continue;
    const before = prev.get(goalId);
    shares[goalId] = {
      goalId,
      planId: first.plan_id,
      versionNo: first.version_no,
      setByName: roster.byId.get(first.set_by) ?? '',
      setByYou: first.set_by === ctx.userId,
      setOn: first.set_on,
      startsOn: first.starts_on,
      sharedMoney: first.shared_money,
      sharedSources: sources.get(goalId) ?? { names: [], other: false },
      periodStartsOn: first.period_starts_on,
      periodEndsOn: first.period_ends_on,
      people,
      previous:
        before === undefined
          ? null
          : people.map((p) => ({
              name: p.name,
              percent: before.find((b) => b.userId === p.userId)?.percent ?? 0,
            })),
    };
  }
  return { canShare: true, shares, stoppedShares, members: ordered };
}

/** Tujuan yang porsi terakhirnya berakhir (`stopped` atau `account_closed`), tanpa porsi aktif. */
async function loadStopped(c: pg.PoolClient, goalIds: readonly string[]): Promise<string[]> {
  if (goalIds.length === 0) return [];
  const { rows } = await c.query<Record<string, unknown>>(
    `select goal_id from (
       select distinct on (goal_id) goal_id, ended_reason
         from app.goal_share_plans
        where goal_id = any($1::uuid[])
        order by goal_id, set_at desc) x
      where x.ended_reason in ('stopped', 'account_closed')`,
    [[...goalIds]],
  );
  return rows.map((r) => stoppedRow.parse(r).goal_id);
}

/**
 * `app.goals.version` (dibaca langsung; `api.list_goals` sengaja tidak disentuh). WAJIB dibaca
 * SEBELUM datanya: transaksi READ COMMITTED, jadi bila pasangan menyimpan di antara dua kueri,
 * versi yang lebih lama dari datanya paling buruk memunculkan peringatan palsu; urutan terbalik
 * memasangkan data lama dengan versi baru, dan penyimpanan berikutnya menimpa tanpa peringatan.
 * Tujuan yang baru dibuat di antara keduanya tidak ada di peta: dipakai 1, juga hanya <= versi sebenarnya.
 */
async function loadVersions(
  c: pg.PoolClient,
  by: { spaceId: string } | { accountId: string },
): Promise<ReadonlyMap<string, number>> {
  const { rows } = await c.query<Record<string, unknown>>(
    'spaceId' in by
      ? 'select id, version from app.goals where space_id = $1'
      : 'select id, version from app.goals where account_id = $1',
    ['spaceId' in by ? by.spaceId : by.accountId],
  );
  return new Map(rows.map((raw) => versionRow.parse(raw)).map((r) => [r.id, r.version]));
}

function toGoalVM(
  raw: Record<string, unknown>,
  { two, byId }: { two: boolean; byId: ReadonlyMap<string, string> },
  versions: ReadonlyMap<string, number>,
): GoalVM {
  const r = goalRow.parse(raw);
  return {
    goalId: r.goal_id,
    name: r.name,
    accountId: r.account_id,
    accountName: r.account_name,
    accountArchived: r.account_archived,
    status: r.status,
    target: r.target_amount,
    targetOn: r.target_on,
    completedOn: r.completed_on,
    archivedOn: r.archived_on,
    createdOn: r.created_on,
    createdByName: two ? (byId.get(r.created_by) ?? null) : null,
    balance: r.balance,
    saved: r.saved,
    remaining: r.remaining,
    pct: r.pct,
    reached: r.reached,
    periodsLeft: r.periods_left,
    perPeriod: r.per_period,
    accountHasOtherActive: r.account_has_other_active,
    version: versions.get(r.goal_id) ?? 1,
  };
}

/**
 * `api.list_goals` (urutan SQL: aktif tercapai, tanggal terdekat, tanpa tanggal; lalu selesai/arsip
 * terbaru) + nama pembuat dan anggota lain (hanya Bersama dua anggota; Pribadi/solo = `null`).
 */
export async function listGoalsTx(c: pg.PoolClient, ctx: LedgerCtx): Promise<GoalData> {
  const versions = await loadVersions(c, { spaceId: ctx.spaceId });
  const { rows } = await c.query<Record<string, unknown>>(
    `select ${GOAL_COLS}
       from api.list_goals(p_space_id => $1) with ordinality as g (
              goal_id, name, account_id, account_name, account_archived, status, target_amount,
              target_on, completed_at, archived_at, created_by, created_at, balance, saved,
              remaining, pct, reached, periods_left, per_period, account_has_other_active, n)
      order by g.n`,
    [ctx.spaceId],
  );
  const names = await rosterNames(c, ctx);
  const goals = rows.map((r) => toGoalVM(r, names, versions));
  const activeIds = goals.filter((g) => g.status === 'active').map((g) => g.goalId);
  const share = await loadShares(c, ctx, names, activeIds);
  return { goals, partnerName: names.partnerName, ...share };
}

/** Segmen Tujuan di Rencana (S13-TJ1/TJ2): satu transaksi, terpisah dari `loadRencana`. */
export async function loadTujuan(ctx: LedgerCtx): Promise<GoalData> {
  return withLedger(ctx.pools, ctx.userId, ctx.spaceId, (c) => listGoalsTx(c, ctx));
}

/**
 * Tujuan aktif satu dompet tabungan (Detail dompet, S13-TJ9): `api.goal_for_account` (0 atau 1
 * baris). Dipanggil hanya untuk dompet tabungan aktif; dompet di luar ruang = `not_found` (DB).
 */
export async function loadGoalForAccount(
  ctx: LedgerCtx,
  accountId: string,
): Promise<{ goal: GoalVM | null; partnerName: string | null } & GoalShareContext> {
  const id = z.uuid().parse(accountId);
  return withLedger(ctx.pools, ctx.userId, ctx.spaceId, async (c) => {
    // Dompet ruang lain (mis. Bersama dari rute Pribadi) = tidak ada: DB sendiri hanya menilai keanggotaan.
    await assertInSpace(c, 'accounts', [id], ctx.spaceId);
    const versions = await loadVersions(c, { accountId: id });
    const { rows } = await c.query<Record<string, unknown>>(
      `select ${GOAL_COLS} from api.goal_for_account($1) g`,
      [id],
    );
    const names = await rosterNames(c, ctx);
    const row = rows[0];
    const goal = row === undefined ? null : toGoalVM(row, names, versions);
    const share = await loadShares(c, ctx, names, goal === null ? [] : [goal.goalId]);
    return { goal, partnerName: names.partnerName, ...share };
  });
}

/**
 * Teks tujuan di daftar Dompet (S13-TJ10): SATU kueri `list_goals` ruang ini, hanya tujuan aktif.
 * `pct`/`reached` dari SQL; kunci = id dompet.
 */
export async function activeGoalLinesTx(
  c: pg.PoolClient,
  ctx: LedgerCtx,
): Promise<Record<string, GoalLineVM>> {
  const { rows } = await c.query<Record<string, unknown>>(
    `select g.account_id, g.name, g.pct, g.reached from api.list_goals(p_space_id => $1) g
      where g.status = 'active'`,
    [ctx.spaceId],
  );
  const lines: Record<string, GoalLineVM> = {};
  for (const raw of rows) {
    const r = goalLine.parse(raw);
    lines[r.account_id] = { name: r.name, pct: r.pct, reached: r.reached };
  }
  return lines;
}

// ===== Tulis =====
export interface CreateGoalValue {
  goalId: string;
  replayed: boolean;
}

/** Tujuan wajib di ruang konteks: tujuan Pribadi tidak tersentuh dari rute Bersama (dan sebaliknya). */
async function assertGoalInSpace(c: pg.PoolClient, goalId: string, spaceId: string): Promise<void> {
  const { rows } = await c.query<{ n: number }>(
    'select count(*)::int as n from app.goals where id = $1 and space_id = $2',
    [goalId, spaceId],
  );
  if (rows[0]?.n !== 1) throw new NotInSpaceError();
}

/** `api.create_goal`: idempoten lewat `clientId`; tujuan kedua pada dompet sama = `goal_exists`. */
export async function createGoal(
  ctx: LedgerCtx,
  i: z.input<typeof createGoalSchema>,
): Promise<CreateGoalValue> {
  const v = createGoalSchema.parse(i);
  const r = await callApi(
    ctx,
    (c) => assertInSpace(c, 'accounts', [v.accountId], ctx.spaceId),
    `select api.create_goal(
       p_client_id => $1, p_space_id => $2, p_account_id => $3, p_name => $4,
       p_target_amount => $5::bigint, p_target_on => $6::date) as r`,
    [v.clientId, ctx.spaceId, v.accountId, v.name, v.target, v.targetOn ?? null],
    createResult,
  );
  return { goalId: r.goal_id, replayed: r.replayed };
}

/** `api.update_goal` (K7): nama, target, tanggal (`null` = hapus); dompet tidak bisa diganti. */
export async function updateGoal(
  ctx: LedgerCtx,
  i: z.input<typeof updateGoalSchema>,
): Promise<{ goalId: string }> {
  const v = updateGoalSchema.parse(i);
  const r = await callApi(
    ctx,
    (c) => assertGoalInSpace(c, v.goalId, ctx.spaceId),
    `select api.update_goal(
       p_goal_id => $1, p_name => $2, p_target_amount => $3::bigint, p_target_on => $4::date,
       p_goal_version => $5::int) as r`,
    [v.goalId, v.name, v.target, v.targetOn, v.goalVersion ?? null],
    statusResult,
  );
  return { goalId: r.goal_id };
}

export async function loadGoalLatest(
  ctx: LedgerCtx,
  i: z.input<typeof goalIdSchema>,
): Promise<GoalLatest | null> {
  const v = goalIdSchema.parse(i);
  return withLedger(ctx.pools, ctx.userId, ctx.spaceId, async (c) => {
    await assertGoalInSpace(c, v.goalId, ctx.spaceId);
    const data = await listGoalsTx(c, ctx);
    const goal = data.goals.find((g) => g.goalId === v.goalId);
    if (goal === undefined) return null;
    const { rows } = await c.query<{ updated_by: string | null }>(
      'select updated_by from app.goals where id = $1',
      [v.goalId],
    );
    const by = rows[0]?.updated_by ?? null;
    const names = await rosterNames(c, ctx);
    return {
      goal,
      changedBy: by === null || by === ctx.userId ? null : (names.byId.get(by) ?? null),
      byYou: by === ctx.userId,
    };
  });
}

// Nama fungsi tetap per aksi (tanpa interpolasi dari input).
const STATUS_SQL = {
  complete: 'select api.complete_goal(p_goal_id => $1) as r',
  archive: 'select api.archive_goal(p_goal_id => $1) as r',
  restore: 'select api.restore_goal(p_goal_id => $1) as r',
} as const;

async function setStatus(
  ctx: LedgerCtx,
  i: z.input<typeof goalIdSchema>,
  op: keyof typeof STATUS_SQL,
): Promise<{ goalId: string; status: GoalStatus }> {
  const v = goalIdSchema.parse(i);
  const r = await callApi(
    ctx,
    (c) => assertGoalInSpace(c, v.goalId, ctx.spaceId),
    STATUS_SQL[op],
    [v.goalId],
    statusResult,
  );
  return { goalId: r.goal_id, status: r.status };
}

/** `api.complete_goal` (K4): hanya dari aktif dan tercapai (`goal_not_reached`). */
export const completeGoal = (ctx: LedgerCtx, i: z.input<typeof goalIdSchema>) =>
  setStatus(ctx, i, 'complete');

/** `api.archive_goal`: aktif/selesai ke arsip (idempoten). */
export const archiveGoal = (ctx: LedgerCtx, i: z.input<typeof goalIdSchema>) =>
  setStatus(ctx, i, 'archive');

/** `api.restore_goal`: selesai/arsip kembali aktif (`goal_exists`/`account_archived` bila tidak bisa). */
export const restoreGoal = (ctx: LedgerCtx, i: z.input<typeof goalIdSchema>) =>
  setStatus(ctx, i, 'restore');

// ===== Porsi setoran Tujuan Bersama (0164) =====
const setSharesResult = z.object({
  goal_id: z.uuid(),
  plan_id: z.uuid(),
  changed: z.boolean(),
});
const stopSharesResult = z.object({ goal_id: z.uuid(), stopped: z.boolean() });

/** Parameter jsonb porsi untuk DB: `[{user_id, percent}, ...]` (pengecekan total/anggota di DB). */
function partsJson(parts: readonly { userId: string; percent: number }[]): string {
  return JSON.stringify(parts.map((p) => ({ user_id: p.userId, percent: p.percent })));
}

/**
 * Pratinjau porsi (`api.preview_goal_shares`, rumus yang sama dengan simpan; read-only). Tujuan wajib
 * di ruang konteks. Angka bulanan pasangan `null` dari server.
 */
export async function previewGoalShares(
  ctx: LedgerCtx,
  i: z.input<typeof previewSharesSchema>,
): Promise<GoalSharePreview> {
  const v = previewSharesSchema.parse(i);
  return withLedger(ctx.pools, ctx.userId, ctx.spaceId, async (c) => {
    await assertGoalInSpace(c, v.goalId, ctx.spaceId);
    const names = await rosterNames(c, ctx);
    const { rows } = await c.query<Record<string, unknown>>(
      `select p.user_id, p.percent, p.net_deposit, p.total_in, p.total_out, p.share_amount,
              p.remaining_share, p.over_amount, p.need_this_month, p.period_net, p.period_remaining,
              p.shared_money, p.period_starts_on::text as period_starts_on,
              p.period_ends_on::text as period_ends_on, p.starts_on::text as starts_on,
              p.target_amount, (sum(p.share_amount) over ())::bigint as to_share
         from api.preview_goal_shares(p_goal_id => $1, p_parts => $2::jsonb, p_start => $3) p`,
      [v.goalId, partsJson(v.parts), v.start ?? 'goal'],
    );
    const parsed = rows.map((r) => previewRow.parse(r));
    const first = parsed[0];
    const people = youFirst(
      parsed.map((r) => toPerson(r, names.byId.get(r.user_id) ?? '', r.user_id, ctx.userId)),
    );
    if (first === undefined || people === null) throw new Error('preview porsi tidak lengkap');
    return {
      startsOn: first.starts_on,
      sharedMoney: first.shared_money,
      target: first.target_amount,
      toShare: first.to_share,
      periodStartsOn: first.period_starts_on,
      periodEndsOn: first.period_ends_on,
      people,
    };
  });
}

/** `api.set_goal_shares`: porsi baru; `expectedPlan` basi = DK409 `goal_shares_changed`. */
export async function setGoalShares(
  ctx: LedgerCtx,
  i: z.input<typeof setSharesSchema>,
): Promise<{ goalId: string; planId: string; changed: boolean }> {
  const v = setSharesSchema.parse(i);
  const r = await callApi(
    ctx,
    (c) => assertGoalInSpace(c, v.goalId, ctx.spaceId),
    `select api.set_goal_shares(
       p_goal_id => $1, p_parts => $2::jsonb, p_expected_plan => $3::uuid, p_start => $4) as r`,
    [v.goalId, partsJson(v.parts), v.expectedPlan, v.start ?? 'goal'],
    setSharesResult,
  );
  return { goalId: r.goal_id, planId: r.plan_id, changed: r.changed };
}

/** `api.stop_goal_shares`: hentikan porsi yang dilihat. */
export async function stopGoalShares(
  ctx: LedgerCtx,
  i: z.input<typeof stopSharesSchema>,
): Promise<{ goalId: string; stopped: boolean }> {
  const v = stopSharesSchema.parse(i);
  const r = await callApi(
    ctx,
    (c) => assertGoalInSpace(c, v.goalId, ctx.spaceId),
    'select api.stop_goal_shares(p_goal_id => $1, p_expected_plan => $2::uuid) as r',
    [v.goalId, v.expectedPlan],
    stopSharesResult,
  );
  return { goalId: r.goal_id, stopped: r.stopped };
}
