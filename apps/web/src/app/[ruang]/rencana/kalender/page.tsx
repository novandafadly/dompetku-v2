import { notFound, redirect } from 'next/navigation';
import { keptQuery, REAL_KEPT_PARAMS } from '@/features/shell/hrefs';
import { isPrototype } from '@/server/env';
import { parseKalenderDays } from '@/server/ledger/kalender';
import { ruangContext } from '../../_real/context';
import { titleFor } from '../../route-title';

export const generateMetadata = titleFor('Kalender arus kas');

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/**
 * Kalender arus kas sudah menyatu di Rencana > Tagihan (jalur tagihan, redesign Meong). Alamat lama
 * tetap hidup untuk tautan tersimpan: gerbang `ruangContext` tetap jalan (bukan redirect anonim),
 * lalu pindah ke `?bagian=tagihan` dengan rentang 30/60/90 hari dan tema terbawa.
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
  const out = new URLSearchParams(keptQuery(sp, REAL_KEPT_PARAMS));
  out.set('bagian', 'tagihan');
  const days = parseKalenderDays(raw.hari);
  if (days !== 30) out.set('hari', String(days));
  redirect(`/${ctx.ruang}/rencana?${out.toString()}`);
}
