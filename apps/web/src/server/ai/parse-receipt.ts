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
  type LlmParseRaw,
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
  amount: number;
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
): Promise<{ provider: LlmProviderName; raw: LlmParseRaw | null } | null> {
  for (const provider of providers) {
    if (provider.readReceipt === undefined) continue;
    try {
      const raw = await provider.readReceipt(req);
      return { provider: provider.name, raw };
    } catch (e) {
      // Hanya kode mesin: tanpa isi gambar, nominal, atau kunci.
      const tag =
        e instanceof LlmProviderError ? `${e.provider}:${e.code}` : `${provider.name}:err`;
      console.error('[ai receipt] failover', tag);
    }
  }
  return null;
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
  // Bukan struk / total tak terbaca / bukan pengeluaran: tidak ada isian yang ditebak.
  if (outcome.raw?.type !== 'expense') {
    return { ok: false, code: 'unreadable', quota: quotaInfo };
  }

  const raw = outcome.raw;
  const date = validateLlmDate(raw.occurredOn, spaceCtx.today);

  return {
    ok: true,
    preview: {
      type: 'expense',
      amount: raw.amount,
      description: raw.description,
      categoryId: resolveLlmCategory(
        raw.categoryName,
        raw.description,
        'expense',
        spaceCtx.categories,
      ),
      occurredOn: date.ok ? date.iso : null,
      ...(date.ok ? {} : { dateIssue: date.code }),
      source: outcome.provider,
      quota: quotaInfo,
    },
  };
}
