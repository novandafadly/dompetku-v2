import 'server-only';
import type { Route } from 'next';
import type pg from 'pg';
import type {
  ExternalReminderChannel,
  InAppBillReminderVM,
  ReminderChannelPrefVM,
  ReminderPrefsVM,
  ReminderTimezone,
} from '@/features/pengaturan/pengingat-aturan';
import { withUser } from '../db';
import type { SettingsCtx } from './settings';

interface PrefRow {
  timezone: ReminderTimezone;
  quiet_start: string;
  quiet_end: string;
  max_per_day: number;
  show_amounts: boolean;
  in_app_bills_h1: boolean;
  channels: Partial<
    Record<
      ExternalReminderChannel,
      {
        enabled: boolean;
        show_sensitive_details: boolean;
        consented_at: string | null;
        revoked_at: string | null;
      }
    >
  >;
}

interface DeliveryRow {
  delivery_id: string;
  space_id: string;
  space_kind: 'personal' | 'shared';
  bill_id: string;
  occurrence_id: string;
  name: string;
  amount: string | null;
  due_on: string;
  delivered_at: string;
  days_until: number;
}

function hhmm(raw: string): string {
  return raw.slice(0, 5);
}

function mapChannel(c?: {
  enabled: boolean;
  show_sensitive_details: boolean;
  consented_at: string | null;
  revoked_at: string | null;
}): ReminderChannelPrefVM {
  return {
    enabled: c?.enabled === true,
    showSensitiveDetails: c?.show_sensitive_details === true,
    consentedAt: c?.consented_at ?? null,
    revokedAt: c?.revoked_at ?? null,
  };
}

function mapPrefs(row?: PrefRow): ReminderPrefsVM {
  if (!row) {
    return {
      timezone: 'Asia/Jakarta',
      quietStart: '21:00',
      quietEnd: '08:00',
      maxPerDay: 10,
      showAmounts: true,
      inAppBillsH1: true,
      channels: {
        email: mapChannel(),
        web_push: mapChannel(),
      },
    };
  }
  return {
    timezone: row.timezone,
    quietStart: hhmm(row.quiet_start),
    quietEnd: hhmm(row.quiet_end),
    maxPerDay: row.max_per_day,
    showAmounts: row.show_amounts,
    inAppBillsH1: row.in_app_bills_h1,
    channels: {
      email: mapChannel(row.channels.email),
      web_push: mapChannel(row.channels.web_push),
    },
  };
}

function mapDelivery(r: DeliveryRow): InAppBillReminderVM {
  return {
    deliveryId: r.delivery_id,
    spaceId: r.space_id,
    spaceKind: r.space_kind,
    billId: r.bill_id,
    occurrenceId: r.occurrence_id,
    name: r.name,
    amount: r.amount === null ? null : Number(r.amount),
    dueOn: r.due_on,
    deliveredAt: r.delivered_at,
    daysUntil: r.days_until,
  };
}

/** Preferensi pengingat akun pemanggil (waktu lokal, jam tenang, frekuensi, kanal). */
export function getReminderPrefs(ctx: SettingsCtx): Promise<ReminderPrefsVM> {
  return withUser(ctx.pools.app, ctx.userId, async (c) => {
    const { rows } = await c.query<PrefRow>(
      `select timezone, quiet_start::text, quiet_end::text, max_per_day,
              show_amounts, in_app_bills_h1, channels
         from api.get_reminder_prefs()`,
    );
    return mapPrefs(rows[0]);
  });
}

export function updateReminderPrefs(
  ctx: SettingsCtx,
  patch: {
    timezone?: ReminderTimezone | undefined;
    quietStart?: string | undefined;
    quietEnd?: string | undefined;
    maxPerDay?: number | undefined;
    showAmounts?: boolean | undefined;
    inAppBillsH1?: boolean | undefined;
  },
): Promise<ReminderPrefsVM> {
  return withUser(ctx.pools.app, ctx.userId, async (c) => {
    await c.query(
      'select api.update_reminder_prefs($1::text, $2::time, $3::time, $4::int, $5::boolean, $6::boolean)',
      [
        patch.timezone ?? null,
        patch.quietStart ?? null,
        patch.quietEnd ?? null,
        patch.maxPerDay ?? null,
        patch.showAmounts ?? null,
        patch.inAppBillsH1 ?? null,
      ],
    );
    const { rows } = await c.query<PrefRow>(
      `select timezone, quiet_start::text, quiet_end::text, max_per_day,
              show_amounts, in_app_bills_h1, channels
         from api.get_reminder_prefs()`,
    );
    return mapPrefs(rows[0]);
  });
}

export function updateReminderChannelPref(
  ctx: SettingsCtx,
  input: {
    channel: ExternalReminderChannel;
    enabled?: boolean | undefined;
    showSensitiveDetails?: boolean | undefined;
    consent?: boolean | undefined;
  },
): Promise<ReminderPrefsVM> {
  return withUser(ctx.pools.app, ctx.userId, async (c) => {
    await c.query(
      'select api.update_reminder_channel_pref($1::text, $2::boolean, $3::boolean, $4::boolean)',
      [
        input.channel,
        input.enabled ?? null,
        input.showSensitiveDetails ?? null,
        input.consent ?? null,
      ],
    );
    const { rows } = await c.query<PrefRow>(
      `select timezone, quiet_start::text, quiet_end::text, max_per_day,
              show_amounts, in_app_bills_h1, channels
         from api.get_reminder_prefs()`,
    );
    return mapPrefs(rows[0]);
  });
}

/** Membaca pengingat H-1 dalam aplikasi di dalam transaksi `withUser` yang sudah terbuka. */
export async function listInAppRemindersTx(
  c: pg.PoolClient,
  spaceId: string | null = null,
): Promise<InAppBillReminderVM[]> {
  const { rows } = await c.query<DeliveryRow>(
    `select delivery_id, space_id, space_kind, bill_id, occurrence_id,
            name, amount::text, due_on::text, delivered_at::text, days_until
       from api.list_in_app_reminders($1::uuid)`,
    [spaceId],
  );
  return rows.map(mapDelivery);
}

/** Jumlah pengingat yang tersembunyi batas harian tetapi tagihannya belum lewat (di dalam `withUser`). */
export async function hiddenInAppRemindersTx(
  c: pg.PoolClient,
  spaceId: string | null = null,
): Promise<number> {
  const { rows } = await c.query<{ n: number }>(
    'select api.hidden_in_app_reminders($1::uuid) as n',
    [spaceId],
  );
  return rows[0]?.n ?? 0;
}

/** Daftar pengingat H-1 aktif dalam aplikasi; cek ulang tagihan & keanggotaan dilakukan SQL. */
export function listInAppReminders(
  ctx: SettingsCtx,
  spaceId: string | null = null,
): Promise<InAppBillReminderVM[]> {
  return withUser(ctx.pools.app, ctx.userId, (c) => listInAppRemindersTx(c, spaceId));
}

/** Menutup satu pengingat H-1 dalam aplikasi milik pengguna pemanggil. */
export function dismissInAppReminder(
  ctx: SettingsCtx,
  deliveryId: string,
): Promise<{ deliveryId: string }> {
  return withUser(ctx.pools.app, ctx.userId, async (c) => {
    await c.query('select api.dismiss_in_app_reminder($1::uuid)', [deliveryId]);
    return { deliveryId };
  });
}

/**
 * Tautan aman menuju daftar Tagihan pada ruang terkait: tanpa nominal, tanpa nama tagihan di URL.
 * Saat dibuka, `ruangContext` (`requireDataUser` → `resolveSpace`) memeriksa ulang hak ruang.
 */
export function buildReminderHref(spaceKind: 'personal' | 'shared', query = ''): Route {
  const ruang = spaceKind === 'shared' ? 'bersama' : 'pribadi';
  const sp = new URLSearchParams(query.startsWith('?') ? query.slice(1) : query);
  sp.set('bagian', 'tagihan');
  return `/${ruang}/rencana?${sp.toString()}` as Route;
}
