'use server';

import { z } from 'zod';
import type { Fur } from '@/components/ui/meong-fur';
import type { ActionResult } from '@/features/ledger/types';
import {
  dismissReminderSchema,
  updateReminderChannelSchema,
  updateReminderPrefsSchema,
  type ReminderPrefsVM,
} from '@/features/pengaturan/pengingat-aturan';
import { profileNameSchema, type ProfileVM } from '@/features/profil/aturan';
import {
  dismissInAppReminder,
  getReminderPrefs,
  updateReminderChannelPref,
  updateReminderPrefs,
} from '@/server/ledger/reminders';
import {
  cancelAccountDeletion,
  getPaydayInfo,
  getUserSettings,
  setPaydayRule,
  updateProfileName,
  updateUserSettings,
  type AccountClosureVM,
  type PaydayInfoVM,
  type UserSettingsVM,
} from '@/server/ledger/settings';
import { accountContext, actionContext, mutate, parseInput, query } from './context';

/** Server Action Pengaturan (endpoint publik; pola di `context.ts`). Tingkat akun, user dari sesi. */

export async function getSettingsAction(): Promise<ActionResult<UserSettingsVM>> {
  return query('getSettingsAction', accountContext(), getUserSettings);
}

export async function updateSettingsAction(input: {
  spaceMode?: 'sendiri' | 'berdua';
  kasAktif?: boolean;
  fur?: Fur;
}): Promise<ActionResult<UserSettingsVM>> {
  return mutate('updateSettingsAction', accountContext(), (ctx) => updateUserSettings(ctx, input));
}

export async function getReminderPrefsAction(): Promise<ActionResult<ReminderPrefsVM>> {
  return query('getReminderPrefsAction', accountContext(), getReminderPrefs);
}

export async function updateReminderPrefsAction(
  input: unknown,
): Promise<ActionResult<ReminderPrefsVM>> {
  return mutate('updateReminderPrefsAction', accountContext(), (ctx) =>
    updateReminderPrefs(ctx, parseInput(updateReminderPrefsSchema, input)),
  );
}

export async function updateReminderChannelPrefAction(
  input: unknown,
): Promise<ActionResult<ReminderPrefsVM>> {
  return mutate('updateReminderChannelPrefAction', accountContext(), (ctx) =>
    updateReminderChannelPref(ctx, parseInput(updateReminderChannelSchema, input)),
  );
}

export async function dismissInAppReminderAction(
  input: unknown,
): Promise<ActionResult<{ deliveryId: string }>> {
  return mutate('dismissInAppReminderAction', accountContext(), (ctx) =>
    dismissInAppReminder(ctx, parseInput(dismissReminderSchema, input).deliveryId),
  );
}

export async function cancelAccountDeletionAction(): Promise<ActionResult<AccountClosureVM>> {
  return mutate('cancelAccountDeletionAction', accountContext(), cancelAccountDeletion);
}

/** Ganti nama panggilan sendiri (halaman Profil). Nama pasangan tidak bisa dijangkau: tanpa id user. */
export async function updateProfileNameAction(input: {
  name: string;
}): Promise<ActionResult<ProfileVM>> {
  return mutate('updateProfileNameAction', accountContext(), (ctx) =>
    updateProfileName(ctx, parseInput(profileNameSchema, input)),
  );
}

const paydayInput = z.object({ rule: z.number().int().min(1).max(31).nullable() });

/** Tanggal gajian ruang ini (`ruang` dari klien di-resolve ke ruang milik user di server). */
export async function getPaydayInfoAction(ruang: unknown): Promise<ActionResult<PaydayInfoVM>> {
  return query('getPaydayInfoAction', actionContext(ruang), getPaydayInfo);
}

export async function setPaydayRuleAction(
  ruang: unknown,
  input: unknown,
): Promise<ActionResult<PaydayInfoVM>> {
  return mutate('setPaydayRuleAction', actionContext(ruang), (ctx) =>
    setPaydayRule(ctx, parseInput(paydayInput, input)),
  );
}
