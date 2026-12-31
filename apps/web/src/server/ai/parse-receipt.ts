import 'server-only';
import type { IsoDate } from '@dompetku/domain';
import { createRateLimiter } from '@/server/wa/ratelimit';
import { withLedger } from '@/server/ledger/retry';
import { detectImageMime, MAX_RECEIPT_BYTES } from '@/server/ledger/struk-crypto';
import type { LedgerCtx } from '@/server/ledger/write';
import { getConfiguredProviders } from './config';
import {
  loadSpaceParseContext,
  resolveLlmCategory,
  toQuotaInfo,
  validateLlmDate,
  type ParseEntryErrorCode,
} from './parse-entry';
import {
  LlmProviderError,
  type LlmReceiptRaw,
  RECEIPT_TOTAL_BUDGET_MS,
  type LlmProvider,
  type LlmProviderName,
  type LlmReceiptRequest,
} from './provider';
import { consumeAiQuotaTx } from './quota';

/**
 * Baca struk dari foto (Catat otomatis dari foto): satu foto -> pratinjau isian, BACA-SAJA.
 *
 * Jaminan:
 * - tidak pernah menulis `app.entries` dan tidak menyimpan gambar (bukan di disk, log, atau DB;
 *   hanya hidup di memori selama satu request);
 * - B13: yang dikirim ke penyedia hanya gambar, tanggal hari ini WIB, dan nama kategori pengeluaran
 *   aktif ruang ini. Nama dompet tidak dikirim dan dompet tidak diisi dari struk;
 * - ID kategori tidak pernah dari model: dicocokkan ulang ke kategori aktif ruang ini;
 * - tanggal struk memakai pemeriksaan tanggal yang sama dengan Ketik cepat;
 * - kuota `parse` (15/hari/orang, dipakai bersama Ketik cepat) dipotong atomik HANYA saat penyedia
 *   benar-benar akan dipanggil: gambar tidak valid, AI tidak dikonfigurasi, atau kuota habis tidak
 *   memotong apa pun.
 */

/** Batas lunak dalam memori per proses: 30/jam/orang (kuota harian 15 memotong yang sungguhan). */
export const receiptReadLimiter = createRateLimiter(30, 3_600_000);

export type ReceiptReadErrorCode =
  | 'invalid_image'
  | 'file_too_large'
  | 'not_configured'
  | 'quota_exceeded'
  | 'unreadable'
  | 'network';

export interface ReceiptPreview {
  type: 'expense';
  /** null = total tidak terbaca: nominal dibiarkan kosong dan orang mengisi sendiri. */
  amount: number | null;
  /** Total terbaca tetapi model ragu: isi dan tandai "Perlu cek". */
  needsCheck: boolean;
  description: string;
  categoryId: string | null;
  occurredOn: IsoDate | null;
  /**
   * Tanggal pada struk ditolak pemeriksaan tanggal (masa depan, terlalu lama, tidak valid): tanggal
   * tidak diisi dan isian lain tetap utuh; klien memberi tahu supaya orang memilih tanggal sendiri.
   */
  dateIssue?: DateErrorCode;
  source: LlmProviderName;
  quota: { used: number; limit: number; remaining: number; exhausted: boolean };
}

export type ReceiptReadResult =
  | { ok: true; preview: ReceiptPreview }
  | {
      ok: false;
      code: ReceiptReadErrorCode;
      quota?: { used: number; limit: number; remaining: number; exhausted: boolean };
    };

export interface ReadReceiptOptions {
  providers?: readonly LlmProvider[];
}

type DateErrorCode = Extract<ParseEntryErrorCode, 'future_date' | 'too_old_date' | 'bad_date'>;

async function callReceiptChain(
  providers: readonly LlmProvider[],
  req: LlmReceiptRequest,
): Promise<{ provider: LlmProviderName; raw: LlmReceiptRaw | null } | null> {
  const deadlineAt = Date.now() + RECEIPT_TOTAL_BUDGET_MS;
  let partial: { provider: LlmProviderName; raw: LlmReceiptRaw } | null = null;
  for (const provider of providers) {
    if (provider.readReceipt === undefined) continue;
    // Sisa waktu terlalu sedikit untuk penyedia berikutnya: berhenti, jangan melewati batas proxy.
    if (partial !== null && deadlineAt - Date.now() < 3_000) break;
    try {
      const raw = await provider.readReceipt({ ...req, deadlineAt });
      // "Bukan nota" dari penyedia berikutnya tidak membuang bacaan parsial penyedia sebelumnya.
      if (raw === null && partial !== null) return partial;
      if (raw !== null && raw.amount === null) {
        // Total tidak terbaca: simpan sebagai cadangan dan coba penyedia lain bila masih ada waktu.
        partial ??= { provider: provider.name, raw };
        continue;
      }
      return { provider: provider.name, raw };
    } catch (e) {
      // Hanya kode mesin: tanpa isi gambar, nominal, atau kunci.
      const tag =
        e instanceof LlmProviderError ? `${e.provider}:${e.code}` : `${provider.name}:err`;
      console.error('[ai receipt] failover', tag);
    }
  }
  return partial;
}

export async function readReceiptImage(
  ctx: LedgerCtx,
  bytes: Uint8Array,
  opts?: ReadReceiptOptions,
): Promise<ReceiptReadResult> {
  if (bytes.length < 1 || bytes.length > MAX_RECEIPT_BYTES) {
    return { ok: false, code: 'file_too_large' };
  }
  const mime = detectImageMime(bytes);
  if (mime === null) return { ok: false, code: 'invalid_image' };

  const providers = (opts?.providers ?? getConfiguredProviders()).filter(
    (p) => p.readReceipt !== undefined,
  );
  if (providers.length === 0) return { ok: false, code: 'not_configured' };

  const spaceCtx = await loadSpaceParseContext(ctx);

  const quota = await withLedger(ctx.pools, ctx.userId, ctx.spaceId, (c) =>
    consumeAiQuotaTx(c, 'parse'),
  );
  const quotaInfo = toQuotaInfo(quota);
  if (!quota.allowed) return { ok: false, code: 'quota_exceeded', quota: quotaInfo };

  const outcome = await callReceiptChain(providers, {
    image: { mime, base64: Buffer.from(bytes).toString('base64') },
    today: spaceCtx.today,
    categories: spaceCtx.categories
      .filter((c) => c.type === 'expense')
      .map((c) => ({ name: c.name, type: c.type })),
  });
  if (outcome === null) return { ok: false, code: 'network', quota: quotaInfo };
  // Jelas bukan nota: tidak ada isian yang ditebak.
  if (outcome.raw === null) return { ok: false, code: 'unreadable', quota: quotaInfo };

  const raw = outcome.raw;
  const date = validateLlmDate(raw.occurredOn, spaceCtx.today);
  const categoryId = resolveLlmCategory(
    raw.categoryName,
    raw.description,
    'expense',
    spaceCtx.categories,
  );
  // Tidak ada satu pun yang terbaca (tanpa total, toko, tanggal, kategori): sama dengan tidak terbaca.
  if (
    raw.amount === null &&
    raw.description === '' &&
    (!date.ok || date.iso === null) &&
    categoryId === null
  ) {
    return { ok: false, code: 'unreadable', quota: quotaInfo };
  }

  return {
    ok: true,
    preview: {
      type: 'expense',
      amount: raw.amount,
      needsCheck: raw.amount !== null && raw.confidence === 'low',
      description: raw.description,
      categoryId,
      occurredOn: date.ok ? date.iso : null,
      ...(date.ok ? {} : { dateIssue: date.code }),
      source: outcome.provider,
      quota: quotaInfo,
    },
  };
}
