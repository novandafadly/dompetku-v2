import { formatRupiah, fullDateLabel } from '@dompetku/domain';
import Link from 'next/link';
import type { Ruang } from '@/features/ledger/types';
import type { InAppBillReminderVM } from '@/features/pengaturan/pengingat-aturan';
import { buildSectionHref } from '@/features/shell/hrefs';
import { buildReminderHref } from '@/server/ledger/reminders';
import { DismissReminderIsland } from './beranda-islands';

/**
 * Strip pengingat tagihan H-1 di aplikasi (Server Component, Issue #138).
 * Hanya tombol "Tutup" yang dimuat malas lewat `beranda-islands.tsx` sehingga tidak menambah
 * anggaran JS rute prototipe maupun muat awal Beranda (ADR 0002).
 */
export function PengingatTagihanCard({
  ruang,
  query,
  items,
}: {
  ruang: Ruang;
  query: string;
  items: readonly InAppBillReminderVM[];
}) {
  if (items.length === 0) return null;
  return (
    <section
      aria-label="Pengingat tagihan besok"
      className="flex flex-col gap-3 rounded-2xl border border-hairline bg-surface p-4"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-title font-bold text-text">Pengingat tagihan besok</h2>
        <Link
          href={buildSectionHref(ruang, 'pengaturan', query)}
          className="text-label font-semibold text-text-soft hover-pointer:underline"
        >
          Atur pengingat
        </Link>
      </div>
      <ul className="flex flex-col divide-y divide-hairline">
        {items.map((item) => (
          <li
            key={item.deliveryId}
            className="flex flex-wrap items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0"
          >
            <div className="min-w-0 flex-1">
              <p className="truncate text-body font-bold text-text">{item.name}</p>
              <p className="text-label text-text-soft">
                Jatuh tempo besok, {fullDateLabel(item.dueOn)}
                {' · '}
                {item.amount === null ? (
                  <span>Nominal disembunyikan</span>
                ) : (
                  <span className="tabular-nums font-semibold text-text">
                    {formatRupiah(item.amount)}
                  </span>
                )}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Link
                href={buildReminderHref(item.spaceKind, query)}
                className="inline-flex min-h-11 items-center rounded-xl border border-hairline px-3 text-label font-bold text-accent-text hover-pointer:underline"
              >
                Buka tagihan
              </Link>
              <DismissReminderIsland deliveryId={item.deliveryId} billName={item.name} />
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
