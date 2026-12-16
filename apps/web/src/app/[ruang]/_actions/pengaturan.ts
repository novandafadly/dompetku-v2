'use server';

import type { Fur } from '@/components/ui/meong-fur';
import type { ActionResult } from '@/features/ledger/types';
import {
  cancelAccountDeletion,
  getUserSettings,
  updateUserSettings,
  type AccountClosureVM,
  type UserSettingsVM,
} from '@/server/ledger/settings';
import { accountContext, mutate, query } from './context';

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

export async function cancelAccountDeletionAction(): Promise<ActionResult<AccountClosureVM>> {
  return mutate('cancelAccountDeletionAction', accountContext(), cancelAccountDeletion);
}
