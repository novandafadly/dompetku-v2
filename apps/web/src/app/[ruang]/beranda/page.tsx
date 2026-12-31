import { todayWIB } from '@dompetku/domain';
import { keptQuery, REAL_KEPT_PARAMS } from '@/features/shell/hrefs';
import { isPrototype } from '@/server/env';
import { loadBeranda } from '@/server/ledger/beranda';
import { getDisplayName } from '@/server/ledger/settings';
import { listSeparationNotices } from '@/server/ledger/keluar';
import { rethrowOrNotFound } from '@/server/ledger/page-guard';
import { BerandaReal } from '../_real/beranda';
import { SeparationNoticeCard } from '../_real/separation-notice';
import { ruangAccounts, ruangContext } from '../_real/context';
import { BerandaPage } from './view';
import { titleFor } from '../route-title';

export const generateMetadata = titleFor('Beranda');

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/**
 * Prototipe: data demo, tanpa auth/DB. Nyata: gerbang di page, bukan hanya di layout (request RSC
 * bisa merender segmen page tanpa layout): `ruangContext` = `requireDataUser()` → `resolveSpace`,
 * lalu loader ruang ini lewat `withUser`.
 */
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ ruang: string }>;
  searchParams: SearchParams;
}) {
  if (isPrototype()) return <BerandaPage />;
  const ctx = await ruangContext(params);
  let data;
  let name;
  let notices;
  try {
    [data, name, notices] = await Promise.all([
      loadBeranda(ctx, { accounts: ruangAccounts(ctx) }),
      getDisplayName(ctx),
      listSeparationNotices(ctx),
    ]);
  } catch (e) {
    rethrowOrNotFound(e);
    throw e;
  }
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(await searchParams)) if (typeof v === 'string') sp.set(k, v);
  return (
    <>
      <SeparationNoticeCard ruang={ctx.ruang} notices={notices} />
      <BerandaReal
        ruang={ctx.ruang}
        today={todayWIB()}
        query={keptQuery(sp, REAL_KEPT_PARAMS)}
        data={data}
        userName={name}
      />
    </>
  );
}
