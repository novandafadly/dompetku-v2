import 'server-only';
import { z } from 'zod';
import { toCsv, type ExportRow } from './csv';
import { withUser, type Pools } from '../db';

/**
 * Arsip Bersama (0175): ruang Bersama yang sudah ditutup. Hanya baca: ringkasan saldo dan transaksi
 * terakhir dari tabel/fungsi yang sama dengan ruang hidup, dengan `space_id` arsip (anggota lama tetap
 * anggota baris `space_members`, jadi RLS mengizinkan membaca). Tidak ada fungsi tulis yang dipanggil
 * di sini; SQL menolak tulis ke ruang tertutup (`space_archived`).
 */
export interface ArsipCtx {
  pools: Pools;
  userId: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ArsipDetailVM {
  spaceId: string;
  closedAt: string;
  reason: string;
  /** Penutupan dilakukan oleh pembaca sendiri (menentukan kalimat alasan). */
  closedByMe: boolean;
  members: string[];
  accounts: { name: string; balance: number }[];
  total: number;
  /** Sisa patungan saat ditutup: siapa berutang kepada siapa (null = lunas) dan pelunasan yang belum diterima. */
  patungan: {
    debtorName: string;
    creditorName: string;
    amount: number;
    pending: { fromName: string; toName: string; amount: number }[];
  } | null;
  pendingOnly: { fromName: string; toName: string; amount: number }[];
  recent: ExportRow[];
}

const exportRow = z.object({
  occurred_on: z.string(),
  kind: z.string(),
  role: z.string(),
  report_class: z.string(),
  account: z.string(),
  category: z.string().nullable(),
  subcategory: z.string().nullable(),
  amount: z.coerce.number().int(),
  note: z.string().nullable(),
  recorded_by: z.string().nullable(),
  trip: z.string().nullable(),
});

function toExportRows(raw: Record<string, unknown>[]): ExportRow[] {
  return raw.map((r) => {
    const v = exportRow.parse(r);
    return {
      occurredOn: v.occurred_on,
      kind: v.kind,
      role: v.role,
      reportClass: v.report_class,
      account: v.account,
      category: v.category,
      subcategory: v.subcategory,
      amount: v.amount,
      note: v.note,
      recordedBy: v.recorded_by,
      trip: v.trip,
    };
  });
}

const archiveRow = z.object({
  space_id: z.string(),
  closed_at: z.string(),
  reason: z.string(),
  closed_by_me: z.boolean(),
  members: z.array(z.object({ user_id: z.string(), name: z.string() })),
});

const balancesRow = z.object({
  debtor_id: z.string().nullable(),
  creditor_id: z.string().nullable(),
  amount: z.coerce.number().int().nullable(),
  pending: z.array(
    z.object({
      from_user: z.string(),
      to_user: z.string(),
      amount: z.coerce.number().int(),
    }),
  ),
});

const EXPORT_SQL = `select to_char(x.occurred_on, 'YYYY-MM-DD') as occurred_on, x.kind, x.role, x.report_class,
          x.account, x.category, x.subcategory, x.amount, x.note, x.recorded_by, x.trip
     from api.export_entries(p_space_id => $1, p_from => app.today() - 1800, p_to => app.today() + 1800, p_via => 'csv') x`;

/** Detail satu arsip; `null` bila bukan arsip milik user (id salah, ruang hidup, bukan anggota). */
export async function getArsipDetail(
  ctx: ArsipCtx,
  archiveId: string,
): Promise<ArsipDetailVM | null> {
  if (!UUID.test(archiveId)) return null;
  return withUser(ctx.pools.app, ctx.userId, async (c) => {
    const { rows: list } = await c.query<{ r: unknown }>('select api.list_archives() as r');
    const found = z
      .array(archiveRow)
      .parse(list[0]?.r)
      .find((a) => a.space_id === archiveId);
    if (!found) return null;
    const { rows: acc } = await c.query<{ name: string; balance: string }>(
      `select a.name, b.balance::text as balance
         from app.accounts a join app.account_balances b on b.account_id = a.id
        where a.space_id = $1 and a.archived_at is null
        order by a.name, a.id`,
      [archiveId],
    );
    const { rows: bal } = await c.query<{ r: unknown }>('select api.shared_balances($1) as r', [
      archiveId,
    ]);
    const b = balancesRow.parse(bal[0]?.r);
    const nameOf = (id: string | null): string =>
      found.members.find((m) => m.user_id === id)?.name ?? 'Pengguna terhapus';
    const pendingList = b.pending.map((p) => ({
      fromName: nameOf(p.from_user),
      toName: nameOf(p.to_user),
      amount: p.amount,
    }));
    await c.query("select set_config('statement_timeout', '30s', true)");
    const { rows: raw } = await c.query<Record<string, unknown>>(EXPORT_SQL, [archiveId]);
    const all = toExportRows(raw);
    const accounts = acc.map((r) => ({ name: r.name, balance: Number(r.balance) }));
    return {
      spaceId: archiveId,
      closedAt: found.closed_at,
      reason: found.reason,
      closedByMe: found.closed_by_me,
      members: found.members.map((m) => m.name),
      patungan:
        b.amount !== null && b.amount > 0
          ? {
              debtorName: nameOf(b.debtor_id),
              creditorName: nameOf(b.creditor_id),
              amount: b.amount,
              pending: pendingList,
            }
          : null,
      pendingOnly: b.amount !== null && b.amount > 0 ? [] : pendingList,
      accounts,
      total: accounts.reduce((n, a) => n + a.balance, 0),
      recent: all.slice(-30).reverse(),
    };
  });
}

/** CSV seluruh transaksi arsip (kolom dan pengaman rumus sama dengan ekspor Laporan). */
export async function exportArsipCsv(
  ctx: ArsipCtx,
  archiveId: string,
): Promise<{ csv: string; filename: string } | null> {
  if (!UUID.test(archiveId)) return null;
  return withUser(ctx.pools.app, ctx.userId, async (c) => {
    const { rows: list } = await c.query<{ r: unknown }>('select api.list_archives() as r');
    const found = z
      .array(archiveRow)
      .parse(list[0]?.r)
      .some((a) => a.space_id === archiveId);
    if (!found) return null;
    await c.query("select set_config('statement_timeout', '30s', true)");
    const { rows: raw } = await c.query<Record<string, unknown>>(EXPORT_SQL, [archiveId]);
    return { csv: toCsv(toExportRows(raw)), filename: 'dompetku-bersama-arsip.csv' };
  });
}
