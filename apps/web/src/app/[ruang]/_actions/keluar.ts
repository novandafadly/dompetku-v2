'use server';

import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { ActionResult } from '@/features/ledger/types';
import {
  ackSeparationNotice,
  getLeaveOverview,
  joinPartner,
  leaveShared,
  removePartner,
  type LeaveOverviewVM,
  type SeparationVM,
} from '@/server/ledger/keluar';
import { accountContext, actionContext, ledger, mutate, parseInput, query } from './context';

/**
 * Keluar dari Bersama (0175). Klien mengirim slug `bersama`; ruang Pribadi ditolak SQL (`space_not_found`).
 * Klien tidak pernah mengirim id ruang.
 * Pasangan yang keluar sendiri dan pemilik yang mengeluarkan pasangan berakhir sama (SQL satu transaksi).
 */

export async function getLeaveOverviewAction(
  ruang: unknown,
): Promise<ActionResult<LeaveOverviewVM>> {
  return query('getLeaveOverviewAction', actionContext(ruang), (ctx) =>
    getLeaveOverview(ledger(ctx)),
  );
}

export async function leaveSharedAction(ruang: unknown): Promise<ActionResult<SeparationVM>> {
  return mutate('leaveSharedAction', actionContext(ruang), (ctx) => leaveShared(ledger(ctx)));
}

export async function removePartnerAction(ruang: unknown): Promise<ActionResult<SeparationVM>> {
  return mutate('removePartnerAction', actionContext(ruang), (ctx) => removePartner(ledger(ctx)));
}

const noticeInput = z.object({ id: z.string().uuid() });

export async function ackSeparationNoticeAction(
  input: unknown,
): Promise<ActionResult<{ id: string }>> {
  return mutate('ackSeparationNoticeAction', accountContext(), async (ctx) => {
    const v = parseInput(noticeInput, input);
    await ackSeparationNotice(ctx, v.id);
    return { id: v.id };
  });
}

const joinInput = z.object({ token: z.string().min(8).max(200) });

/** Akun yang sudah ada menerima undangan pasangan. Galat dari SQL sama untuk token salah/email lain. */
export async function joinPartnerAction(
  input: unknown,
): Promise<ActionResult<{ archived: boolean }>> {
  return mutate('joinPartnerAction', accountContext(), async (ctx) => {
    const v = parseInput(joinInput, input);
    return joinPartner(ctx, createHash('sha256').update(v.token.trim(), 'utf8').digest());
  });
}
