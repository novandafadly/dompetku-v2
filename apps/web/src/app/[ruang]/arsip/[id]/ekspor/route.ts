import { notFound, unstable_rethrow } from 'next/navigation';
import { isPrototype } from '@/server/env';
import { exportLimiter } from '@/server/ledger/ekspor';
import { exportArsipCsv } from '@/server/ledger/arsip';
import { errorTag } from '@/server/ledger/transaksi';
import { ruangContext } from '../../../_real/context';

/** Unduhan CSV seluruh transaksi arsip Bersama. Sesi penuh, anggota arsip, 10/jam bersama ekspor Laporan. */
export const dynamic = 'force-dynamic';

const text = (body: string, status: number, extra: Record<string, string> = {}) =>
  new Response(body, {
    status,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', ...extra },
  });

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ ruang: string; id: string }> },
): Promise<Response> {
  if (isPrototype()) notFound();
  const ctx = await ruangContext(params);
  const { id } = await params;
  if (!(await exportLimiter.allow(ctx.userId))) {
    return text('rate_limited', 429, { 'Retry-After': '3600' });
  }
  try {
    const out = await exportArsipCsv(ctx, id);
    if (!out) {
      await exportLimiter.release(ctx.userId);
      notFound();
    }
    return new Response(out.csv, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${out.filename}"`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (e) {
    unstable_rethrow(e);
    console.error('[ekspor-arsip] gagal', errorTag(e));
    await exportLimiter.release(ctx.userId);
    return text('error', 500);
  }
}
