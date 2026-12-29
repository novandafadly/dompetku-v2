import Link from 'next/link';
import { GaugeIcon } from '@/components/ui/icons/gauge';
import { WarningIcon } from '@/components/ui/icons/warning';
import { EmptyLine, ListCard } from '@/components/ui/list-card';
import { focusRing } from '@/components/ui/styles';
import { CardError } from '@/features/bersama/card-error';
import type { Ruang } from '@/features/ledger/types';
import { budgetLevel, RENCANA_COPY } from '@/features/rencana/copy';
import { BudgetJarView } from '@/features/rencana/budget-jar-view';
import { buildHref } from '@/features/shell/hrefs';
import type { BerandaBudgetsVM } from '@/server/ledger/beranda';
import { rencanaBagianHref } from './rencana-link';
import { SimulasiAnggaranIsland } from './beranda-islands';

/** Baris maksimum di Beranda; sisanya di `Semua` (S9-BR2). */
const MAX_ROWS = 5;

/**
 * Kartu `Anggaran hampir habis` mode nyata (S9-BR2): anggaran dengan pct ≥ 80 (loader). Server
 * Component, tanpa `'use client'` dan tanpa demo; `BudgetsNearLimit` prototipe tidak dipakai.
 * Baris hanya baca (tanpa caret); hanya toples dengan perkiraan lewat batas positif yang membuka
 * panel simulasi. Ikon `warning` hanya bila ada baris (S9-C1): keadaan kosong dan galat memakai
 * `gauge` netral (sama dengan prototipe), supaya ikon tidak menyatakan masalah yang tidak ada.
 */
export function BudgetsNearCard({
  ruang,
  query,
  data,
}: {
  ruang: Ruang;
  query: string;
  data: BerandaBudgetsVM | 'error';
}) {
  const icon = <GaugeIcon size={18} />;
  if (data === 'error') {
    return (
      <ListCard title="Anggaran hampir habis" icon={icon}>
        <CardError
          message="Anggaran belum bisa dimuat."
          retryHref={buildHref(ruang, 'beranda', query)}
        />
      </ListCard>
    );
  }
  const href = rencanaBagianHref(ruang, 'anggaran', query);
  if (data.items.length === 0) {
    return (
      <ListCard title="Anggaran hampir habis" icon={icon}>
        {data.hasBudgets ? (
          <EmptyLine>Belum ada anggaran yang mendekati batas.</EmptyLine>
        ) : (
          <>
            <EmptyLine>Belum ada anggaran.</EmptyLine>
            <Link
              href={href}
              className={`-mt-2 mb-1 inline-flex min-h-11 items-center self-start rounded-md text-meta font-bold text-accent-text hover-pointer:underline ${focusRing}`}
            >
              {RENCANA_COPY.set}
            </Link>
          </>
        )}
      </ListCard>
    );
  }
  return (
    <ListCard
      title="Anggaran hampir habis"
      icon={<WarningIcon size={18} weight="fill" />}
      link={{ href, label: 'Semua', srLabel: 'anggaran' }}
    >
      <ul className="grid grid-cols-3 gap-2 pb-1 max-[26em]:grid-cols-2">
        {data.items.slice(0, MAX_ROWS).map((b) => {
          const hasInsight =
            budgetLevel(b) === 'near' && b.perkiraanLewat !== undefined && b.perkiraanLewat > 0;
          return (
            <li
              key={b.categoryId}
              className="flex min-w-0 flex-col justify-between rounded-xl border border-hairline bg-surface-2 p-2.5"
            >
              <BudgetJarView row={b} />
              {hasInsight ? (
                <SimulasiAnggaranIsland
                  ruang={ruang}
                  categoryId={b.categoryId}
                  categoryName={b.name}
                  className="mt-2 border-t border-hairline pt-1"
                />
              ) : null}
            </li>
          );
        })}
      </ul>
    </ListCard>
  );
}
