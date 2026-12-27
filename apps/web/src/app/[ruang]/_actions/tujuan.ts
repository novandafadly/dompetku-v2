'use server';

import type { z } from 'zod';
import type { ActionResult } from '@/features/ledger/types';
import type { GoalLatest, GoalSharePreview, GoalStatus } from '@/features/tujuan/types';
import {
  archiveGoal,
  completeGoal,
  createGoal,
  createGoalSchema,
  goalIdSchema,
  loadGoalLatest,
  previewGoalShares,
  previewSharesSchema,
  restoreGoal,
  setGoalShares,
  setSharesSchema,
  stopGoalShares,
  stopSharesSchema,
  updateGoal,
  updateGoalSchema,
  type CreateGoalValue,
} from '@/server/ledger/tujuan';
import { actionContext, ledger, mutate, parseInput, query } from './context';

/**
 * Server Action Tujuan tabungan (S13; endpoint publik, pola di `context.ts`). Kedua ruang; di Bersama
 * semua anggota boleh menulis (K1). Galat = kode tanpa nominal/nama (`goal_exists`, `goal_not_reached`,
 * …); salinan dipilih UI (`features/tujuan/galat.ts`). `Urungkan` Selesaikan/Arsipkan = `restoreGoalAction`.
 */

/** Tujuan baru (`clientId` stabil per pembukaan sheet: klik ganda/Coba lagi = replay). */
export async function createGoalAction(
  ruang: unknown,
  input: z.input<typeof createGoalSchema>,
): Promise<ActionResult<CreateGoalValue>> {
  return mutate('createGoalAction', actionContext(ruang), async (ctx) =>
    createGoal(ledger(ctx), parseInput(createGoalSchema, input)),
  );
}

/** Ubah nama, target, tanggal target (`null` = hapus); dompet tidak bisa diganti. */
export async function updateGoalAction(
  ruang: unknown,
  input: z.input<typeof updateGoalSchema>,
): Promise<ActionResult<{ goalId: string }>> {
  return mutate('updateGoalAction', actionContext(ruang), async (ctx) =>
    updateGoal(ledger(ctx), parseInput(updateGoalSchema, input)),
  );
}

/** Keadaan terbaru satu tujuan (baca-saja): layar konflik lembar Ubah sesudah `goal_changed`. */
export async function loadGoalLatestAction(
  ruang: unknown,
  input: z.input<typeof goalIdSchema>,
): Promise<ActionResult<GoalLatest | null>> {
  return query('loadGoalLatestAction', actionContext(ruang), async (ctx) =>
    loadGoalLatest(ledger(ctx), parseInput(goalIdSchema, input)),
  );
}

/** Selesaikan tujuan yang tercapai (membebaskan dompet untuk tujuan baru). */
export async function completeGoalAction(
  ruang: unknown,
  input: z.input<typeof goalIdSchema>,
): Promise<ActionResult<{ goalId: string; status: GoalStatus }>> {
  return mutate('completeGoalAction', actionContext(ruang), async (ctx) =>
    completeGoal(ledger(ctx), parseInput(goalIdSchema, input)),
  );
}

/** Arsipkan tujuan (aktif atau selesai); bisa dipulihkan. */
export async function archiveGoalAction(
  ruang: unknown,
  input: z.input<typeof goalIdSchema>,
): Promise<ActionResult<{ goalId: string; status: GoalStatus }>> {
  return mutate('archiveGoalAction', actionContext(ruang), async (ctx) =>
    archiveGoal(ledger(ctx), parseInput(goalIdSchema, input)),
  );
}

/** Pulihkan tujuan selesai/arsip; juga `Urungkan` sesudah Selesaikan/Arsipkan. */
export async function restoreGoalAction(
  ruang: unknown,
  input: z.input<typeof goalIdSchema>,
): Promise<ActionResult<{ goalId: string; status: GoalStatus }>> {
  return mutate('restoreGoalAction', actionContext(ruang), async (ctx) =>
    restoreGoal(ledger(ctx), parseInput(goalIdSchema, input)),
  );
}

/** Pratinjau porsi Tujuan Bersama (baca-saja, rumus yang sama dengan simpan). */
export async function previewGoalSharesAction(
  ruang: unknown,
  input: z.input<typeof previewSharesSchema>,
): Promise<ActionResult<GoalSharePreview>> {
  return query('previewGoalSharesAction', actionContext(ruang), async (ctx) =>
    previewGoalShares(ledger(ctx), parseInput(previewSharesSchema, input)),
  );
}

/** Simpan porsi setoran (versi yang dilihat dikirim balik; bentrok = `goal_shares_changed`). */
export async function setGoalSharesAction(
  ruang: unknown,
  input: z.input<typeof setSharesSchema>,
): Promise<ActionResult<{ goalId: string; planId: string; changed: boolean }>> {
  return mutate('setGoalSharesAction', actionContext(ruang), async (ctx) =>
    setGoalShares(ledger(ctx), parseInput(setSharesSchema, input)),
  );
}

/** Hentikan porsi setoran yang dilihat. */
export async function stopGoalSharesAction(
  ruang: unknown,
  input: z.input<typeof stopSharesSchema>,
): Promise<ActionResult<{ goalId: string; stopped: boolean }>> {
  return mutate('stopGoalSharesAction', actionContext(ruang), async (ctx) =>
    stopGoalShares(ledger(ctx), parseInput(stopSharesSchema, input)),
  );
}
