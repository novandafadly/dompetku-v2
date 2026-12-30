import {
  addMonths,
  monthName,
  monthYearLabel,
  shortDateLabel,
  type IsoDate,
} from '@dompetku/domain';
import type { Route } from 'next';
import Link from 'next/link';
import { IconButton } from '@/components/ui/icon-button';
import { CaretLeftIcon } from '@/components/ui/icons/caret-left';
import { CaretRightIcon } from '@/components/ui/icons/caret-right';
import { EmptyState, ErrorState } from '@/components/ui/state';
import { focusRing } from '@/components/ui/styles';
import { groupByDayVM } from '@/features/ledger/group-by-day';
import type { AccountVM, CategoryVM, Ruang } from '@/features/ledger/types';
import { buildEntryHref, buildHref, buildSectionHref, RUANG_LABEL } from '@/features/shell/hrefs';
import { PageHeader } from '@/features/shell/page-header';
import { FilterBar } from '@/features/transaksi/filter-bar';
import { EntryListView, SampahLink } from '@/features/transaksi/entry-list-view';
import { laporanHref } from '@/features/laporan/href';
import { SearchScopeNote, WidenAction } from '@/features/transaksi/search-scope';
import { SummaryViewVM } from '@/features/transaksi/summary-view-vm';
import { TransaksiLayout } from '@/features/transaksi/transaksi-layout';
import type { TransaksiData } from '@/server/ledger/transaksi';
import {
  isFilterActive,
  withFilterQuery,
  type TransaksiFilter,
} from '@/server/ledger/transaksi-filter';
import { CatatEmptyIsland, RetryIsland } from './transaksi-islands';

/** Tautan 44×44 berbentuk IconButton (navigasi bulan nyata = tautan server, bukan state klien). */
const iconLink = `inline-flex size-11 shrink-0 items-center justify-center rounded-lg border border-border bg-surface text-text hover-pointer:bg-hover active:bg-surface-2 ${focusRing}`;

function MonthStep({
  label,
  href,
  icon,
}: {
  label: string;
  href: Route | null;
  icon: React.ReactNode;
}) {
  if (href === null) return <IconButton label={label} icon={icon} disabled />;
  return (
    <Link href={href} aria-label={label} className={iconLink} scroll={false}>
      <span aria-hidden="true" className="inline-flex">
        {icon}
      </span>
    </Link>
  );
}

/**
 * Transaksi mode nyata (Server Component): daftar per hari (`groupByDayVM` di server) dan
 * ringkasan bulan (`MonthSummaryVM`) dari data ruang ini saja. Cari teks, kategori, dompet, dan
 * rentang tanggal lewat `FilterBar` (formulir GET, disaring di SQL oleh loader; chip Kantor dan
 * reimburse milik prototipe belum ada); "Muat lagi" tidak ada
 * (satu bulan, maks. 1000 entri, dirender semua). Pulau klien = tombol Catat dan Coba lagi.
 */
export function TransaksiReal({
  ruang,
  today,
  month,
  minMonth,
  query,
  data,
  filter = {},
  categories = [],
  accounts = [],
}: {
  ruang: Ruang;
  today: IsoDate;
  /** Bulan terpilih 'YYYY-MM' (sudah divalidasi page). */
  month: string;
  /** Bulan paling awal yang bisa dituju (dompet pertama dibuka). */
  minMonth: string;
  /** Query yang dibawa tautan (mode nyata: hanya `theme`), '' atau '?a=b'. */
  query: string;
  data: TransaksiData;
  /** Cari dan filter dari query halaman (sudah divalidasi page). */
  filter?: TransaksiFilter;
  categories?: CategoryVM[];
  accounts?: AccountVM[];
}) {
  const active = isFilterActive(filter);
  const current = today.slice(0, 7);
  const ranged = filter.from !== undefined || filter.to !== undefined;
  const searching = filter.q !== undefined;
  // 12 bulan terakhir = awal bulan 11 bulan lalu sampai hari ini (isi `dari`/`sampai` yang ada).
  const widenFilter: TransaksiFilter = {
    ...filter,
    from: `${addMonths(current, -11)}-01`,
    to: today,
  };
  const withoutRange: TransaksiFilter = { ...filter };
  delete withoutRange.from;
  delete withoutRange.to;
  const filterHref = (f: TransaksiFilter) =>
    buildHref(ruang, 'transaksi', withFilterQuery(query, f), { value: month, today });
  const widenHref = filterHref(widenFilter);
  const backHref = filterHref(withoutRange);
  const scopeNote = !searching ? null : (
    <SearchScopeNote
      scope={ranged ? 'range' : 'month'}
      monthLabel={monthYearLabel(month)}
      rangeLabel={`${filter.from === undefined ? 'awal' : shortDateLabel(filter.from)} – ${filter.to === undefined ? 'hari ini' : shortDateLabel(filter.to)}`}
      widenHref={widenHref}
      backHref={backHref}
    />
  );
  const monthHref = (m: string) =>
    buildHref(ruang, 'transaksi', withFilterQuery(query, filter), { value: m, today });
  const nav = (
    <div role="group" aria-label="Bulan" className="flex items-center justify-between gap-2">
      <MonthStep
        label="Bulan sebelumnya"
        href={month > minMonth ? monthHref(addMonths(month, -1)) : null}
        icon={<CaretLeftIcon size={18} weight="bold" />}
      />
      <p
        aria-live="polite"
        className="text-body font-extrabold text-text laptop:min-w-40 laptop:text-center"
      >
        {monthYearLabel(month)}
      </p>
      <MonthStep
        label="Bulan berikutnya"
        href={month < current ? monthHref(addMonths(month, 1)) : null}
        icon={<CaretRightIcon size={18} weight="bold" />}
      />
    </div>
  );

  const groups = groupByDayVM(data.entries, today);
  const list =
    groups.length > 0 ? (
      <EntryListView
        groups={groups}
        idBase="hari"
        hrefFor={(id) => buildEntryHref(ruang, id, query, { value: month, today })}
      />
    ) : searching ? (
      <EmptyState
        art="meong-tidur"
        title={`Tidak ada yang cocok dengan “${filter.q ?? ''}”${ranged ? '' : ` di ${monthYearLabel(month)}`}.`}
        description={
          ranged
            ? 'Ubah kata kunci atau filter, atau atur ulang.'
            : 'Pencarian ini hanya melihat bulan yang tampil.'
        }
        action={ranged ? undefined : <WidenAction href={widenHref} />}
      />
    ) : active ? (
      <EmptyState
        art="meong-tidur"
        title="Tidak ada transaksi yang cocok."
        description="Ubah kata kunci atau filter, atau atur ulang."
      />
    ) : data.hasAny ? (
      <EmptyState art="meong-tidur" title={`Belum ada transaksi di ${monthName(month)}.`} />
    ) : (
      <EmptyState
        art="meong-tidur"
        title={`Belum ada transaksi di ${RUANG_LABEL[ruang]}.`}
        description="Catat transaksi pertama dengan tombol Catat."
        action={<CatatEmptyIsland />}
      />
    );

  return (
    <TransaksiLayout
      header={<PageHeader title="Transaksi" />}
      nav={nav}
      list={
        <div className="flex flex-col gap-3 tablet:gap-4">
          {nav}
          <FilterBar
            action={`/${ruang}/transaksi` as Route}
            filter={filter}
            month={month === current ? undefined : month}
            hidden={[...new URLSearchParams(query)]}
            categories={data.filterCategories ?? categories}
            accounts={accounts}
            today={today}
            clearHref={buildHref(ruang, 'transaksi', query, { value: month, today })}
          />
          {groups.length > 0 || ranged ? scopeNote : null}
          {list}
          {data.truncated === true ? (
            <p data-testid="cari-terpotong" className="text-meta font-medium text-text-muted">
              Hanya 1.000 transaksi terbaru yang ditampilkan; masih ada yang lebih lama. Persempit
              dengan filter.
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            <SampahLink href={buildSectionHref(ruang, 'sampah', query)} />
            <Link
              href={buildSectionHref(ruang, 'impor-csv', query)}
              prefetch={false}
              className="inline-flex min-h-11 items-center rounded-lg px-3 text-label font-bold text-accent-text hover-pointer:bg-hover active:bg-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
            >
              Impor CSV
            </Link>
          </div>
        </div>
      }
      summary={
        <SummaryViewVM
          month={month}
          summary={data.summary}
          laporanHref={laporanHref(ruang, query, { periode: month, basis: 'kalender' })}
        />
      }
    />
  );
}

/** Gagal muat (galat loader ditangkap page): salinan tetap + Coba lagi (`router.refresh`). */
export function TransaksiFailed() {
  return (
    <>
      <PageHeader title="Transaksi" />
      <div className="laptop:max-w-250">
        <ErrorState
          title="Transaksi belum bisa dimuat."
          description="Periksa koneksi lalu coba lagi."
          actions={<RetryIsland />}
        />
      </div>
    </>
  );
}
