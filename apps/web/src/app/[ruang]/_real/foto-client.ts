import type {
  ReceiptAttachOutcome,
  ReceiptPrepareOutcome,
  ReceiptReadErrorCode,
  ReceiptReadOutcome,
  ReceiptReadPreview,
} from '@/features/catat/source';
import type { Ruang } from '@/features/ledger/types';

/**
 * Klien foto struk (baca, tempel, siapkan). Dimuat dengan impor dinamis hanya saat dipakai, supaya
 * chunk sheet Catat tidak membesar untuk orang yang tidak memakai foto.
 */

/** Batas klien baca struk: lebih panjang dari dua penyedia (2 x 20 detik) agar galat server menang. */
const READ_TIMEOUT_MS = 50_000;

const READ_CODES: readonly ReceiptReadErrorCode[] = [
  'invalid_image',
  'file_too_large',
  'not_configured',
  'quota_exceeded',
  'rate_limited',
  'unreadable',
  'network',
];

/**
 * Kirim foto yang SUDAH disiapkan (digambar ulang, tanpa EXIF) ke rute baca. Dipanggil hanya dari
 * tombol "Baca struk"; memilih foto saja tidak pernah memanggil ini.
 */
export async function readReceiptRequest(ruang: Ruang, photo: Blob): Promise<ReceiptReadOutcome> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return { ok: false, code: 'offline' };
  try {
    const res = await fetch(`/${ruang}/baca-struk`, {
      method: 'POST',
      body: photo,
      headers: { 'content-type': photo.type || 'application/octet-stream' },
      signal: AbortSignal.timeout(READ_TIMEOUT_MS),
    });
    const body = (await res.json().catch(() => ({}))) as {
      preview?: ReceiptReadPreview;
      error?: string;
      quota?: { used: number; limit: number; remaining: number; exhausted: boolean };
    };
    if (res.ok && body.preview !== undefined) return { ok: true, preview: body.preview };
    const code = READ_CODES.find((c) => c === body.error) ?? 'network';
    return { ok: false, code, ...(body.quota === undefined ? {} : { quota: body.quota }) };
  } catch {
    return { ok: false, code: 'network' };
  }
}

export async function attachReceiptRequest(
  ruang: Ruang,
  entryId: string,
  photo: Blob,
): Promise<ReceiptAttachOutcome> {
  try {
    const form = new FormData();
    form.set('file', photo, 'struk.jpg');
    const res = await fetch(`/${ruang}/transaksi/${encodeURIComponent(entryId)}/struk`, {
      method: 'POST',
      body: form,
    });
    if (res.ok) return { ok: true };
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    return { ok: false, code: body.error ?? 'error' };
  } catch {
    return { ok: false, code: 'network' };
  }
}

export async function prepareReceipt(file: File): Promise<ReceiptPrepareOutcome> {
  const { browserEnv, siapkanStruk } = await import('@/features/transaksi/struk-siapkan');
  const env = browserEnv();
  if (env === null) return { ok: false, error: 'unsupported' };
  const out = await siapkanStruk(file, env);
  return out.ok ? { ok: true, blob: out.blob } : { ok: false, error: out.error };
}
