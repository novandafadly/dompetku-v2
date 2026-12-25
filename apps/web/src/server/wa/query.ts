import 'server-only';
import {
  formatRupiah,
  shortDateLabel,
  weekdayShort,
  type IsoDate,
  type Rupiah,
} from '@dompetku/domain';
import { waHintLines } from '@/features/beranda/aman-hints';
import { amanStatus } from '@/features/beranda/aman-status';
import type { AmanHint } from '@/features/ledger/types';
import { hasActiveBillsTx, hasWajibBudgetsTx } from '../ledger/beranda';
import { withLedger } from '../ledger/retry';
import {
  amanHintsTx,
  payPeriodTx,
  safeToSpendTx,
  spendPaceTx,
  type SafeToSpendRaw,
} from '../ledger/read';
import type { LedgerCtx } from '../ledger/write';

/**
 * Perintah baca `saldo` dan `aman` lewat WhatsApp. Tidak ada rumus baru: angka datang dari fungsi
 * SQL yang sama dengan Beranda (`api.safe_to_spend`, `api.spend_pace`, `app.account_balances`),
 * dibaca sebagai pengguna pengirim (RLS), dan status `Hati-hati`/`Lewat batas` dari `amanStatus`
 * yang sama. Hanya dompet operasional; tabungan, Kas Terpisah, trading, dan aset tidak ditulis.
 */

export type QuerySpace = 'personal' | 'shared';

const RUANG_LABEL = { personal: 'Pribadi', shared: 'Bersama' } as const;

/** Baris dompet di balasan `saldo`; `QUERY_WALLET_MAX` dompet pertama, sisanya dihitung. */
export const QUERY_WALLET_MAX = 12;

export interface SaldoData {
  today: IsoDate;
  wallets: { name: string; balance: Rupiah }[];
  /** Jumlah SEMUA dompet operasional aktif (dijumlah SQL), bukan hanya yang ditampilkan. */
  total: Rupiah;
  /** Jumlah dompet operasional aktif seluruhnya (≥ `wallets.length`). */
  count: number;
}

export interface AmanData {
  today: IsoDate;
  /** Ada dompet operasional aktif; tanpa itu balasannya petunjuk, bukan angka nol. */
  hasWallets: boolean;
  safe: SafeToSpendRaw;
  pace: { avgDaily: Rupiah; overdueBills: number };
  /** Ada tagihan aktif atau anggaran wajib periode ini (baris rincian kartu Beranda). */
  hasObligations: boolean;
  /** Catatan sekitar gajian (anggaran belum diisi, belum ada pemasukan); tidak mengubah angka. */
  hints?: AmanHint[];
}

/** "Rab, 23 Des" (tahun hanya bila bukan tahun hari ini): hari selalu disebut, tidak "Hari ini". */
export function dayWithWeekday(d: IsoDate, today: IsoDate): string {
  const base = `${weekdayShort(d)}, ${shortDateLabel(d)}`;
  return d.slice(0, 4) === today.slice(0, 4) ? base : `${base} ${d.slice(0, 4)}`;
}

export const QUERY_REPLY = {
  noWallets: (space: QuerySpace) =>
    `❌ Belum ada dompet operasional di ruang ${RUANG_LABEL[space]}. Buka app dulu.`,
  unavailable: '⚠️ Belum bisa mengambil angka. Coba lagi sebentar lagi.',
  limited: '⚠️ Terlalu sering bertanya. Coba lagi dalam satu jam.',
  saldo(space: QuerySpace, d: SaldoData): string {
    const lines = [`Saldo operasional ${RUANG_LABEL[space]}, ${dayWithWeekday(d.today, d.today)}`];
    for (const w of d.wallets) lines.push(`${w.name}: ${formatRupiah(w.balance)}`);
    if (d.count > d.wallets.length)
      lines.push(`…dan ${String(d.count - d.wallets.length)} dompet lain`);
    lines.push(`Total: ${formatRupiah(d.total)}`);
    lines.push('Tabungan dan dompet lain ada di app.');
    return lines.join('\n');
  },
  aman(space: QuerySpace, d: AmanData): string {
    const { safe, pace } = d;
    const { status, reason } = amanStatus(safe, pace);
    const lines = [`Aman dipakai ${RUANG_LABEL[space]}: ${formatRupiah(safe.aman)}`];
    if (status !== 'lewat') {
      lines.push(
        `Sekitar ${formatRupiah(safe.perDay)} per hari untuk ${String(safe.daysLeft)} hari, sampai ${dayWithWeekday(safe.until, d.today)}.`,
      );
    }
    if (status === 'lewat') {
      lines.push(
        d.hasObligations
          ? 'Lewat batas: pengeluaran wajib periode ini melebihi saldo operasional.'
          : 'Lewat batas: saldo operasional sudah minus.',
      );
    } else if (reason?.kind === 'overdue') {
      lines.push(`Hati-hati: ada ${String(reason.count)} tagihan lewat jatuh tempo.`);
    } else if (reason?.kind === 'pace') {
      const avg = formatRupiah(reason.avgDaily);
      lines.push(
        space === 'shared'
          ? `Hati-hati: rata-rata belanja bersama ${avg} per hari, lebih dari jatah harian.`
          : `Hati-hati: rata-rata belanjamu ${avg} per hari, lebih dari jatah harian.`,
      );
    }
    lines.push(...waHintLines(d.hints));
    lines.push('', `Saldo operasional: ${formatRupiah(safe.operasional)}`);
    if (d.hasObligations) {
      lines.push(
        `Tagihan s.d. ${shortDateLabel(safe.until)}: ${formatRupiah(safe.billsUntilEom)}`,
        `Sisa anggaran wajib: ${formatRupiah(safe.budgetWajibRemaining)}`,
      );
    }
    return lines.join('\n');
  },
};

/** Dompet operasional aktif, total dijumlah di SQL (window atas SEMUA baris, lalu `limit`). */
const SALDO_SQL = `
  select a.name, ab.balance,
         (sum(ab.balance) over ())::bigint as total,
         (count(*) over ())::int as n,
         app.today()::text as today
    from app.account_balances ab
    join app.accounts a on a.id = ab.account_id
   where ab.space_id = $1 and ab.pocket = 'operasional' and a.archived_at is null
   order by a.sort_order, a.created_at, a.id
   limit ${String(QUERY_WALLET_MAX)}`;

export async function loadSaldo(ctx: LedgerCtx): Promise<SaldoData | null> {
  return withLedger(ctx.pools, ctx.userId, ctx.spaceId, async (c) => {
    const { rows } = await c.query<{
      name: string;
      balance: number;
      total: number;
      n: number;
      today: string;
    }>(SALDO_SQL, [ctx.spaceId]);
    const first = rows[0];
    if (first === undefined) return null;
    return {
      today: first.today,
      wallets: rows.map((r) => ({ name: r.name, balance: r.balance })),
      total: first.total,
      count: first.n,
    };
  });
}

export async function loadAman(ctx: LedgerCtx): Promise<AmanData> {
  return withLedger(ctx.pools, ctx.userId, ctx.spaceId, async (c) => {
    const period = await payPeriodTx(c, ctx);
    const safe = await safeToSpendTx(c, ctx);
    const pace = await spendPaceTx(c, ctx);
    const hasBills = await hasActiveBillsTx(c, ctx);
    const hasObligations = hasBills || (await hasWajibBudgetsTx(c, ctx, period.labelMonth));
    const w = await c.query<{ any: boolean; today: string }>(
      `select exists (select 1 from app.account_balances ab
                        join app.accounts a on a.id = ab.account_id
                       where ab.space_id = $1 and ab.pocket = 'operasional'
                         and a.archived_at is null) as any,
              app.today()::text as today`,
      [ctx.spaceId],
    );
    return {
      today: w.rows[0]?.today ?? safe.until,
      hasWallets: w.rows[0]?.any === true,
      safe,
      pace,
      hasObligations,
      hints: await amanHintsTx(c, ctx, period),
    };
  });
}
