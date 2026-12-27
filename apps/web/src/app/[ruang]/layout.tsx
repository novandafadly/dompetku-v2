import { fullDateLabel, todayWIB } from '@dompetku/domain';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { isRuang } from '@/features/shell/hrefs';
import { buildSectionHref } from '@/features/shell/hrefs';
import { SapaHeader } from '@/components/meong/sapa';
import { getAccountClosure, getDisplayName, getUserSettings } from '@/server/ledger/settings';
import { isPrototype } from '@/server/env';
import { ruangContext, ruangShell } from './_real/context';
import { RuangShellReal } from './_real/ruang-shell-real';
import { RuangShell } from './ruang-shell';

// Segmen lain dijawab 404 sejak awal; Suspense di root layout membuat status stream 200 bila baru dilempar di render.
export const dynamicParams = false;

export function generateStaticParams() {
  return [{ ruang: 'pribadi' }, { ruang: 'bersama' }];
}

export default async function RuangLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ ruang: string }>;
}) {
  if (isPrototype()) {
    const { ruang } = await params;
    if (!isRuang(ruang)) notFound();
    return <RuangShell ruang={ruang}>{children}</RuangShell>;
  }
  // Mode nyata: sesi penuh dulu (`requireDataUser` di ruangContext), lalu opsi Catat ruang ini
  // saja (dompet + kategori, satu transaksi, di-cache per request bersama page); ruang lain diminta
  // lewat action saat pindah ruang di sheet.
  const ctx = await ruangContext(params);
  const { accounts, categories, split, trips } = await ruangShell(ctx);
  const [settings, closure, name] = await Promise.all([
    getUserSettings(ctx),
    getAccountClosure(ctx),
    getDisplayName(ctx),
  ]);
  return (
    <RuangShellReal
      ruang={ctx.ruang}
      accounts={accounts}
      categories={categories}
      split={split}
      trips={trips}
      today={todayWIB()}
      solo={settings.spaceMode === 'sendiri'}
      fur={settings.fur}
      greeting={name === null ? undefined : <SapaHeader name={name} />}
      accountKey={ctx.userId}
    >
      {closure.status === 'pending' && closure.purgeAfter !== null ? (
        <p
          role="status"
          className="mb-4 rounded-xl border border-hairline bg-surface-2 p-3 text-body text-text"
        >
          Akunmu dijadwalkan dihapus pada {fullDateLabel(todayWIB(new Date(closure.purgeAfter)))}.{' '}
          <Link
            href={buildSectionHref(ctx.ruang, 'pengaturan', '')}
            className="font-bold text-accent-text underline"
          >
            Batalkan di Pengaturan
          </Link>
        </p>
      ) : null}
      {children}
    </RuangShellReal>
  );
}
