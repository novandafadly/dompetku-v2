'use server';

import type { z } from 'zod';
import type { ActionResult } from '@/features/ledger/types';
import {
  approveAgreement,
  approveAgreementSchema,
  proposeAgreement,
  proposeAgreementSchema,
} from '@/server/ledger/review-berdua';
import { actionContext, ledger, mutate, parseInput } from './context';

/** Usulkan setoran satu periode; berlaku hanya sesudah pasangan menyetujui. */
export async function proposeAgreementAction(
  ruang: unknown,
  input: z.input<typeof proposeAgreementSchema>,
): Promise<ActionResult<{ changed: boolean }>> {
  return mutate('proposeAgreementAction', actionContext(ruang), async (ctx) =>
    proposeAgreement(ledger(ctx), parseInput(proposeAgreementSchema, input)),
  );
}

export async function approveAgreementAction(
  ruang: unknown,
  input: z.input<typeof approveAgreementSchema>,
): Promise<ActionResult<{ changed: boolean }>> {
  return mutate('approveAgreementAction', actionContext(ruang), async (ctx) =>
    approveAgreement(ledger(ctx), parseInput(approveAgreementSchema, input)),
  );
}
