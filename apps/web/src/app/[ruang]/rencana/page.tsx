import { Suspense } from 'react';
import { keptQuery, REAL_KEPT_PARAMS } from '@/features/shell/hrefs';
import { isPrototype } from '@/server/env';
import { loadKalender, parseKalenderDays } from '@/server/ledger/kalender';
import { rethrowOrNotFound } from '@/server/ledger/page-guard';
import { loadRencana } from '@/server/ledger/rencana';
import { errorTag } from '@/server/ledger/transaksi';
import { ruangContext, ruangShell } from '../_real/context';
import { RencanaFailed, RencanaReal } from '../_real/rencana';
import { UtangLoading } from '../_real/utang';
import { TujuanLoading } from '../_real/tujuan';
import { TujuanSection } from '../_real/tujuan-section';
import { UtangSection } from '../_real/utang-section';
import { RencanaPage } from './view';
import { titleFor } from '../route-title';

export const generateMetadata = titleFor('Rencana');

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/**
 * Prototipe: keadaan kosong tetap (data demo di klien). Nyata: gerbang di page (`ruangContext` =
 * `requireDataUser()` → `resolveSpace`), lalu anggaran periode berjalan, anggaran periode lalu
 * (salin, K13), tagihan, dompet, dan kategori ruang ini lewat `withLedger`. `?bagian=` rusak =
 * Anggaran (Pribadi: `utang` = segmen Utang, `UtangSection`; kedua ruang: `tujuan` = `TujuanSection`). Galat loader = layar gagal muat; redirect/404 dari gerbang tetap dilempar. Halaman
 * berdata: dirender per request, `Cache-Control: no-store`.
 */
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ ruang: string }>;
  searchParams: SearchParams;
}) {
  if (isPrototype()) return <RencanaPage />;
  const ctx = await ruangContext(params);
  const raw = await searchParams;
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(raw)) if (typeof v === 'string') sp.set(k, v);
  const query = keptQuery(sp, REAL_KEPT_PARAMS);
  // Utang hanya di Pribadi (S11); di Bersama `?bagian=utang` jatuh ke Anggaran. Dimuat per bagian
  // (`loadUtang`), terpisah dari `loadRencana`: galat utang tidak merusak Anggaran dan Tagihan.
  if (sp.get('bagian') === 'utang' && ctx.kind === 'personal') {
    return (
      <Suspense fallback={<UtangLoading ruang={ctx.ruang} query={query} />}>
        <UtangSection ctx={ctx} query={query} />
      </Suspense>
    );
  }
  // Tujuan (S13) di kedua ruang, dimuat per bagian seperti Utang.
  if (sp.get('bagian') === 'tujuan') {
    return (
      <Suspense fallback={<TujuanLoading ruang={ctx.ruang} query={query} />}>
        <TujuanSection ctx={ctx} query={query} />
      </Suspense>
    );
  }
  const bagian = sp.get('bagian') === 'tagihan' ? 'tagihan' : 'anggaran';

  let data;
  try {
    data = await loadRencana(ctx, { shell: ruangShell(ctx), tanpaPerkiraan: bagian === 'tagihan' });
  } catch (e) {
    rethrowOrNotFound(e);
    console.error('[rencana] gagal memuat', errorTag(e));
    return <RencanaFailed />;
  }
  // Jalur tagihan memakai proyeksi saldo; galatnya tidak boleh merusak daftar (jatuh ke kelompok lama).
  let kalender = null;
  if (bagian === 'tagihan') {
    try {
      kalender = await loadKalender(ctx, parseKalenderDays(raw.hari));
    } catch (e) {
      rethrowOrNotFound(e);
      console.error('[rencana] kalender gagal memuat', errorTag(e));
    }
  }
  return (
    <RencanaReal ruang={ctx.ruang} bagian={bagian} query={query} data={data} kalender={kalender} />
  );
}
