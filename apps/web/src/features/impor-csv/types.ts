import { z } from 'zod';

export type CsvSourceFormat = 'synthetic' | 'sakuvo_export';
export type CsvDateOrder = 'dmy' | 'mdy';

export interface ColumnMapping {
  dateCol: number;
  descriptionCol: number;
  /** Mode debit/kredit terpisah; null bila memakai satu kolom nominal bertanda. */
  debitCol: number | null;
  creditCol: number | null;
  /** Mode satu kolom nominal bertanda (`-25.000` / `+100.000`). */
  amountCol: number | null;
  /** Kolom nomor referensi opsional untuk deteksi duplikat lebih akurat. */
  referenceCol: number | null;
}

export interface TransferHint {
  reason: string;
  matchedWalletId: string | null;
  matchedWalletName: string | null;
}

export interface ParsedValidRow {
  rowNumber: number;
  status: 'valid';
  occurredOn: string;
  description: string;
  kind: 'expense' | 'income';
  amount: number;
  reference: string | null;
  /** Kategori bawaan dari Ekspor Sakuvo (nama), bila ada. */
  sourceCategoryName: string | null;
  /** Ditandai dari Ekspor Sakuvo jenis transfer (minta konfirmasi dompet lawan). */
  sourceIsTransfer: boolean;
  /** Nama dompet pada kolom Dompet Ekspor Sakuvo (null untuk format lain). */
  sourceWalletName: string | null;
  /** Tanggal non-ISO dengan hari & bulan <= 12 (mis. 03/04/2026). */
  dateAmbiguous: boolean;
}

export interface ParsedInvalidRow {
  rowNumber: number;
  status: 'invalid';
  rawDate: string;
  rawDescription: string;
  errors: string[];
}

export interface ParsedHeldRow {
  rowNumber: number;
  status: 'held';
  occurredOn: string;
  description: string;
  sourceKind: string;
  reason: string;
}

export type ParsedCsvRow = ParsedValidRow | ParsedInvalidRow | ParsedHeldRow;

export type CsvParseErrorCode =
  | 'empty_file'
  | 'file_too_large'
  | 'binary_file'
  | 'too_many_rows'
  | 'malformed_quotes'
  | 'invalid_header';

export type CsvParseResult =
  | {
      ok: true;
      sourceFormat: CsvSourceFormat;
      delimiter: ',' | ';';
      headers: string[];
      mapping: ColumnMapping;
      hasAmbiguousDates: boolean;
      dateOrder: CsvDateOrder;
      totalRows: number;
      validCount: number;
      invalidCount: number;
      heldCount: number;
      rows: ParsedCsvRow[];
    }
  | {
      ok: false;
      code: CsvParseErrorCode;
      message: string;
      headers?: string[];
      delimiter?: ',' | ';';
    };

export type DuplicateStatus = 'none' | 'ledger_exact' | 'ledger_same_amount' | 'batch_duplicate';

export interface PreviewCandidateRow {
  rowNumber: number;
  occurredOn: string;
  description: string;
  kind: 'expense' | 'income';
  amount: number;
  reference: string | null;
  /** Hanya bila nama kategori pada Ekspor Sakuvo persis sama dengan kategori di ruang ini; selain itu null (pengguna memilih sendiri). */
  suggestedCategoryId: string | null;
  duplicateStatus: DuplicateStatus;
  duplicateNote: string | null;
  /** Default pilihan centang saat pratinjau dibuka. */
  defaultIncluded: boolean;
  /** Perlu konfirmasi eksplisit (duplikat dalam berkas atau kandidat transfer). */
  needsReview: boolean;
  transferCandidate: TransferHint | null;
}

export interface ExistingFileImportInfo {
  batchId: string;
  status: 'committed' | 'voided';
  rowCount: number;
  createdAt: string;
  voidedAt: string | null;
}

export interface CsvPreviewResult {
  accountId: string;
  accountName: string;
  currentBalance: number;
  fileHash: string;
  sourceFormat: CsvSourceFormat;
  fileDuplicate: ExistingFileImportInfo | null;
  rows: PreviewCandidateRow[];
  /** Ringkasan uang dihitung di SQL (bigint) atas baris defaultIncluded. */
  summary: {
    readyCount: number;
    duplicateCount: number;
    reviewCount: number;
    totalDebit: number;
    totalCredit: number;
    netChange: number;
    projectedBalance: number;
  };
}

export interface CsvImportBatchVM {
  batchId: string;
  accountId: string;
  accountName: string;
  fileHash: string;
  sourceFormat: CsvSourceFormat;
  rowCount: number;
  totalDebit: number;
  totalCredit: number;
  status: 'committed' | 'voided';
  createdAt: string;
  voidedAt: string | null;
  modifiedCount: number;
}

export interface CommitCsvImportResult {
  /** Tanggal buka dompet yang baru bila impor memundurkannya. */
  openedOnAfter?: string | null;
  batchId: string;
  status: 'committed' | 'voided';
  createdCount: number;
  totalDebit: number;
  totalCredit: number;
  replayed: boolean;
}

export interface VoidCsvImportResult {
  batchId: string;
  status: 'voided';
  voidedCount: number;
  alreadyVoided: boolean;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const SHA256_HEX = /^[0-9a-f]{64}$/;

export const previewRowInputSchema = z.object({
  rowNumber: z.number().int().min(1).max(10_000),
  occurredOn: z.string().regex(ISO_DATE),
  description: z.string().trim().min(1).max(200),
  kind: z.enum(['expense', 'income']),
  amount: z.number().int().positive().max(10_000_000_000_000),
  reference: z.string().trim().max(80).nullable().optional(),
  sourceCategoryName: z.string().trim().max(80).nullable().optional(),
  sourceIsTransfer: z.boolean().optional(),
});

export const previewCsvImportSchema = z.object({
  accountId: z.uuid(),
  fileHash: z.string().regex(SHA256_HEX),
  sourceFormat: z.enum(['synthetic', 'sakuvo_export']),
  rows: z.array(previewRowInputSchema).min(1).max(1000),
});

export const commitItemInputSchema = z
  .object({
    rowNumber: z.number().int().min(1).max(10_000),
    kind: z.enum(['expense', 'income', 'transfer']),
    occurredOn: z.string().regex(ISO_DATE),
    amount: z.number().int().positive().max(10_000_000_000_000),
    description: z.string().trim().min(1).max(200),
    categoryId: z.uuid().nullable().optional(),
    counterAccountId: z.uuid().nullable().optional(),
    direction: z.enum(['out', 'in']).nullable().optional(),
  })
  .refine(
    (v) =>
      v.kind !== 'transfer' ||
      (v.counterAccountId !== null &&
        v.counterAccountId !== undefined &&
        (v.direction === 'out' || v.direction === 'in')),
    {
      message: 'Transfer antar-dompet memerlukan dompet lawan dan arah.',
      path: ['counterAccountId'],
    },
  );

export const commitCsvImportSchema = z.object({
  clientId: z.uuid(),
  accountId: z.uuid(),
  fileHash: z.string().regex(SHA256_HEX),
  sourceFormat: z.enum(['synthetic', 'sakuvo_export']),
  allowReimportVoided: z.boolean().optional(),
  items: z.array(commitItemInputSchema).min(1).max(1000),
});

export const voidCsvImportSchema = z.object({
  batchId: z.uuid(),
});

export interface CsvSelectionSummary {
  currentBalance: number;
  selectedCount: number;
  totalDebit: number;
  totalCredit: number;
  netChange: number;
  projectedBalance: number;
  /** Rencana dari SQL (`api.csv_import_plan`): tanggal buka dan saldo awal baru, baris bermasalah. */
  plan: CsvImportPlan;
}

export interface CsvImportPlan {
  openingStatus: 'unchanged' | 'adjust' | 'negative';
  openedOnBefore: string;
  openedOnAfter: string;
  openingBefore: number;
  openingAfter: number;
  badDateRow: number | null;
  /** Baris pertama yang membuat saldo dompet (atau dompet lawan) minus. */
  lowRow: {
    rowNumber: number;
    balance: number;
    accountName: string;
    occurredOn: string;
  } | null;
  counterUnopened: {
    rowNumber: number;
    accountName: string;
    openedOn: string;
  } | null;
  /** Transfer yang sisi lawannya sudah tercatat: hanya sisi dompet ini yang dicatat. */
  collapsed: { rowNumber: number; accountName: string | null }[];
}

export const summarizeCsvSelectionSchema = z.object({
  accountId: z.uuid(),
  items: z
    .array(
      z.object({
        rowNumber: z.number().int().min(1).max(10_000),
        kind: z.enum(['expense', 'income', 'transfer']),
        occurredOn: z.string().regex(ISO_DATE),
        direction: z.enum(['out', 'in']).nullable().optional(),
        counterAccountId: z.uuid().nullable().optional(),
        amount: z.number().int().positive().max(10_000_000_000_000),
      }),
    )
    .min(1)
    .max(1000),
});
