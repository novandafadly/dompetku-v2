import 'server-only';
import { fullDateLabel, todayWIB } from '@dompetku/domain';
import { z } from 'zod';
import { withUser, type Pools } from '../db';
import { background } from '../auth/background';
import { authService } from '../auth/next';

/**
 * Keluar dari Bersama (0175). Pisah dikerjakan satu transaksi di SQL (`api.leave_shared`,
 * `api.remove_partner`); surat pemberitahuan dikirim di latar SESUDAH transaksi selesai, sehingga
 * gagal kirim tidak membatalkan perpisahan. Isi surat hanya siapa dan kapan.
 */
export interface KeluarCtx {
  pools: Pools;
  userId: string;
  spaceId: string;
}

const money = z.coerce.number().int();

const overviewSchema = z.object({
  paired: z.boolean(),
  is_owner: z.boolean(),
  partner: z.object({ user_id: z.string(), name: z.string() }).nullable(),
  accounts: z.array(z.object({ name: z.string(), balance: money })),
  total_balance: money,
  splits: z.object({
    split_count: money,
    settlement_count: money,
    amount: money.nullable(),
    debtor_id: z.string().nullable(),
    creditor_id: z.string().nullable(),
    pending: z.array(z.object({ settlement_id: z.string(), amount: money })),
  }),
});

export interface LeaveOverviewVM {
  paired: boolean;
  isOwner: boolean;
  partnerName: string | null;
  accounts: { name: string; balance: number }[];
  totalBalance: number;
  /** Patungan belum lunas: jumlah yang masih harus dibayar satu orang ke yang lain (0 = lunas). */
  unsettledAmount: number;
  /** Pelunasan yang sudah dikirim tetapi belum diterima. */
  pendingSettlements: number;
}

export async function getLeaveOverview(ctx: KeluarCtx): Promise<LeaveOverviewVM> {
  return withUser(ctx.pools.app, ctx.userId, async (c) => {
    const { rows } = await c.query<{ r: unknown }>('select api.leave_overview($1) as r', [
      ctx.spaceId,
    ]);
    const r = overviewSchema.parse(rows[0]?.r);
    return {
      paired: r.paired,
      isOwner: r.is_owner,
      partnerName: r.partner?.name ?? null,
      accounts: r.accounts.map((a) => ({ name: a.name, balance: a.balance })),
      totalBalance: r.total_balance,
      unsettledAmount: r.splits.amount ?? 0,
      pendingSettlements: r.splits.pending.length,
    };
  });
}

const resultSchema = z.object({
  status: z.enum(['separated', 'released', 'already']),
  archive_space_id: z.string().optional(),
  notice: z
    .object({ email: z.string(), name: z.string(), by_name: z.string(), closed_at: z.string() })
    .nullish(),
});

export interface SeparationVM {
  status: 'separated' | 'released' | 'already';
  archiveSpaceId: string | null;
}

function dateLabel(iso: string): string {
  return fullDateLabel(todayWIB(new Date(iso)));
}

async function separate(ctx: KeluarCtx, fn: 'api.leave_shared' | 'api.remove_partner') {
  const res = await withUser(ctx.pools.app, ctx.userId, async (c) => {
    const { rows } = await c.query<{ r: unknown }>(`select ${fn}($1) as r`, [ctx.spaceId]);
    return resultSchema.parse(rows[0]?.r);
  });
  const n = res.notice;
  if (n) {
    // Sesudah commit, di latar: surat gagal terkirim tidak membatalkan perpisahan.
    background(authService().sendSeparationNotice(n.email, n.by_name, dateLabel(n.closed_at)));
  }
  return {
    status: res.status,
    archiveSpaceId: res.archive_space_id ?? null,
  } satisfies SeparationVM;
}

export function leaveShared(ctx: KeluarCtx): Promise<SeparationVM> {
  return separate(ctx, 'api.leave_shared');
}

export function removePartner(ctx: KeluarCtx): Promise<SeparationVM> {
  return separate(ctx, 'api.remove_partner');
}

const archivesSchema = z.array(
  z.object({
    space_id: z.string(),
    closed_at: z.string(),
    reason: z.string(),
    closed_by_me: z.boolean(),
    members: z.array(z.object({ user_id: z.string(), name: z.string() })),
  }),
);

export interface ArchiveVM {
  spaceId: string;
  closedAt: string;
  reason: string;
  closedByMe: boolean;
  members: string[];
}

export async function listArchives(ctx: Omit<KeluarCtx, 'spaceId'>): Promise<ArchiveVM[]> {
  return withUser(ctx.pools.app, ctx.userId, async (c) => {
    const { rows } = await c.query<{ r: unknown }>('select api.list_archives() as r');
    return archivesSchema.parse(rows[0]?.r).map((a) => ({
      spaceId: a.space_id,
      closedAt: a.closed_at,
      reason: a.reason,
      closedByMe: a.closed_by_me,
      members: a.members.map((m) => m.name),
    }));
  });
}

const noticesSchema = z.array(
  z.object({
    id: z.string(),
    archive_space_id: z.string(),
    at: z.string(),
    by_name: z.string().nullable(),
  }),
);

export interface SeparationNoticeVM {
  id: string;
  archiveSpaceId: string;
  byName: string;
  dateLabel: string;
}

export async function listSeparationNotices(
  ctx: Omit<KeluarCtx, 'spaceId'>,
): Promise<SeparationNoticeVM[]> {
  return withUser(ctx.pools.app, ctx.userId, async (c) => {
    const { rows } = await c.query<{ r: unknown }>('select api.separation_notices() as r');
    return noticesSchema.parse(rows[0]?.r).map((n) => ({
      id: n.id,
      archiveSpaceId: n.archive_space_id,
      byName: n.by_name ?? 'Pasanganmu',
      dateLabel: dateLabel(n.at),
    }));
  });
}

export async function ackSeparationNotice(
  ctx: Omit<KeluarCtx, 'spaceId'>,
  id: string,
): Promise<void> {
  await withUser(ctx.pools.app, ctx.userId, (c) =>
    c.query('select api.ack_separation_notice($1::uuid)', [id]),
  );
}

/** Akun yang sudah ada bergabung ke pasangan lewat tautan undangan. Token mentah → hash di SQL. */
export async function joinPartner(
  ctx: Omit<KeluarCtx, 'spaceId'>,
  tokenHash: Buffer,
): Promise<{ archived: boolean }> {
  return withUser(ctx.pools.app, ctx.userId, async (c) => {
    const { rows } = await c.query<{ r: unknown }>('select api.join_partner($1::bytea) as r', [
      tokenHash,
    ]);
    const r = z.object({ archived: z.boolean() }).parse(rows[0]?.r);
    return { archived: r.archived };
  });
}
