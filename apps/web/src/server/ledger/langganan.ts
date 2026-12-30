import 'server-only';
import type pg from 'pg';
import { z } from 'zod';
import type { IsoDate } from '@dompetku/domain';
import { yearlyAnniversary } from '@/features/rencana/bills';
import type { SubscriptionSuggestionVM, SubscriptionTotalsVM } from '@/features/rencana/types';
import { withLedger } from './retry';
import type { LedgerCtx } from './write';

/**
 * Deteksi langganan dan abaikan saran (S16 Task 4, diperluas 0171). Baca lewat
 * `api.detect_subscriptions` (INVOKER STABLE, hanya ruang ini, B13); tulis lewat
 * `api.dismiss_subscription` (DEFINER, idempoten). Seluruh angka uang (termasuk selisih harga naik
 * dan total perkiraan bulanan/tahunan) dihitung di SQL `bigint`.
 */

const MAX_AMOUNT = 10_000_000_000_000;

const suggestionRowSchema = z.object({
  name: z.string(),
  amount: z.number().int(),
  months: z.number().int(),
  last_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  day_of_month: z.number().int().min(1).max(31),
  category_id: z.guid().nullable(),
  account_id: z.guid().nullable(),
  cadence: z.enum(['monthly', 'yearly']),
  previous_amount: z.number().int().nullable(),
  price_diff: z.number().int().nullable(),
  est_monthly_total: z.number().int().min(0),
  est_yearly_total: z.number().int().min(0),
});

export const dismissSubscriptionSchema = z.object({
  name: z.string().trim().min(1).max(200),
  amount: z.number().int().min(1).max(MAX_AMOUNT),
});

export type DismissSubscriptionInput = z.infer<typeof dismissSubscriptionSchema>;

export interface DetectedSubscriptionsResult {
  items: SubscriptionSuggestionVM[];
  totals: SubscriptionTotalsVM | null;
}

export async function detectSubscriptionsWithTotalsTx(
  c: pg.PoolClient,
  ctx: LedgerCtx,
  today: IsoDate,
): Promise<DetectedSubscriptionsResult> {
  const { rows } = await c.query<Record<string, unknown>>(
    `select s.name, s.amount, s.months, to_char(s.last_on, 'YYYY-MM-DD') as last_on,
            s.day_of_month, s.category_id, s.account_id,
            s.cadence, s.previous_amount, s.price_diff,
            s.est_monthly_total, s.est_yearly_total
       from api.detect_subscriptions(p_space_id => $1) s`,
    [ctx.spaceId],
  );
  if (rows.length === 0) return { items: [], totals: null };
  const parsed = rows.map((raw) => suggestionRowSchema.parse(raw));
  const first = parsed[0];
  return {
    items: parsed.map((r) => ({
      name: r.name,
      amount: r.amount,
      months: r.months,
      lastOn: r.last_on,
      dayOfMonth: r.day_of_month,
      categoryId: r.category_id,
      accountId: r.account_id,
      cadence: r.cadence,
      previousAmount: r.previous_amount,
      priceDiff: r.price_diff,
      startsOn: r.cadence === 'yearly' ? yearlyAnniversary(r.last_on, today) : null,
    })),
    totals:
      first === undefined
        ? null
        : { monthly: first.est_monthly_total, yearly: first.est_yearly_total },
  };
}

export async function detectSubscriptionsTx(
  c: pg.PoolClient,
  ctx: LedgerCtx,
  today: IsoDate,
): Promise<SubscriptionSuggestionVM[]> {
  const res = await detectSubscriptionsWithTotalsTx(c, ctx, today);
  return res.items;
}

export async function dismissSubscription(
  ctx: LedgerCtx,
  input: DismissSubscriptionInput,
): Promise<{ dismissed: boolean }> {
  const v = dismissSubscriptionSchema.parse(input);
  return withLedger(ctx.pools, ctx.userId, ctx.spaceId, async (c) => {
    const { rows } = await c.query<{ r: { dismissed?: boolean } }>(
      `select api.dismiss_subscription(p_space_id => $1, p_name => $2, p_amount => $3::bigint) as r`,
      [ctx.spaceId, v.name, v.amount],
    );
    return { dismissed: rows[0]?.r.dismissed === true };
  });
}
