'use server';

import type { ActionResult } from '@/features/ledger/types';
import { getUserSettings, updateUserSettings, type UserSettingsVM } from '@/server/ledger/settings';
import { accountContext, mutate, query } from './context';

/** Server Action Pengaturan (endpoint publik; pola di `context.ts`). Tingkat akun, user dari sesi. */

export async function getSettingsAction(): Promise<ActionResult<UserSettingsVM>> {
  return query('getSettingsAction', accountContext(), getUserSettings);
}

export async function updateSettingsAction(input: {
  spaceMode?: 'sendiri' | 'berdua';
  kasAktif?: boolean;
}): Promise<ActionResult<UserSettingsVM>> {
  return mutate('updateSettingsAction', accountContext(), (ctx) => updateUserSettings(ctx, input));
}
