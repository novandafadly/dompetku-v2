import 'server-only';
import { cache } from 'react';
import { z } from 'zod';
import { FUR_IDS, type Fur } from '@/components/ui/meong-fur';
import { profileNameSchema, type ProfileVM } from '@/features/profil/aturan';
import { withUser, type Pools } from '../db';

/**
 * Pengaturan pengguna (0154, 0156): mode ruang, saklar Kas Terpisah, bulu kucing Pribadi. Tingkat akun: `userId` selalu dari
 * sesi, tidak pernah dari klien. Bawaan dihitung SQL (`api.get_user_settings`), bukan di sini.
 */

export interface SettingsCtx {
  pools: Pools;
  userId: string;
}

export interface UserSettingsVM {
  spaceMode: 'sendiri' | 'berdua';
  kasAktif: boolean;
  fur: Fur;
}

interface SettingsRow {
  space_mode: 'sendiri' | 'berdua';
  kas_terpisah_aktif: boolean;
  fur: Fur;
}

function toVM(r: SettingsRow): UserSettingsVM {
  return { spaceMode: r.space_mode, kasAktif: r.kas_terpisah_aktif, fur: r.fur };
}

export async function getUserSettings(ctx: SettingsCtx): Promise<UserSettingsVM> {
  return withUser(ctx.pools.app, ctx.userId, async (c) => {
    const { rows } = await c.query<SettingsRow>(
      'select space_mode, kas_terpisah_aktif, fur from api.get_user_settings()',
    );
    const r = rows[0];
    if (!r) throw new Error('api.get_user_settings tanpa baris');
    return toVM(r);
  });
}

export const updateSettingsSchema = z.object({
  spaceMode: z.enum(['sendiri', 'berdua']).optional(),
  kasAktif: z.boolean().optional(),
  fur: z.enum(FUR_IDS).optional(),
});

/** Perubahan sebagian: kunci yang tidak diisi tidak diubah. */
export async function updateUserSettings(
  ctx: SettingsCtx,
  input: z.input<typeof updateSettingsSchema>,
): Promise<UserSettingsVM> {
  const v = updateSettingsSchema.parse(input);
  return withUser(ctx.pools.app, ctx.userId, async (c) => {
    const { rows } = await c.query<{ r: SettingsRow }>(
      'select api.update_user_settings($1::text, $2::boolean, $3::text) as r',
      [v.spaceMode ?? null, v.kasAktif ?? null, v.fur ?? null],
    );
    const r = rows[0]?.r;
    if (!r) throw new Error('api.update_user_settings tanpa hasil');
    return toVM(r);
  });
}

export async function getProfile(ctx: SettingsCtx): Promise<ProfileVM | null> {
  return withUser(ctx.pools.app, ctx.userId, async (c) => {
    const { rows } = await c.query<{ display_name: string; initial: string }>(
      'select display_name, initial from app.profiles where user_id = (select app.current_user_id())',
    );
    const r = rows[0];
    return r ? { displayName: r.display_name, initial: r.initial } : null;
  });
}

const profileResultSchema = z.object({ display_name: z.string(), initial: z.string() });

/** Ganti nama panggilan sendiri; `initial` ikut berubah di SQL (satu pernyataan). */
export async function updateProfileName(
  ctx: SettingsCtx,
  input: z.input<typeof profileNameSchema>,
): Promise<ProfileVM> {
  const v = profileNameSchema.parse(input);
  return withUser(ctx.pools.app, ctx.userId, async (c) => {
    const { rows } = await c.query<{ r: unknown }>(
      'select api.update_profile_name($1::text) as r',
      [v.name],
    );
    const r = profileResultSchema.parse(rows[0]?.r);
    return { displayName: r.display_name, initial: r.initial };
  });
}

/** Tanggal gajian satu ruang (0173). Tanggal berupa ISO `YYYY-MM-DD`; dihitung SQL. */
export interface PaydayInfoVM {
  rule: number | null;
  /** Anggota ruang boleh mengubah (aturan satu tempat di SQL: `private.may_set_payday`). */
  canChange: boolean;
  /** Tanpa anggaran/tagihan: perubahan berlaku langsung. */
  immediate: boolean;
  pending: { rule: number | null; effectiveLabel: string; firstPayday: string } | null;
  period: { startsOn: string; endsOn: string };
}

const paydayInfoSchema = z.object({
  rule: z.number().int().nullable(),
  can_change: z.boolean(),
  immediate: z.boolean(),
  pending: z
    .object({
      rule: z.number().int().nullable(),
      effective_label: z.string(),
      first_payday: z.string(),
    })
    .nullable(),
  period: z.object({ starts_on: z.string(), ends_on: z.string() }),
});

export async function getPaydayInfo(ctx: SettingsCtx & { spaceId: string }): Promise<PaydayInfoVM> {
  return withUser(ctx.pools.app, ctx.userId, async (c) => {
    const { rows } = await c.query<{ r: unknown }>('select api.payday_rule_info($1) as r', [
      ctx.spaceId,
    ]);
    const r = paydayInfoSchema.parse(rows[0]?.r);
    return {
      rule: r.rule,
      canChange: r.can_change,
      immediate: r.immediate,
      pending: r.pending
        ? {
            rule: r.pending.rule,
            effectiveLabel: r.pending.effective_label,
            firstPayday: r.pending.first_payday,
          }
        : null,
      period: { startsOn: r.period.starts_on, endsOn: r.period.ends_on },
    };
  });
}

const setPaydaySchema = z.object({ rule: z.number().int().min(1).max(31).nullable() });

export async function setPaydayRule(
  ctx: SettingsCtx & { spaceId: string },
  input: z.input<typeof setPaydaySchema>,
): Promise<PaydayInfoVM> {
  const v = setPaydaySchema.parse(input);
  await withUser(ctx.pools.app, ctx.userId, (c) =>
    c.query('select api.set_payday_rule($1, $2::smallint)', [ctx.spaceId, v.rule]),
  );
  return getPaydayInfo(ctx);
}

export interface AccountClosureVM {
  status: 'none' | 'pending' | 'cancelled';
  /** Tanggal ISO (UTC) penghapusan permanen; null bila tidak ada permintaan aktif. */
  purgeAfter: string | null;
}

/** Status penghapusan akun (0155). Tingkat akun. */
export async function getAccountClosure(ctx: SettingsCtx): Promise<AccountClosureVM> {
  return withUser(ctx.pools.app, ctx.userId, async (c) => {
    const { rows } = await c.query<{
      status: AccountClosureVM['status'];
      purge_after: Date | null;
    }>('select status, purge_after from api.get_account_closure()');
    const r = rows[0];
    if (!r) throw new Error('api.get_account_closure tanpa baris');
    return {
      status: r.status,
      purgeAfter: r.status === 'pending' && r.purge_after ? r.purge_after.toISOString() : null,
    };
  });
}

/** Batalkan penghapusan akun yang masih dalam masa tenggang. */
export async function cancelAccountDeletion(ctx: SettingsCtx): Promise<AccountClosureVM> {
  await withUser(ctx.pools.app, ctx.userId, (c) => c.query('select api.cancel_account_deletion()'));
  return getAccountClosure(ctx);
}

/**
 * Nama tampilan akun untuk sapaan di header (`app.profiles.display_name`, kebijakan `own_read`:
 * hanya baris sendiri). Dibungkus `cache` per request: layout dan halaman Beranda memintanya
 * bersamaan tanpa dua perjalanan ke DB. Kosong = tanpa sapaan (tidak pernah mengarang nama).
 */
const displayNameOf = cache((userId: string, pools: Pools) => readDisplayName({ pools, userId }));

export function getDisplayName(ctx: SettingsCtx): Promise<string | null> {
  return displayNameOf(ctx.userId, ctx.pools);
}

async function readDisplayName(ctx: SettingsCtx): Promise<string | null> {
  return withUser(ctx.pools.app, ctx.userId, async (c) => {
    const { rows } = await c.query<{ display_name: string }>(
      'select display_name from app.profiles where user_id = (select app.current_user_id())',
    );
    const name = rows[0]?.display_name.trim();
    return name === undefined || name === '' ? null : name;
  });
}
