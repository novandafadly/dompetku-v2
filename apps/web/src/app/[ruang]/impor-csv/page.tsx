import { notFound } from 'next/navigation';
import { todayWIB } from '@dompetku/domain';
import { BackLink } from '@/components/ui/back-link';
import { ErrorState } from '@/components/ui/state';
import { buildHref, keptQuery, REAL_KEPT_PARAMS } from '@/features/shell/hrefs';
import { PageHeader } from '@/features/shell/page-header';
import { isPrototype } from '@/server/env';
import { listCsvImports } from '@/server/ledger/csv-import';
import { rethrowOrNotFound } from '@/server/ledger/page-guard';
import { errorTag } from '@/server/ledger/transaksi';
import { ruangContext, ruangShell } from '../_real/context';
import { ImporCsvClient } from '../_real/impor-csv-client';
import { RetryIsland } from '../_real/transaksi-islands';
import { titleFor } from '../route-title';

export const generateMetadata = titleFor('Impor CSV');

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/**
 * Halaman Smart Import CSV (Issue #136):
 * - Mode prototipe: tidak berubah (`notFound()`).
 * - Mode nyata: gerbang wajib `ruangContext` (`requireDataUser()` → `resolveSpace`), lalu muat
 *   dompet kas aktif, kategori aktif, dan riwayat kelompok impor lewat `withLedger`.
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
  const backHref = buildHref(ctx.ruang, 'transaksi', keptQuery(sp, REAL_KEPT_PARAMS));

  let shell;
  let batches;
  try {
    [shell, batches] = await Promise.all([ruangShell(ctx), listCsvImports(ctx, 20)]);
  } catch (e) {
    rethrowOrNotFound(e);
    console.error('[impor-csv] gagal memuat', errorTag(e));
    return (
      <>
        <PageHeader title="Impor CSV" />
        <div className="flex flex-col gap-3 laptop:max-w-250">
          <BackLink href={backHref}>Transaksi</BackLink>
          <ErrorState
            title="Halaman Impor CSV belum bisa dimuat."
            description="Periksa koneksi lalu coba lagi."
            actions={<RetryIsland />}
          />
        </div>
      </>
    );
  }

  const cashAccounts = shell.accounts.filter(
    (a) =>
      !a.archived &&
      (a.pocket === 'operasional' || a.pocket === 'tabungan' || a.pocket === 'kantor'),
  );
  const activeCategories = shell.categories.filter((c) => !c.archived);

  return (
    <ImporCsvClient
      ruang={ctx.ruang}
      today={todayWIB()}
      backHref={backHref}
      accounts={cashAccounts}
      categories={activeCategories}
      initialBatches={batches}
    />
  );
}
