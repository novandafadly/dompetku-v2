import 'server-only';
import { z } from 'zod';
import { detectTransferHint, normalizeDescription } from '@/features/impor-csv/parser';
import {
  commitCsvImportSchema,
  previewCsvImportSchema,
  summarizeCsvSelectionSchema,
  voidCsvImportSchema,
  type CommitCsvImportResult,
  type CsvImportBatchVM,
  type CsvPreviewResult,
  type CsvSelectionSummary,
  type DuplicateStatus,
  type ExistingFileImportInfo,
  type PreviewCandidateRow,
  type TransferHint,
  type VoidCsvImportResult,
} from '@/features/impor-csv/types';
import { withLedger } from './retry';
import { NotInSpaceError, type LedgerCtx } from './write';

/**
 * Smart Import CSV (Issue #136):
 * - `previewCsvImport` dan `summarizeCsvSelection` sepenuhnya BACA-SAJA (`withLedger`),
 *   tidak pernah mengubah saldo atau menulis baris.
 * - Semua hitungan uang (total debit, total kredit, selisih, proyeksi saldo) dihitung di SQL
 *   (`bigint`), bukan di TypeScript.
 * - Tidak pernah mencatat berkas mentah, deskripsi transaksi, atau nominal ke log.
 * - `commitCsvImport` dan `voidCsvImport` memanggil fungsi DB `api.commit_csv_import` /
 *   `api.void_csv_import` yang menulis lewat `api.create_entry`, `api.create_transfer`, dan
 *   `api.void_entry` dalam satu transaksi atomik.
 */

const commitResultSchema = z.object({
  batch_id: z.uuid(),
  status: z.enum(['committed', 'voided']),
  created_count: z.number().int().min(0),
  total_debit: z.number().int().min(0),
  total_credit: z.number().int().min(0),
  replayed: z.boolean(),
  opened_on_after: z.string().nullable().optional(),
});

const voidResultSchema = z.object({
  batch_id: z.uuid(),
  status: z.literal('voided'),
  voided_count: z.number().int().min(0),
  already_voided: z.boolean(),
});

const listRowSchema = z.object({
  batch_id: z.uuid(),
  account_id: z.uuid(),
  account_name: z.string(),
  file_hash: z.string(),
  source_format: z.enum(['synthetic', 'sakuvo_export']),
  row_count: z.number().int().min(1),
  total_debit: z.number().int().min(0),
  total_credit: z.number().int().min(0),
  status: z.enum(['committed', 'voided']),
  created_at: z.string(),
  voided_at: z.string().nullable(),
  modified_count: z.number().int().min(0),
});

const planSchema = z.object({
  start_balance: z.number().int(),
  opening_status: z.enum(['unchanged', 'adjust', 'negative']),
  opened_on_before: z.string(),
  opened_on_after: z.string(),
  opening_before: z.number().int(),
  opening_after: z.number().int(),
  bad_date_row: z.number().int().nullable(),
  low: z
    .object({
      row_number: z.number().int(),
      balance: z.number().int(),
      account_name: z.string().nullable(),
      occurred_on: z.string(),
    })
    .nullable(),
  counter_unopened: z
    .object({
      row_number: z.number().int(),
      account_name: z.string().nullable(),
      opened_on: z.string(),
    })
    .nullable(),
  collapsed: z.array(
    z.object({ row_number: z.number().int(), account_name: z.string().nullable() }),
  ),
});

const hashLookupSchema = z.object({
  batch_id: z.uuid(),
  status: z.enum(['committed', 'voided']),
  row_count: z.number().int().min(1),
  created_at: z.string(),
  voided_at: z.string().nullable(),
});

const moneySummarySchema = z.object({
  total_debit: z.number().int().min(0),
  total_credit: z.number().int().min(0),
  net_change: z.number().int(),
  projected_balance: z.number().int(),
});

function isoDateDiffDays(a: string, b: string): number {
  const ta = Date.parse(`${a}T00:00:00Z`);
  const tb = Date.parse(`${b}T00:00:00Z`);
  return Math.round(Math.abs(ta - tb) / 86_400_000);
}

/**
 * Pratinjau baca-saja untuk baris valid hasil parsing browser:
 * 1) cek riwayat berkas identik (Lapisan 1),
 * 2) cek duplikat terhadap catatan hidup di dompet tujuan (Lapisan 2),
 * 3) cek baris identik di dalam berkas (Lapisan 3, tetap dipilih secara bawaan agar dua pembelian sah tidak ditolak),
 * 4) deteksi kandidat transfer antar-dompet (mutasi lawan ±1 hari di dompet lain / kata kunci / ekspor Sakuvo),
 * 5) kategori hanya terisi bila nama kategori Ekspor Sakuvo persis sama (tanpa tebakan; sisanya dipilih pengguna),
 * 6) hitung total debit/kredit/proyeksi saldo di SQL (`bigint`).
 */
export async function previewCsvImport(
  ctx: LedgerCtx,
  rawInput: z.input<typeof previewCsvImportSchema>,
): Promise<CsvPreviewResult> {
  const v = previewCsvImportSchema.parse(rawInput);

  return withLedger(ctx.pools, ctx.userId, ctx.spaceId, async (c) => {
    // 1. Dompet kas aktif di ruang ini beserta saldo terkini dari app.account_balances.
    const { rows: walletRows } = await c.query<{
      id: string;
      name: string;
      balance: number;
    }>(
      `select a.id, a.name, b.balance
         from app.accounts a
         join app.account_balances b on b.space_id = a.space_id and b.account_id = a.id
        where a.space_id = $1
          and a.archived_at is null
          and a.pocket in ('operasional', 'tabungan', 'kantor')
        order by a.created_at asc, a.id asc`,
      [ctx.spaceId],
    );

    const targetWallet = walletRows.find((w) => w.id === v.accountId);
    if (!targetWallet) throw new NotInSpaceError();
    const otherWallets = walletRows
      .filter((w) => w.id !== targetWallet.id)
      .map((w) => ({ id: w.id, name: w.name }));

    // 2. Lapisan 1: cek apakah sidik SHA-256 berkas ini pernah diimpor ke dompet & ruang ini.
    const { rows: hashRows } = await c.query<Record<string, unknown>>(
      `select batch_id, status, row_count,
              to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as created_at,
              case when voided_at is null then null
                   else to_char(voided_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') end as voided_at
         from api.find_csv_import_by_hash(
                p_space_id => $1, p_account_id => $2, p_file_hash => $3)`,
      [ctx.spaceId, targetWallet.id, v.fileHash],
    );
    let fileDuplicate: ExistingFileImportInfo | null = null;
    if (hashRows[0]) {
      const h = hashLookupSchema.parse(hashRows[0]);
      fileDuplicate = {
        batchId: h.batch_id,
        status: h.status,
        rowCount: h.row_count,
        createdAt: h.created_at,
        voidedAt: h.voided_at,
      };
    }

    // 3. Rentang tanggal baris valid untuk membatasi kueri pemeriksaan duplikat & transfer.
    let minDate = v.rows[0]?.occurredOn ?? '2000-01-01';
    let maxDate = minDate;
    for (const r of v.rows) {
      if (r.occurredOn < minDate) minDate = r.occurredOn;
      if (r.occurredOn > maxDate) maxDate = r.occurredOn;
    }

    // 4. Lapisan 2: mutasi hidup di dompet tujuan dan dompet kas lain (±1 hari).
    const { rows: existingRows } = await c.query<{
      account_id: string;
      account_name: string;
      occurred_on: string;
      direction: 'expense' | 'income';
      abs_amount: number;
      description: string;
    }>(
      `select l.account_id,
              a.name as account_name,
              to_char(e.occurred_on, 'YYYY-MM-DD') as occurred_on,
              case when l.amount < 0 then 'expense' else 'income' end as direction,
              abs(l.amount)::bigint as abs_amount,
              coalesce(e.description, '') as description
         from app.entries e
         join app.entry_lines l on l.space_id = e.space_id and l.entry_id = e.id
         join app.accounts a on a.space_id = l.space_id and a.id = l.account_id
        where e.space_id = $1
          and e.voided_at is null
          and l.role in ('main', 'counter')
          and a.archived_at is null
          and a.pocket in ('operasional', 'tabungan', 'kantor')
          and e.occurred_on between ($2::date - 1) and ($3::date + 1)`,
      [ctx.spaceId, minDate, maxDate],
    );

    const exactLedgerKeys = new Set<string>();
    const sameAmountLedgerKeys = new Set<string>();
    const otherWalletEntries: {
      accountId: string;
      accountName: string;
      occurredOn: string;
      direction: 'expense' | 'income';
      absAmount: number;
    }[] = [];

    for (const er of existingRows) {
      if (er.account_id === targetWallet.id) {
        const norm = normalizeDescription(er.description);
        exactLedgerKeys.add(`${er.occurred_on}|${er.direction}|${String(er.abs_amount)}|${norm}`);
        sameAmountLedgerKeys.add(`${er.occurred_on}|${er.direction}|${String(er.abs_amount)}`);
      } else {
        otherWalletEntries.push({
          accountId: er.account_id,
          accountName: er.account_name,
          occurredOn: er.occurred_on,
          direction: er.direction,
          absAmount: er.abs_amount,
        });
      }
    }

    // 5. Lapisan 3: hitung kemunculan baris identik dalam berkas yang sama.
    const batchKeyCounts = new Map<string, number>();
    const batchKeyOf = (r: (typeof v.rows)[number]): string => {
      const ref = r.reference ? normalizeDescription(r.reference) : '';
      return ref
        ? `${r.occurredOn}|${r.kind}|${String(r.amount)}|ref:${ref}`
        : `${r.occurredOn}|${r.kind}|${String(r.amount)}|${normalizeDescription(r.description)}`;
    };
    for (const r of v.rows) {
      const key = batchKeyOf(r);
      batchKeyCounts.set(key, (batchKeyCounts.get(key) ?? 0) + 1);
    }

    // 6. Kategori aktif ruang ini untuk pencocokan nama kategori Ekspor Sakuvo.
    const { rows: catRows } = await c.query<{
      id: string;
      type: 'expense' | 'income';
      name: string;
    }>(
      `select id, type::text as type, name
         from app.categories
        where space_id = $1 and archived_at is null`,
      [ctx.spaceId],
    );
    const catByTypeAndName = new Map<string, string>();
    for (const cat of catRows) {
      catByTypeAndName.set(`${cat.type}|${normalizeDescription(cat.name)}`, cat.id);
    }

    // 8. Rangkai hasil pratinjau per baris.
    const candidates: PreviewCandidateRow[] = [];
    let readyCount = 0;
    let duplicateCount = 0;
    let reviewCount = 0;

    for (const r of v.rows) {
      const normDesc = normalizeDescription(r.description);
      const exactKey = `${r.occurredOn}|${r.kind}|${String(r.amount)}|${normDesc}`;
      const sameAmtKey = `${r.occurredOn}|${r.kind}|${String(r.amount)}`;
      const bKey = batchKeyOf(r);

      let duplicateStatus: DuplicateStatus = 'none';
      let duplicateNote: string | null = null;
      let defaultIncluded = true;
      let needsReview = false;

      if (exactLedgerKeys.has(exactKey)) {
        duplicateStatus = 'ledger_exact';
        duplicateNote = 'Kemungkinan sudah tercatat di dompet ini.';
        defaultIncluded = false;
      } else if ((batchKeyCounts.get(bKey) ?? 0) > 1) {
        duplicateStatus = 'batch_duplicate';
        duplicateNote =
          'Ada baris identik di dalam berkas ini — konfirmasi bila keduanya transaksi sah.';
        defaultIncluded = true;
        needsReview = true;
      } else if (sameAmountLedgerKeys.has(sameAmtKey)) {
        duplicateStatus = 'ledger_same_amount';
        duplicateNote =
          'Tanggal & nominal sama dengan catatan yang sudah ada (keterangan berbeda).';
        defaultIncluded = true;
        needsReview = true;
      }

      // Deteksi kandidat transfer antar-dompet.
      const oppositeDir: 'expense' | 'income' = r.kind === 'expense' ? 'income' : 'expense';
      const ledgerPartner = otherWalletEntries.find(
        (oe) =>
          oe.direction === oppositeDir &&
          oe.absAmount === r.amount &&
          isoDateDiffDays(oe.occurredOn, r.occurredOn) <= 1,
      );

      let transferCandidate: TransferHint | null = null;
      if (ledgerPartner) {
        transferCandidate = {
          reason: `Cocok dengan mutasi lawan di dompet "${ledgerPartner.accountName}"`,
          matchedWalletId: ledgerPartner.accountId,
          matchedWalletName: ledgerPartner.accountName,
        };
      } else {
        const textHint = detectTransferHint(r.description, otherWallets);
        if (textHint) {
          transferCandidate = textHint;
        } else if (r.sourceIsTransfer) {
          transferCandidate = {
            reason: 'Tercatat sebagai transfer pada ekspor Sakuvo — pilih dompet lawan',
            matchedWalletId: null,
            matchedWalletName: null,
          };
        }
      }

      if (transferCandidate !== null && duplicateStatus !== 'ledger_exact') {
        needsReview = true;
      }

      const directCat = r.sourceCategoryName
        ? (catByTypeAndName.get(`${r.kind}|${normalizeDescription(r.sourceCategoryName)}`) ?? null)
        : null;
      const suggestedCategoryId = directCat;

      if (duplicateStatus === 'ledger_exact') {
        duplicateCount++;
      } else if (needsReview) {
        reviewCount++;
      } else {
        readyCount++;
      }

      candidates.push({
        rowNumber: r.rowNumber,
        occurredOn: r.occurredOn,
        description: r.description,
        kind: r.kind,
        amount: r.amount,
        reference: r.reference ?? null,
        suggestedCategoryId,
        duplicateStatus,
        duplicateNote,
        defaultIncluded,
        needsReview,
        transferCandidate,
      });
    }

    // 9. Hitungan uang pratinjau WAJIB di SQL (bigint), bukan TypeScript.
    const included = candidates.filter((item) => item.defaultIncluded);
    // Titik awal proyeksi dari SQL: bila baris lama memundurkan tanggal buka dompet, baris sebelum
    // tanggal buka lama tidak mengubah saldo sekarang (`start_balance`), jadi bukan saldo sekarang polos.
    let startBalance = targetWallet.balance;
    if (included.length > 0) {
      const { rows: planRows } = await c.query<{ r: unknown }>(
        'select api.csv_import_plan(p_space_id => $1, p_account_id => $2, p_items => $3::jsonb) as r',
        [
          ctx.spaceId,
          targetWallet.id,
          JSON.stringify(
            included.map((item) => ({
              row_number: item.rowNumber,
              kind: item.kind,
              occurred_on: item.occurredOn,
              amount: item.amount,
              counter_account_id: null,
              direction: null,
            })),
          ),
        ],
      );
      startBalance = planSchema.parse(planRows[0]?.r).start_balance;
    }
    const { rows: sumRows } = await c.query<Record<string, unknown>>(
      `with items as (
         select k, amt
           from unnest($2::text[], $3::bigint[]) as t(k, amt)
       ),
       agg as (
         select coalesce(sum(case when k = 'expense' then amt else 0 end), 0)::bigint as total_debit,
                coalesce(sum(case when k = 'income'  then amt else 0 end), 0)::bigint as total_credit
           from items
       )
       select total_debit,
              total_credit,
              (total_credit - total_debit)::bigint as net_change,
              ($1::bigint + total_credit - total_debit)::bigint as projected_balance
         from agg`,
      [startBalance, included.map((item) => item.kind), included.map((item) => item.amount)],
    );
    const m = moneySummarySchema.parse(sumRows[0]);

    return {
      accountId: targetWallet.id,
      accountName: targetWallet.name,
      currentBalance: targetWallet.balance,
      fileHash: v.fileHash,
      sourceFormat: v.sourceFormat,
      fileDuplicate,
      rows: candidates,
      summary: {
        readyCount,
        duplicateCount,
        reviewCount,
        totalDebit: m.total_debit,
        totalCredit: m.total_credit,
        netChange: m.net_change,
        projectedBalance: m.projected_balance,
      },
    };
  });
}

/**
 * Menghitung ringkasan uang (debit, kredit, selisih, proyeksi saldo) di SQL (`bigint`) untuk
 * pilihan baris akhir pengguna sebelum menekan Simpan. Baca-saja, tidak menyentuh ledger.
 */
export async function summarizeCsvSelection(
  ctx: LedgerCtx,
  rawInput: z.input<typeof summarizeCsvSelectionSchema>,
): Promise<CsvSelectionSummary> {
  const v = summarizeCsvSelectionSchema.parse(rawInput);

  return withLedger(ctx.pools, ctx.userId, ctx.spaceId, async (c) => {
    const { rows: accRows } = await c.query<{ balance: number }>(
      `select b.balance
         from app.accounts a
         join app.account_balances b on b.space_id = a.space_id and b.account_id = a.id
        where a.id = $1
          and a.space_id = $2
          and a.archived_at is null
          and a.pocket in ('operasional', 'tabungan', 'kantor')`,
      [v.accountId, ctx.spaceId],
    );
    const acc = accRows[0];
    if (!acc) throw new NotInSpaceError();

    // Rencana dari SQL: tanggal buka dan saldo awal baru, baris yang membuat saldo minus, sisi lawan
    // transfer yang sudah tercatat. Angka yang dilihat pengguna sebelum Simpan = yang dijalankan.
    const { rows: planRows } = await c.query<{ r: unknown }>(
      'select api.csv_import_plan(p_space_id => $1, p_account_id => $2, p_items => $3::jsonb) as r',
      [
        ctx.spaceId,
        v.accountId,
        JSON.stringify(
          v.items.map((item) => ({
            row_number: item.rowNumber,
            kind: item.kind,
            occurred_on: item.occurredOn,
            amount: item.amount,
            counter_account_id: item.counterAccountId ?? null,
            direction: item.direction ?? null,
          })),
        ),
      ],
    );
    const pl = planSchema.parse(planRows[0]?.r);

    const effKinds = v.items.map((item) => {
      if (item.kind === 'transfer') {
        return item.direction === 'in' ? 'income' : 'expense';
      }
      return item.kind;
    });

    const { rows: sumRows } = await c.query<Record<string, unknown>>(
      `with items as (
         select k, amt
           from unnest($2::text[], $3::bigint[]) as t(k, amt)
       ),
       agg as (
         select coalesce(sum(case when k = 'expense' then amt else 0 end), 0)::bigint as total_debit,
                coalesce(sum(case when k = 'income'  then amt else 0 end), 0)::bigint as total_credit
           from items
       )
       select total_debit,
              total_credit,
              (total_credit - total_debit)::bigint as net_change,
              ($1::bigint + total_credit - total_debit)::bigint as projected_balance
         from agg`,
      [pl.start_balance, effKinds, v.items.map((item) => item.amount)],
    );
    const m = moneySummarySchema.parse(sumRows[0]);
    return {
      plan: {
        openingStatus: pl.opening_status,
        openedOnBefore: pl.opened_on_before,
        openedOnAfter: pl.opened_on_after,
        openingBefore: pl.opening_before,
        openingAfter: pl.opening_after,
        badDateRow: pl.bad_date_row,
        lowRow: pl.low
          ? {
              rowNumber: pl.low.row_number,
              balance: pl.low.balance,
              accountName: pl.low.account_name ?? 'dompet',
              occurredOn: pl.low.occurred_on,
            }
          : null,
        counterUnopened: pl.counter_unopened
          ? {
              rowNumber: pl.counter_unopened.row_number,
              accountName: pl.counter_unopened.account_name ?? 'dompet lawan',
              openedOn: pl.counter_unopened.opened_on,
            }
          : null,
        collapsed: pl.collapsed.map((x) => ({
          rowNumber: x.row_number,
          accountName: x.account_name,
        })),
      },
      currentBalance: acc.balance,
      selectedCount: v.items.length,
      totalDebit: m.total_debit,
      totalCredit: m.total_credit,
      netChange: m.net_change,
      projectedBalance: m.projected_balance,
    };
  });
}

/** Simpan kelompok impor CSV secara atomik lewat `api.commit_csv_import`. */
export async function commitCsvImport(
  ctx: LedgerCtx,
  rawInput: z.input<typeof commitCsvImportSchema>,
): Promise<CommitCsvImportResult> {
  const v = commitCsvImportSchema.parse(rawInput);

  const payload = v.items.map((item) => ({
    row_number: item.rowNumber,
    kind: item.kind,
    occurred_on: item.occurredOn,
    amount: item.amount,
    description: item.description,
    category_id: item.categoryId ?? null,
    counter_account_id: item.counterAccountId ?? null,
    direction: item.direction ?? null,
  }));

  return withLedger(ctx.pools, ctx.userId, ctx.spaceId, async (c) => {
    // Seribu baris butuh ~3 detik; batas 30 detik seperti ekspor, bukan batas bawaan sambungan.
    await c.query("select set_config('statement_timeout', '30s', true)");
    const { rows } = await c.query<{ r: unknown }>(
      `select api.commit_csv_import(
         p_client_id             => $1,
         p_space_id              => $2,
         p_account_id            => $3,
         p_file_hash             => $4,
         p_source_format         => $5,
         p_items                 => $6::jsonb,
         p_allow_reimport_voided => $7
       ) as r`,
      [
        v.clientId,
        ctx.spaceId,
        v.accountId,
        v.fileHash,
        v.sourceFormat,
        JSON.stringify(payload),
        v.allowReimportVoided ?? false,
      ],
    );
    const parsed = commitResultSchema.parse(rows[0]?.r);
    return {
      batchId: parsed.batch_id,
      status: parsed.status,
      createdCount: parsed.created_count,
      totalDebit: parsed.total_debit,
      totalCredit: parsed.total_credit,
      replayed: parsed.replayed,
      openedOnAfter: parsed.opened_on_after ?? null,
    };
  });
}

/** Batalkan seluruh kelompok impor lewat `api.void_csv_import` (jalur `api.void_entry`). */
export async function voidCsvImport(
  ctx: LedgerCtx,
  rawInput: z.input<typeof voidCsvImportSchema>,
): Promise<VoidCsvImportResult> {
  const v = voidCsvImportSchema.parse(rawInput);

  return withLedger(ctx.pools, ctx.userId, ctx.spaceId, async (c) => {
    await c.query("select set_config('statement_timeout', '30s', true)");
    // Pastikan batch milik ruang konteks (Pribadi vs Bersama).
    const { rows: ownRows } = await c.query<{ n: number }>(
      'select count(*)::int as n from app.import_batches where id = $1 and space_id = $2',
      [v.batchId, ctx.spaceId],
    );
    if (ownRows[0]?.n !== 1) throw new NotInSpaceError();

    const { rows } = await c.query<{ r: unknown }>(
      'select api.void_csv_import(p_batch_id => $1) as r',
      [v.batchId],
    );
    const parsed = voidResultSchema.parse(rows[0]?.r);
    return {
      batchId: parsed.batch_id,
      status: parsed.status,
      voidedCount: parsed.voided_count,
      alreadyVoided: parsed.already_voided,
    };
  });
}

/** Riwayat kelompok impor CSV di ruang ini (baca-saja, tunduk RLS). */
export async function listCsvImports(ctx: LedgerCtx, limit = 20): Promise<CsvImportBatchVM[]> {
  return withLedger(ctx.pools, ctx.userId, ctx.spaceId, async (c) => {
    const { rows } = await c.query<Record<string, unknown>>(
      `select batch_id, account_id, account_name, file_hash, source_format,
              row_count, total_debit, total_credit, status,
              to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as created_at,
              case when voided_at is null then null
                   else to_char(voided_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') end as voided_at,
              modified_count
         from api.list_csv_imports(p_space_id => $1, p_limit => $2)`,
      [ctx.spaceId, limit],
    );
    return rows.map((row) => {
      const r = listRowSchema.parse(row);
      return {
        batchId: r.batch_id,
        accountId: r.account_id,
        accountName: r.account_name,
        fileHash: r.file_hash,
        sourceFormat: r.source_format,
        rowCount: r.row_count,
        totalDebit: r.total_debit,
        totalCredit: r.total_credit,
        status: r.status,
        createdAt: r.created_at,
        voidedAt: r.voided_at,
        modifiedCount: r.modified_count,
      };
    });
  });
}
