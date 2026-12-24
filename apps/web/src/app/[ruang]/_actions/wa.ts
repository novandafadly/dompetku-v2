'use server';

import type { ActionResult } from '@/features/ledger/types';
import { createWaLinkCode, unlinkWa as unlinkWaLink } from '@/server/wa/link';
import { updateWaReminders } from '@/server/wa/reminders';
import { accountContext, mutate, parseInput, query } from './context';
import { z } from 'zod';

/**
 * Server Action WhatsApp (endpoint publik; pola di `context.ts`). Tingkat akun: tanpa argumen,
 * user selalu dari sesi (`accountContext`). Kode hubung hanya ada di hasil action ini: tidak
 * disimpan dan tidak dilog (galat dilog tersamar oleh `query`, hanya nama galat atau SQLSTATE).
 * Fitur mati di server = `WaDisabledError` = `unknown`.
 */

/** Buat kode hubung 6 karakter (berlaku 10 menit); menimpa kode lama user ini. */
export async function createLinkCode(): Promise<ActionResult<{ code: string; expiresAt: string }>> {
  return query('createLinkCode', accountContext(), createWaLinkCode);
}

/** Putuskan nomor user ini (baris milik sendiri saja, lewat RLS); halaman dimuat ulang. */
export async function unlinkWa(): Promise<ActionResult<void>> {
  return mutate('unlinkWa', accountContext(), unlinkWaLink);
}

const reminderInput = z.object({
  billsEnabled: z.boolean().optional(),
  nudgeEnabled: z.boolean().optional(),
  showAmounts: z.boolean().optional(),
});

/** Ubah saklar pengingat milik sendiri (pengingat tagihan, ajakan mencatat, tampilkan nominal). Nomor belum terhubung: ditolak DB. */
export async function setWaReminders(input: {
  billsEnabled?: boolean;
  nudgeEnabled?: boolean;
  showAmounts?: boolean;
}): Promise<ActionResult<void>> {
  return mutate('setWaReminders', accountContext(), (ctx) =>
    updateWaReminders(ctx, parseInput(reminderInput, input)),
  );
}
