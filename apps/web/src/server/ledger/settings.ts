import 'server-only';
import { z } from 'zod';
import { withUser, type Pools } from '../db';

/**
 * Pengaturan pengguna (0154): mode ruang dan saklar Kas Terpisah. Tingkat akun: `userId` selalu dari
 * sesi, tidak pernah dari klien. Bawaan dihitung SQL (`api.get_user_settings`), bukan di sini.
 */

export interface SettingsCtx {
  pools: Pools;
  userId: string;
}

export interface UserSettingsVM {
  spaceMode: 'sendiri' | 'berdua';
  kasAktif: boolean;
}

interface SettingsRow {
  space_mode: 'sendiri' | 'berdua';
  kas_terpisah_aktif: boolean;
}

export async function getUserSettings(ctx: SettingsCtx): Promise<UserSettingsVM> {
  return withUser(ctx.pools.app, ctx.userId, async (c) => {
    const { rows } = await c.query<SettingsRow>(
      'select space_mode, kas_terpisah_aktif from api.get_user_settings()',
    );
    const r = rows[0];
    if (!r) throw new Error('api.get_user_settings tanpa baris');
    return { spaceMode: r.space_mode, kasAktif: r.kas_terpisah_aktif };
  });
}

export const updateSettingsSchema = z.object({
  spaceMode: z.enum(['sendiri', 'berdua']).optional(),
  kasAktif: z.boolean().optional(),
});

/** Perubahan sebagian: kunci yang tidak diisi tidak diubah. */
export async function updateUserSettings(
  ctx: SettingsCtx,
  input: z.input<typeof updateSettingsSchema>,
): Promise<UserSettingsVM> {
  const v = updateSettingsSchema.parse(input);
  return withUser(ctx.pools.app, ctx.userId, async (c) => {
    const { rows } = await c.query<{ r: SettingsRow }>(
      'select api.update_user_settings($1::text, $2::boolean) as r',
      [v.spaceMode ?? null, v.kasAktif ?? null],
    );
    const r = rows[0]?.r;
    if (!r) throw new Error('api.update_user_settings tanpa hasil');
    return { spaceMode: r.space_mode, kasAktif: r.kas_terpisah_aktif };
  });
}
