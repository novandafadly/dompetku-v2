'use server';

import type { Fur } from '@/components/ui/meong-fur';
import type { ActionResult } from '@/features/ledger/types';
import { profileNameSchema, type ProfileVM } from '@/features/profil/aturan';
import {
  cancelAccountDeletion,
  getUserSettings,
  updateProfileName,
  updateUserSettings,
  type AccountClosureVM,
  type UserSettingsVM,
} from '@/server/ledger/settings';
import { accountContext, mutate, parseInput, query } from './context';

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

/** Ganti nama panggilan sendiri (halaman Profil). Nama pasangan tidak bisa dijangkau: tanpa id user. */
export async function updateProfileNameAction(input: {
  name: string;
}): Promise<ActionResult<ProfileVM>> {
  return mutate('updateProfileNameAction', accountContext(), (ctx) =>
    updateProfileName(ctx, parseInput(profileNameSchema, input)),
  );
}
