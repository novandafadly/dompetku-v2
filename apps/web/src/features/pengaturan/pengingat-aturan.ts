import { z } from 'zod';

/** Zona waktu Indonesia yang didukung preferensi pengingat. */
export const REMINDER_TIMEZONES = ['Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura'] as const;
export type ReminderTimezone = (typeof REMINDER_TIMEZONES)[number];

/** Kanal eksternal resmi (tahap berikutnya: email & Web Push). OpenWA sengaja tidak termasuk. */
export const EXTERNAL_REMINDER_CHANNELS = ['email', 'web_push'] as const;
export type ExternalReminderChannel = (typeof EXTERNAL_REMINDER_CHANNELS)[number];

export interface ReminderChannelPrefVM {
  enabled: boolean;
  showSensitiveDetails: boolean;
  consentedAt: string | null;
  revokedAt: string | null;
}

export interface ReminderPrefsVM {
  timezone: ReminderTimezone;
  /** Format `HH:MM` waktu lokal. */
  quietStart: string;
  /** Format `HH:MM` waktu lokal. */
  quietEnd: string;
  maxPerDay: number;
  /** Tampilkan nominal di pengingat dalam aplikasi. */
  showAmounts: boolean;
  /** Pengingat tagihan H-1 di aplikasi. */
  inAppBillsH1: boolean;
  channels: Record<ExternalReminderChannel, ReminderChannelPrefVM>;
}

export interface InAppBillReminderVM {
  deliveryId: string;
  spaceId: string;
  spaceKind: 'personal' | 'shared';
  billId: string;
  occurrenceId: string;
  name: string;
  /** `null` bila pengguna menyembunyikan nominal di pengingat. */
  amount: number | null;
  dueOn: string;
  deliveredAt: string;
  /** Selisih hari kalender jatuh tempo terhadap hari ini di zona waktu pengguna (0 = hari ini). */
  daysUntil: number;
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

export const updateReminderPrefsSchema = z
  .object({
    timezone: z.enum(REMINDER_TIMEZONES).optional(),
    quietStart: z.string().regex(HHMM, 'Format jam tenang tidak valid.').optional(),
    quietEnd: z.string().regex(HHMM, 'Format jam tenang tidak valid.').optional(),
    maxPerDay: z.number().int().min(1).max(20).optional(),
    showAmounts: z.boolean().optional(),
    inAppBillsH1: z.boolean().optional(),
  })
  .refine(
    (v) => v.quietStart === undefined || v.quietEnd === undefined || v.quietStart !== v.quietEnd,
    { message: 'Jam mulai dan selesai jam tenang harus berbeda.', path: ['quietEnd'] },
  );

export const updateReminderChannelSchema = z.object({
  channel: z.enum(EXTERNAL_REMINDER_CHANNELS),
  enabled: z.boolean().optional(),
  showSensitiveDetails: z.boolean().optional(),
  consent: z.boolean().optional(),
});

export const dismissReminderSchema = z.object({
  deliveryId: z.uuid(),
});
