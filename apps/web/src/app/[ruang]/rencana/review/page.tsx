import { notFound } from 'next/navigation';
import { BERDUA_COPY } from '@/features/review-berdua/copy';
import { keptQuery, REAL_KEPT_PARAMS } from '@/features/shell/hrefs';
import { isPrototype } from '@/server/env';
import { rethrowOrNotFound } from '@/server/ledger/page-guard';
import { loadReviewPage } from '@/server/ledger/review-berdua';
import { errorTag } from '@/server/ledger/transaksi';
import { ruangContext } from '../../_real/context';
import { ReviewFailed, ReviewReal } from '../../_real/review';
import { ReviewBerduaReal } from '../../_real/review-berdua';
import { titleFor } from '../../route-title';

export const generateMetadata = titleFor('Review bulanan');

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/**
 * Review bulanan (S10-RV1): hanya mode nyata (prototipe 404). Gerbang di page (`ruangContext`),
 * lalu `loadReview` ruang ini saja. `?periode=YYYY-MM` tanpa nilai sah = periode yang baru selesai (bila berisi), selain itu periode berjalan.
 * Bersama yang berdua menampilkan Review berdua (0170); selain itu Review bulanan.
 * Galat loader = layar gagal muat; redirect/404 dari gerbang tetap dilempar.
 */
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ ruang: string }>;
  searchParams: SearchParams;
}) {
  if (isPrototype()) notFound();
  const ctx = await ruangContext(params);
  const raw = await searchParams;
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(raw)) if (typeof v === 'string') sp.set(k, v);
  const query = keptQuery(sp, REAL_KEPT_PARAMS);
  let view;
  try {
    view = await loadReviewPage(ctx, { label: raw.periode });
  } catch (e) {
    rethrowOrNotFound(e);
    console.error('[review] gagal memuat', errorTag(e));
    return <ReviewFailed />;
  }
  return view.kind === 'berdua' ? (
    <ReviewBerduaReal query={query} data={view.data} />
  ) : (
    <ReviewReal
      ruang={ctx.ruang}
      query={query}
      data={view.data}
      note={view.sendiriMode ? BERDUA_COPY.sendiriMode : null}
    />
  );
}
