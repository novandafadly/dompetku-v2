import { notFound, unstable_rethrow } from 'next/navigation';
import {
  readReceiptImage,
  receiptReadLimiter,
  type ReceiptReadErrorCode,
} from '@/server/ai/parse-receipt';
import { isPrototype } from '@/server/env';
import { isSpaceNotFoundError } from '@/server/ledger/errors';
import { isCrossSiteMutation } from '@/server/ledger/struk';
import { MAX_RECEIPT_BYTES } from '@/server/ledger/struk-crypto';
import { errorTag } from '@/server/ledger/transaksi';
import { ruangContext } from '../_real/context';

/**
 * Baca struk dari foto (Catat otomatis dari foto): `POST /[ruang]/baca-struk`, badan = byte gambar.
 * BACA-SAJA: tidak menulis entri dan tidak menyimpan gambar (tidak ke disk, log, atau DB).
 * Mode nyata saja (prototipe 404). Gerbang `ruangContext` (sesi penuh + anggota ruang), cek
 * same-origin, batas ukuran (<= 2 MiB, ditolak sebelum dibaca bila `Content-Length` lebih besar,
 * dan dipotong saat dibaca bila tidak ada), magic bytes (JPEG/PNG/WebP) di `readReceiptImage`,
 * kuota `parse` harian bersama Ketik cepat (hanya terpotong saat AI benar-benar dipanggil), selalu
 * `no-store`. Foto hanya dikirim ke Google Gemini atau Anthropic Claude di rute ini, dan rute ini
 * hanya dipanggil saat orang menekan "Baca struk".
 */
export const dynamic = 'force-dynamic';

const json = (body: Record<string, unknown>, status: number, extra: Record<string, string> = {}) =>
  Response.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra },
  });

/** Baca body sampai `max` byte; lebih dari itu = null (aliran dibatalkan). */
async function readLimited(req: Request, max: number): Promise<Uint8Array | null> {
  const reader = req.body?.getReader();
  if (reader === undefined) return new Uint8Array(0);
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      void reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

const STATUS: Record<ReceiptReadErrorCode, number> = {
  invalid_image: 400,
  file_too_large: 413,
  not_configured: 503,
  quota_exceeded: 429,
  unreadable: 422,
  network: 502,
};

export async function POST(
  req: Request,
  { params }: { params: Promise<{ ruang: string }> },
): Promise<Response> {
  if (isPrototype()) notFound();
  if (isCrossSiteMutation(req)) return json({ error: 'forbidden' }, 403);
  const ctx = await ruangContext(params);

  if (!receiptReadLimiter.allow(ctx.userId)) {
    return json({ error: 'rate_limited' }, 429, { 'Retry-After': '3600' });
  }

  const declared = Number(req.headers.get('content-length') ?? '0');
  if (Number.isFinite(declared) && declared > MAX_RECEIPT_BYTES) {
    return json({ error: 'file_too_large' }, 413);
  }
  const bytes = await readLimited(req, MAX_RECEIPT_BYTES);
  if (bytes === null) return json({ error: 'file_too_large' }, 413);

  try {
    const res = await readReceiptImage(ctx, bytes);
    if (res.ok) return json({ preview: res.preview }, 200);
    return json(
      { error: res.code, ...(res.quota === undefined ? {} : { quota: res.quota }) },
      STATUS[res.code],
    );
  } catch (e) {
    unstable_rethrow(e);
    if (isSpaceNotFoundError(e)) notFound();
    console.error('[baca-struk] gagal', errorTag(e));
    return json({ error: 'network' }, 502);
  }
}
