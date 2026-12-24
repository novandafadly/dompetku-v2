import 'server-only';
import { nowTimeWIB, todayWIB, weekdayDateLabel } from '@dompetku/domain';
import { z } from 'zod';
import { withUser } from '../db';
import type { WaCtx } from './link';

/**
 * Pengaturan pengingat WhatsApp milik user yang masuk (PR 4 Pengingat WhatsApp). Semua kueri lewat
 * `withUser` (RLS baris sendiri, `api.get/update_wa_reminder_prefs`); tidak ada id user dari klien.
 */

export type LastSendStatus = 'sent' | 'failed' | 'unknown';

export interface WaReminderState {
  /** Nomor terhubung; tanpa itu sakelar tidak bisa dinyalakan. */
  linked: boolean;
  billsEnabled: boolean;
  nudgeEnabled: boolean;
  showAmounts: boolean;
  /** Pengingat terakhir (tagihan atau ajakan) yang sudah diproses pengirim (waktu WIB sudah diformat). */
  last: { status: LastSendStatus; label: string } | null;
}

const prefsRow = z.object({
  bills_enabled: z.boolean(),
  nudge_enabled: z.boolean(),
  show_amounts: z.boolean(),
  linked: z.boolean(),
});

const lastRow = z.object({
  status: z.enum(['sent', 'failed', 'unknown']),
  at: z.date(),
});

/** "Kam, 24 Des, 08.01 WIB". */
export function formatSendTime(at: Date): string {
  return `${weekdayDateLabel(todayWIB(at))}, ${nowTimeWIB(at)} WIB`;
}

export async function loadWaReminders(ctx: WaCtx): Promise<WaReminderState> {
  return withUser(ctx.pools.app, ctx.userId, async (client) => {
    const prefs = await client.query(
      'select bills_enabled, nudge_enabled, show_amounts, linked from api.get_wa_reminder_prefs()',
    );
    const p = prefsRow.parse(prefs.rows[0]);
    const last = await client.query(
      `select status, coalesce(claimed_at, send_after) as at
         from app.wa_outbox
        where status in ('sent', 'failed', 'unknown')
        order by coalesce(claimed_at, send_after) desc
        limit 1`,
    );
    const l = last.rows[0] === undefined ? null : lastRow.parse(last.rows[0]);
    return {
      linked: p.linked,
      billsEnabled: p.bills_enabled,
      nudgeEnabled: p.nudge_enabled,
      showAmounts: p.show_amounts,
      last: l === null ? null : { status: l.status, label: formatSendTime(l.at) },
    };
  });
}

export interface WaReminderInput {
  billsEnabled?: boolean | undefined;
  nudgeEnabled?: boolean | undefined;
  showAmounts?: boolean | undefined;
}

/** Mengubah saklar milik sendiri; yang tidak diberikan tidak berubah. Menyalakan tanpa nomor = DK422. */
export async function updateWaReminders(ctx: WaCtx, input: WaReminderInput): Promise<void> {
  await withUser(ctx.pools.app, ctx.userId, async (client) => {
    await client.query('select api.update_wa_reminder_prefs($1, $2, $3)', [
      input.billsEnabled ?? null,
      input.nudgeEnabled ?? null,
      input.showAmounts ?? null,
    ]);
  });
}
