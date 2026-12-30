import 'server-only';
import { addMonths, type IsoDate } from '@dompetku/domain';
import type pg from 'pg';
import { z } from 'zod';
import type {
  Agreement,
  CategoryChange,
  ReviewBerduaData,
  ReviewPrompt,
  SharedMoney,
} from '@/features/review-berdua/types';
import { LAPORAN_EARLIEST, parseLaporanParams, resolveViewed } from './laporan';
import { sharedBalanceTx } from './patungan';
import { withLedger } from './retry';
import { reviewTx, type ReviewData } from './review';
import { listGoalsTx } from './tujuan';
import { callApi, type LedgerCtx } from './write';

/**
 * Review berdua dan kesepakatan setoran (API DB `0170_review_berdua.sql`). Semua angka dari SQL;
 * hanya ruang Bersama ini yang dibaca (tidak ada kueri ke ruang Pribadi).
 */

const money = z.coerce.number().int().min(-Number.MAX_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER);
const id = z.guid();
const date = z.iso.date();

const moneyResult = z.object({
  from: date,
  to: date,
  days: z.number().int(),
  prev_days: z.number().int(),
  opening: money,
  closing: money,
  income: money,
  spending: money,
  other: money,
  has_activity: z.boolean(),
  members: z.array(
    z.object({
      user_id: id,
      name: z.string(),
      setoran: money,
      diambil: money,
      split_paid: money,
    }),
  ),
});

const agreementResult = z.object({
  label_month: date,
  together: z.boolean(),
  sendiri_mode: z.boolean(),
  can_propose: z.boolean(),
  agreed: z
    .object({ id, note: z.string().nullable(), proposed_by: id, approved_on: date })
    .nullable(),
  open: z
    .object({ id, note: z.string().nullable(), proposed_by: id, mine: z.boolean() })
    .nullable(),
  prefill_note: z.string().nullable(),
  my_remaining: money.nullable(),
  members: z.array(
    z.object({
      user_id: id,
      name: z.string(),
      is_me: z.boolean(),
      deposited: money,
      agreed: money.nullable(),
      proposed: money.nullable(),
      prefill: money.nullable(),
    }),
  ),
});

const promptResult = z.discriminatedUnion('ready', [
  z.object({ ready: z.literal(false) }),
  z.object({ ready: z.literal(true), label_month: date, from: date, to: date }),
]);

async function jsonTx<S extends z.ZodType>(
  c: pg.PoolClient,
  sql: string,
  params: unknown[],
  schema: S,
): Promise<z.output<S>> {
  const { rows } = await c.query<{ r: unknown }>(sql, params);
  return schema.parse(rows[0]?.r);
}

export async function agreementTx(
  c: pg.PoolClient,
  ctx: LedgerCtx,
  labelMonth: IsoDate,
): Promise<Agreement> {
  const r = await jsonTx(
    c,
    'select api.space_agreement(p_space_id => $1, p_label_month => $2::date) as r',
    [ctx.spaceId, labelMonth],
    agreementResult,
  );
  return {
    labelMonth: r.label_month,
    together: r.together,
    sendiriMode: r.sendiri_mode,
    canPropose: r.can_propose,
    agreed: r.agreed && {
      id: r.agreed.id,
      note: r.agreed.note,
      proposedBy: r.agreed.proposed_by,
      approvedOn: r.agreed.approved_on,
    },
    open: r.open && {
      id: r.open.id,
      note: r.open.note,
      proposedBy: r.open.proposed_by,
      mine: r.open.mine,
    },
    prefillNote: r.prefill_note,
    myRemaining: r.my_remaining,
    members: r.members.map((m) => ({
      userId: m.user_id,
      name: m.name,
      isMe: m.is_me,
      deposited: m.deposited,
      agreed: m.agreed,
      proposed: m.proposed,
      prefill: m.prefill,
    })),
  };
}

async function moneyTx(
  c: pg.PoolClient,
  ctx: LedgerCtx,
  labelMonth: IsoDate,
): Promise<SharedMoney> {
  const r = await jsonTx(
    c,
    'select api.review_money(p_space_id => $1, p_label_month => $2::date) as r',
    [ctx.spaceId, labelMonth],
    moneyResult,
  );
  return {
    from: r.from,
    to: r.to,
    days: r.days,
    prevDays: r.prev_days,
    opening: r.opening,
    closing: r.closing,
    change: r.closing - r.opening,
    income: r.income,
    spending: r.spending,
    other: r.other,
    hasActivity: r.has_activity,
    members: r.members.map((m) => ({
      userId: m.user_id,
      name: m.name,
      isMe: m.user_id === ctx.userId,
      setoran: m.setoran,
      diambil: m.diambil,
      splitPaid: m.split_paid,
    })),
  };
}

async function changesTx(
  c: pg.PoolClient,
  ctx: LedgerCtx,
  labelMonth: IsoDate,
): Promise<CategoryChange[]> {
  const { rows } = await c.query<{ root_category_id: string; name: string; delta: string }>(
    `select k.root_category_id, k.name, k.delta
       from api.review_category_changes(p_space_id => $1, p_label_month => $2::date) k`,
    [ctx.spaceId, labelMonth],
  );
  return rows.map((r) => ({
    categoryId: r.root_category_id,
    name: r.name,
    delta: money.parse(r.delta),
  }));
}

export type ReviewPage =
  | { kind: 'biasa'; sendiriMode: boolean; data: ReviewData }
  | { kind: 'berdua'; data: ReviewBerduaData };

/**
 * Isi `/[ruang]/rencana/review`: Bersama yang benar-benar berdua = Review berdua (bawaan periode
 * yang baru selesai), selain itu (Pribadi, solo, mode Sendiri) Review bulanan seperti biasa.
 */
export async function loadReviewPage(
  ctx: LedgerCtx & { kind: 'personal' | 'shared' },
  params: { label?: string | string[] | undefined } = {},
): Promise<ReviewPage> {
  const { label } = parseLaporanParams({ label: params.label });
  return withLedger(ctx.pools, ctx.userId, ctx.spaceId, async (c) => {
    let sendiriMode = false;
    if (ctx.kind === 'shared') {
      const { current } = await resolveViewed(c, ctx, undefined, 'gajian');
      const now = await agreementTx(c, ctx, `${current}-01`);
      sendiriMode = now.sendiriMode;
      if (now.together) {
        const previous = addMonths(current, -1);
        const fallback = previous >= LAPORAN_EARLIEST ? previous : current;
        const viewed = label !== undefined && label <= current ? label : fallback;
        const viewedMonth: IsoDate = `${viewed}-01`;
        const review = await reviewTx(c, ctx, { label: viewed });
        const next = `${addMonths(viewed, 1)}-01`;
        const goals = await listGoalsTx(c, ctx);
        return {
          kind: 'berdua' as const,
          data: {
            review,
            money: await moneyTx(c, ctx, viewedMonth),
            changes: await changesTx(c, ctx, viewedMonth),
            viewed: await agreementTx(c, ctx, viewedMonth),
            next: next === now.labelMonth ? now : await agreementTx(c, ctx, next),
            goals: goals.goals
              .filter((g) => g.status === 'active')
              .map((g) => ({
                goalId: g.goalId,
                name: g.name,
                saved: g.saved,
                target: g.target,
              })),
            split: await sharedBalanceTx(c, ctx),
          },
        };
      }
    }
    return {
      kind: 'biasa' as const,
      sendiriMode,
      data: await reviewTx(c, ctx, { label: params.label, preferPrevious: true }),
    };
  });
}

/** Ajakan review: penanda dan tanggal saja, tanpa nominal atau catatan. */
export async function reviewPromptTx(c: pg.PoolClient, spaceId: string): Promise<ReviewPrompt> {
  const r = await jsonTx(
    c,
    'select api.review_prompt(p_space_id => $1) as r',
    [spaceId],
    promptResult,
  );
  return r.ready ? { ready: true, labelMonth: r.label_month, from: r.from, to: r.to } : r;
}

// ===== Tulis =====
export const proposeAgreementSchema = z.object({
  labelMonth: date,
  parts: z
    .array(
      z.object({
        userId: id,
        amount: z
          .number()
          .int()
          .min(0)
          .max(10 ** 13)
          .nullable(),
      }),
    )
    .length(2),
  note: z.string().trim().max(200),
  expectedOpen: id.nullable(),
  expectedAgreed: id.nullable(),
});
export const approveAgreementSchema = z.object({ agreementId: id });

const writeResult = z.object({ agreement_id: id, changed: z.boolean() });

export async function proposeAgreement(
  ctx: LedgerCtx,
  i: z.input<typeof proposeAgreementSchema>,
): Promise<{ changed: boolean }> {
  const v = proposeAgreementSchema.parse(i);
  const r = await callApi(
    ctx,
    null,
    `select api.propose_agreement(p_space_id => $1, p_label_month => $2::date, p_parts => $3::jsonb,
                                  p_note => $4, p_expected_open => $5::uuid,
                                  p_expected_agreed => $6::uuid) as r`,
    [
      ctx.spaceId,
      v.labelMonth,
      JSON.stringify(v.parts.map((p) => ({ user_id: p.userId, amount: p.amount }))),
      v.note === '' ? null : v.note,
      v.expectedOpen,
      v.expectedAgreed,
    ],
    writeResult,
  );
  return { changed: r.changed };
}

/** `withLedger` mengunci ke ruang konteks; DB yang menolak usulan di ruang tanpa keanggotaan. */
export async function approveAgreement(
  ctx: LedgerCtx,
  i: z.input<typeof approveAgreementSchema>,
): Promise<{ changed: boolean }> {
  const v = approveAgreementSchema.parse(i);
  const r = await callApi(
    ctx,
    null,
    'select api.approve_agreement(p_agreement_id => $1) as r',
    [v.agreementId],
    writeResult,
  );
  return { changed: r.changed };
}
