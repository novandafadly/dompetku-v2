'use server';

import type { z } from 'zod';
import {
  commitCsvImportSchema,
  previewCsvImportSchema,
  summarizeCsvSelectionSchema,
  voidCsvImportSchema,
  type CommitCsvImportResult,
  type CsvImportBatchVM,
  type CsvPreviewResult,
  type CsvSelectionSummary,
  type VoidCsvImportResult,
} from '@/features/impor-csv/types';
import type { ActionResult } from '@/features/ledger/types';
import {
  commitCsvImport,
  listCsvImports,
  previewCsvImport,
  summarizeCsvSelection,
  voidCsvImport,
} from '@/server/ledger/csv-import';
import { actionContext, ledger, mutate, parseInput, query } from './context';

/** Pratinjau baca-saja baris CSV valid (duplikat 3 lapis, kandidat transfer, saran kategori, proyeksi SQL). */
export async function previewCsvImportAction(
  ruang: unknown,
  input: z.input<typeof previewCsvImportSchema>,
): Promise<ActionResult<CsvPreviewResult>> {
  return query('previewCsvImportAction', actionContext(ruang), async (ctx) =>
    previewCsvImport(ledger(ctx), parseInput(previewCsvImportSchema, input)),
  );
}

/** Ringkasan nominal SQL (`bigint`) untuk pilihan baris akhir sebelum konfirmasi Simpan. */
export async function summarizeCsvSelectionAction(
  ruang: unknown,
  input: z.input<typeof summarizeCsvSelectionSchema>,
): Promise<ActionResult<CsvSelectionSummary>> {
  return query('summarizeCsvSelectionAction', actionContext(ruang), async (ctx) =>
    summarizeCsvSelection(ledger(ctx), parseInput(summarizeCsvSelectionSchema, input)),
  );
}

/** Simpan kelompok impor CSV secara atomik lewat jalur ledger existing + kunci idempotensi stabil. */
export async function commitCsvImportAction(
  ruang: unknown,
  input: z.input<typeof commitCsvImportSchema>,
): Promise<ActionResult<CommitCsvImportResult>> {
  return mutate('commitCsvImportAction', actionContext(ruang), async (ctx) =>
    commitCsvImport(ledger(ctx), parseInput(commitCsvImportSchema, input)),
  );
}

/** Batalkan seluruh kelompok impor lewat `api.void_entry` (diblokir bila ada transaksi yang sudah diedit). */
export async function voidCsvImportAction(
  ruang: unknown,
  input: z.input<typeof voidCsvImportSchema>,
): Promise<ActionResult<VoidCsvImportResult>> {
  return mutate('voidCsvImportAction', actionContext(ruang), async (ctx) =>
    voidCsvImport(ledger(ctx), parseInput(voidCsvImportSchema, input)),
  );
}

/** Daftar riwayat kelompok impor CSV di ruang ini. */
export async function listCsvImportsAction(
  ruang: unknown,
): Promise<ActionResult<CsvImportBatchVM[]>> {
  return query('listCsvImportsAction', actionContext(ruang), async (ctx) =>
    listCsvImports(ledger(ctx)),
  );
}
