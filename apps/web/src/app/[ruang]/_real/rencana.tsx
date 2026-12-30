import { formatRupiah, shortDateLabel } from '@dompetku/domain';
import type { Route } from 'next';
import Link from 'next/link';
import { CalendarCheckIcon } from '@/components/ui/icons/calendar-check';
import { ChartBarIcon } from '@/components/ui/icons/chart-bar';
import { CalendarDotsIcon } from '@/components/ui/icons/calendar-dots';
import { CaretDownIcon } from '@/components/ui/icons/caret-down';
import { InfoIcon } from '@/components/ui/icons/info';
import { WarningCircleIcon } from '@/components/ui/icons/warning-circle';
import { EmptyLine, ListCard } from '@/components/ui/list-card';
import { MoneyText } from '@/components/ui/money-text';
import { BudgetJarView } from '@/features/rencana/budget-jar-view';
import { EmptyState, ErrorState } from '@/components/ui/state';
import { segmentItemDense, segmentTrack } from '@/components/ui/segment-styles';
import { card, focusRing, rowDivider } from '@/components/ui/styles';
import type { PeriodVM, Ruang } from '@/features/ledger/types';
import { buildHref } from '@/features/shell/hrefs';
import { withFilterQuery } from '@/server/ledger/transaksi-filter';
import { PageHeader } from '@/features/shell/page-header';
import {
  BudgetSubItemView,
  BudgetTotalCard,
  UnbudgetedItemView,
} from '@/features/rencana/budget-row-view';
import { ArchivedBillView } from '@/features/rencana/bill-row-view';
import { groupBills, type BillItem } from '@/features/rencana/bills';
import {
  budgetedRows,
  budgetedSubs,
  budgetLevel,
  candidateSubs,
  LANGGANAN_COPY,
  periodSubtitle,
  RENCANA_COPY,
  splitPeriodLabel,
  TAGIHAN_COPY,
  unbudgetedRows,
} from '@/features/rencana/copy';
import type {
  BudgetOverviewVM,
  KalenderData,
  RencanaData,
  SubscriptionSuggestionVM,
  SubscriptionTotalsVM,
} from '@/features/rencana/types';
import { TUJUAN_COPY } from '@/features/tujuan/copy';
import { UTANG_COPY } from '@/features/utang/copy';
import { JalurTagihan } from './jalur';
import { REVIEW_COPY } from './review-copy';
import { BillRowItem } from './tagihan-row';
import {
  AddBillIsland,
  AddSubIsland,
  BagiPendapatanIsland,
  BudgetRowIsland,
  CopyBudgetsIsland,
  CopyConflictIsland,
  DismissSubscriptionIsland,
  PromoteSubscriptionIsland,
  RencanaHostIsland,
  SetBudgetIsland,
  SimulasiAnggaranIsland,
} from './rencana-islands';
import { RetryIsland } from './transaksi-islands';

/**
 * Rencana mode nyata (Server Component; S9-RC0, S9-AN1). Satu halaman, dua bagian lewat
 * `?bagian=anggaran|tagihan` (segmen tautan, tanpa JS). Daftar dan kartu total dirender di server
 * dari `budget_overview`; hanya tombol pembuka sheet yang pulau klien (dimuat malas). Bagian
 * Tagihan menyusul (Task 11): sementara hanya keadaan kosong tanpa aksi.
 */

export type Bagian = 'anggaran' | 'tagihan';
/**
 * Segmen Rencana: Utang (S11) hanya di Pribadi, Tujuan (S13) di kedua ruang; keduanya dirender
 * halaman sendiri (`utang-section.tsx`, `tujuan-section.tsx`) dan dimuat terpisah dari `loadRencana`.
 */
export type Segment = Bagian | 'utang' | 'tujuan';

// Lebar eksplisit: `w-full` + `-mx-4` hanya menggeser; baris harus melebar 2 × 16 px agar bilah dan
// isinya selebar garis pemisah.
const ROW =
  'flex w-[calc(100%+2rem)] items-center -mx-4 px-4 hover-pointer:bg-hover active:bg-hover ' +
  focusRing;
const UNBUDGETED_ROW = `${ROW} min-h-15.5`;
// Rincian (S10): menjorok 16 px dengan garis kiri 2 px; selebar sisa kartu sampai tepi kanan.
// Toples (redesign Meong): ubin ketuk berisi gambar, nama, sisa; satu tombol pembuka sheet.
const JAR_TILE = `flex h-full w-full min-h-11 flex-col items-center rounded-xl border border-hairline bg-surface-2 p-2.5 hover-pointer:bg-hover active:bg-hover ${focusRing}`;
// Toples dengan tombol saudara "Lihat simulasi": wadah kartu di `<li>` agar bebas tombol bersarang.
const JAR_TILE_INNER = `flex w-full flex-1 min-h-11 flex-col items-center rounded-t-xl p-2.5 hover-pointer:bg-hover active:bg-hover ${focusRing}`;
const SUB_LIST = 'ml-4 border-l-2 border-hairline';
const SUB_ROW = `flex w-[calc(100%+1rem)] -mr-4 min-h-16 items-center py-2.5 pr-4 pl-3 hover-pointer:bg-hover active:bg-hover ${focusRing}`;
const ADD_SUB =
  'ml-4 flex min-h-11 items-center gap-1.5 border-l-2 border-hairline pl-3 text-meta font-bold text-accent-text hover-pointer:bg-hover active:bg-hover';

function bagianHref(ruang: Ruang, bagian: Segment, query: string): Route {
  const params = new URLSearchParams(query);
  if (bagian === 'anggaran') params.delete('bagian');
  else params.set('bagian', bagian);
  const q = params.toString();
  return `/${ruang}/rencana${q === '' ? '' : `?${q}`}` as Route;
}

function reviewLink(ruang: Ruang, query: string): Route {
  const params = new URLSearchParams(query);
  params.delete('bagian');
  const q = params.toString();
  return `/${ruang}/rencana/review${q === '' ? '' : `?${q}`}` as Route;
}

/** Segmen Anggaran | Tagihan | Tujuan, dan Utang di Pribadi saja (di Bersama tidak ada tautan mati, ui-ux:20). */
export function Segmen({ ruang, bagian, query }: { ruang: Ruang; bagian: Segment; query: string }) {
  const items: { b: Segment; label: string }[] = [
    { b: 'anggaran', label: 'Anggaran' },
    { b: 'tagihan', label: 'Tagihan' },
    { b: 'tujuan', label: TUJUAN_COPY.segment },
    ...(ruang === 'pribadi' ? [{ b: 'utang' as const, label: UTANG_COPY.segment }] : []),
  ];
  return (
    <nav aria-label="Bagian Rencana" className={`${segmentTrack} w-full`}>
      {items.map(({ b, label }) => (
        <Link
          key={b}
          href={bagianHref(ruang, b, query)}
          scroll={false}
          aria-current={b === bagian ? 'page' : undefined}
          className={segmentItemDense(b === bagian)}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}

/** Pengeluaran induk yang tidak jatuh ke rincian beranggaran (induk langsung + rincian tanpa anggaran). */
function outside(row: BudgetOverviewVM, subs: readonly BudgetOverviewVM[]): number {
  return row.spent - subs.reduce((n, s) => n + s.spent, 0);
}

/**
 * Transaksi tersaring untuk "Di luar rincian": induk dan rinciannya dalam periode ini, kecuali
 * rincian beranggaran. Jumlahnya sama dengan angka di baris (kategori yang sama, periode yang sama).
 */
function outsideHref(
  ruang: Ruang,
  query: string,
  period: PeriodVM,
  row: BudgetOverviewVM,
  subs: readonly BudgetOverviewVM[],
): Route {
  return buildHref(
    ruang,
    'transaksi',
    withFilterQuery(query, {
      categoryId: row.categoryId,
      exceptIds: subs.map((s) => s.categoryId),
      from: period.from,
      to: period.to,
    }),
  );
}

function Anggaran({ data, ruang, query }: { data: RencanaData; ruang: Ruang; query: string }) {
  const budgeted = budgetedRows(data.budgets);
  const unbudgeted = unbudgetedRows(data.budgets);
  const { title } = splitPeriodLabel(data.period.label);
  const newPeriod = budgeted.length === 0 && data.previous.budgetCount > 0;
  return (
    <>
      {budgeted.length > 0 || newPeriod ? (
        <div className="flex flex-col gap-0.5">
          <h2 className="text-header font-extrabold text-text">{title}</h2>
          <p className="text-meta font-medium text-text-muted">{periodSubtitle(data.period)}</p>
        </div>
      ) : null}
      {newPeriod ? (
        <section
          aria-label="Anggaran periode lalu"
          className="flex flex-col gap-3 rounded-xl border border-hairline bg-surface p-4"
        >
          <p className="flex items-start gap-2 text-label font-medium text-text-soft">
            <InfoIcon size={18} className="mt-px shrink-0" />
            <span className="text-pretty">
              {RENCANA_COPY.newPeriod(data.previous.budgetCount)}
              {data.previous.wajibCount > 0 ? ` ${RENCANA_COPY.newPeriodWajib}` : ''}
            </span>
          </p>
          <div className="flex flex-wrap items-start gap-2">
            <CopyBudgetsIsland />
            <SetBudgetIsland label={RENCANA_COPY.set} variant="secondary" />
          </div>
        </section>
      ) : null}
      <CopyConflictIsland />
      {budgeted.length > 0 || newPeriod || unbudgeted.some((r) => r.spent > 0) ? (
        <Link
          href={reviewLink(ruang, query)}
          className={`flex min-h-11 items-center gap-2 self-start text-meta font-bold text-accent-text hover-pointer:underline ${focusRing}`}
        >
          <ChartBarIcon size={18} />
          {REVIEW_COPY.link}
        </Link>
      ) : null}
      {budgeted.length === 0 && !newPeriod ? (
        <EmptyState
          art="fitur-anggaran"
          title={RENCANA_COPY.emptyBudgetTitle}
          headingLevel={2}
          description={RENCANA_COPY.emptyBudgetDescription}
          action={<SetBudgetIsland label={RENCANA_COPY.setFirst} variant="primary" />}
        />
      ) : null}
      {budgeted.length > 0 ? (
        <>
          <BudgetTotalCard totals={data.totals} labelledBy="rencana-total" />
          <ListCard title={RENCANA_COPY.budgeted} icon={<CalendarCheckIcon size={18} />}>
            <p className="pb-3 text-meta font-medium text-text-muted">{RENCANA_COPY.jarCaption}</p>
            <ul className="grid grid-cols-3 gap-2 pb-1 max-[26em]:grid-cols-2">
              {budgeted.map((row) => {
                const hasInsight =
                  budgetLevel(row) === 'near' &&
                  row.perkiraanLewat !== undefined &&
                  row.perkiraanLewat > 0;
                return (
                  <li
                    key={row.categoryId}
                    className={
                      hasInsight
                        ? 'flex min-w-0 flex-col justify-between rounded-xl border border-hairline bg-surface-2'
                        : 'min-w-0'
                    }
                  >
                    <BudgetRowIsland
                      categoryId={row.categoryId}
                      className={hasInsight ? JAR_TILE_INNER : JAR_TILE}
                    >
                      <BudgetJarView
                        row={row}
                        rincianCount={budgetedSubs(data.subBudgets, row.categoryId).length}
                      />
                    </BudgetRowIsland>
                    {hasInsight ? (
                      <SimulasiAnggaranIsland
                        ruang={ruang}
                        categoryId={row.categoryId}
                        categoryName={row.name}
                        className="border-t border-hairline px-2 py-1"
                      />
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </ListCard>
          {budgeted.some(
            (row) =>
              budgetedSubs(data.subBudgets, row.categoryId).length > 0 ||
              candidateSubs(data.subBudgets, row.categoryId).length > 0,
          ) ? (
            <ListCard title={RENCANA_COPY.rincianTitle}>
              <ul>
                {budgeted.map((row) => {
                  const subs = budgetedSubs(data.subBudgets, row.categoryId);
                  const candidates = candidateSubs(data.subBudgets, row.categoryId);
                  if (subs.length === 0 && candidates.length === 0) return null;
                  return (
                    <li key={row.categoryId} className={rowDivider}>
                      <p className="pt-3 pb-1 text-label font-semibold text-text">
                        {row.name}
                        {subs.length > 0 ? (
                          <span className="ml-2 text-meta font-medium text-text-muted">
                            {RENCANA_COPY.parentSpent}{' '}
                            <MoneyText value={row.spent} size="inherit" /> {RENCANA_COPY.parentOf}{' '}
                            <MoneyText value={row.budget ?? 0} size="inherit" />
                          </span>
                        ) : null}
                      </p>
                      {row.subAllocated !== null && subs.length > 0 ? (
                        <p className="pb-1 text-meta font-medium text-text-muted">
                          {RENCANA_COPY.subSummary(subs.length)} ·{' '}
                          <MoneyText value={row.subAllocated} size="inherit" />{' '}
                          {RENCANA_COPY.subAllocated}
                        </p>
                      ) : null}
                      {subs.length > 0 && outside(row, subs) > 0 ? (
                        <p className="pb-1 text-meta font-medium text-text-muted">
                          <Link
                            href={outsideHref(ruang, query, data.period, row, subs)}
                            className={`underline underline-offset-2 ${focusRing}`}
                          >
                            {RENCANA_COPY.outside}:{' '}
                            <MoneyText value={outside(row, subs)} size="inherit" />
                          </Link>
                        </p>
                      ) : null}
                      {subs.length > 0 ? (
                        <ul aria-label={RENCANA_COPY.subListLabel(row.name)} className={SUB_LIST}>
                          {subs.map((sub) => (
                            <li key={sub.categoryId}>
                              <BudgetRowIsland categoryId={sub.categoryId} className={SUB_ROW}>
                                <BudgetSubItemView row={sub} />
                              </BudgetRowIsland>
                            </li>
                          ))}
                        </ul>
                      ) : null}
                      {candidates.length > 0 ? (
                        <AddSubIsland
                          parentId={row.categoryId}
                          parentName={row.name}
                          className={ADD_SUB}
                        />
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </ListCard>
          ) : null}
        </>
      ) : null}
      {unbudgeted.length > 0 ? (
        <ListCard title={RENCANA_COPY.unbudgeted}>
          <ul>
            {unbudgeted.map((row) => (
              <li key={row.categoryId} className={rowDivider}>
                <BudgetRowIsland categoryId={row.categoryId} className={UNBUDGETED_ROW}>
                  <UnbudgetedItemView row={row} />
                </BudgetRowIsland>
              </li>
            ))}
          </ul>
        </ListCard>
      ) : budgeted.length > 0 ? (
        <ListCard title={RENCANA_COPY.unbudgeted}>
          <EmptyLine>{RENCANA_COPY.allBudgeted}</EmptyLine>
        </ListCard>
      ) : null}
      {budgeted.length > 0 && unbudgeted.length > 0 ? (
        // Laptop: aksi yang sama ada di header halaman (satu tombol bernama sama per layar).
        <SetBudgetIsland
          label={RENCANA_COPY.set}
          variant="secondary"
          plus
          className="w-full laptop:hidden"
        />
      ) : null}
    </>
  );
}

function BillGroup({
  title,
  icon,
  items,
}: {
  title: string;
  icon: React.ReactNode;
  items: BillItem[];
}) {
  if (items.length === 0) return null;
  return (
    <ListCard title={title} icon={icon}>
      <ul>
        {items.map((item) => (
          <BillRowItem key={item.occ?.occurrenceId ?? item.bill.billId} item={item} />
        ))}
      </ul>
    </ListCard>
  );
}

function SaranLangganan({
  items,
  totals,
}: {
  items: readonly SubscriptionSuggestionVM[];
  totals?: SubscriptionTotalsVM | null | undefined;
}) {
  if (items.length === 0) return null;
  return (
    <ListCard title={LANGGANAN_COPY.title} icon={<CalendarDotsIcon size={18} />}>
      <p className="pb-2.5 text-caption font-medium text-text-muted">{LANGGANAN_COPY.subtitle}</p>
      {totals !== null && totals !== undefined ? (
        <div className="mb-3 rounded-lg border border-hairline bg-surface-2 px-3 py-2.5">
          <dl className="grid grid-cols-1 gap-2 min-[22em]:grid-cols-2">
            <div className="min-w-0">
              <dt className="text-caption font-medium text-text-muted">
                {LANGGANAN_COPY.estimateMonthly}
              </dt>
              <dd className="text-label font-extrabold text-text">
                <MoneyText value={totals.monthly} kind="neutral" size="inherit" />
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-caption font-medium text-text-muted">
                {LANGGANAN_COPY.estimateYearly}
              </dt>
              <dd className="text-label font-extrabold text-text">
                <MoneyText value={totals.yearly} kind="neutral" size="inherit" />
              </dd>
            </div>
          </dl>
          <p className="mt-2 flex items-start gap-1.5 text-caption font-medium text-text-soft">
            <InfoIcon size={14} className="mt-0.5 shrink-0" />
            <span className="text-pretty">{LANGGANAN_COPY.estimateNote}</span>
          </p>
        </div>
      ) : null}
      <ul>
        {items.map((s) => (
          <li
            key={`${s.cadence}-${s.name.toLowerCase()}-${String(s.amount)}`}
            className={`${rowDivider} py-3`}
          >
            <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <p className="text-label font-bold break-words text-text">{s.name}</p>
                  {s.cadence === 'yearly' ? (
                    <span className="rounded-sm bg-surface-2 px-1.5 py-0.5 text-tag font-bold text-text-soft">
                      {LANGGANAN_COPY.yearlyBadge}
                    </span>
                  ) : null}
                </div>
                <p className="text-caption font-medium text-text-muted">
                  {s.cadence === 'yearly'
                    ? LANGGANAN_COPY.metaYearly(s.months, shortDateLabel(s.lastOn))
                    : LANGGANAN_COPY.meta(s.months, s.dayOfMonth)}
                </p>
              </div>
              <MoneyText value={s.amount} kind="neutral" size="list" />
            </div>
            {s.previousAmount !== null && s.priceDiff !== null ? (
              <p className="mt-1.5 flex flex-wrap items-center gap-1.5 rounded-md bg-warning-tint px-2 py-1 text-caption font-semibold text-warning">
                <span className="inline-flex items-center gap-1 font-bold">
                  <WarningCircleIcon size={14} weight="fill" className="shrink-0" />
                  {LANGGANAN_COPY.priceUpBadge}
                </span>
                <span className="text-pretty">
                  {LANGGANAN_COPY.priceChange(
                    formatRupiah(s.previousAmount),
                    formatRupiah(s.amount),
                    formatRupiah(s.priceDiff),
                  )}
                </span>
              </p>
            ) : null}
            <div className="mt-2 flex flex-wrap gap-2">
              <PromoteSubscriptionIsland
                prefill={{
                  name: s.name,
                  amount: s.amount,
                  dayOfMonth: s.dayOfMonth,
                  categoryId: s.categoryId,
                  accountId: s.accountId,
                  repeatValue: s.cadence === 'yearly' ? 'month:12' : 'month:1',
                  startsOn: s.startsOn,
                }}
              />
              <DismissSubscriptionIsland name={s.name} amount={s.amount} />
            </div>
          </li>
        ))}
      </ul>
    </ListCard>
  );
}

function Tagihan({
  data,
  ruang,
  query,
  kalender,
}: {
  data: RencanaData;
  ruang: Ruang;
  query: string;
  kalender: KalenderData | null;
}) {
  const g = groupBills(data);
  const active = g.overdue.length + g.period.length + g.next.length;
  return (
    <>
      {active === 0 ? (
        <EmptyState
          art="fitur-tagihan"
          title={RENCANA_COPY.emptyBillTitle}
          headingLevel={2}
          description={RENCANA_COPY.emptyBillDescription}
          action={<AddBillIsland label={TAGIHAN_COPY.add} variant="primary" />}
        />
      ) : null}
      <SaranLangganan items={data.subscriptions} totals={data.subscriptionTotals} />
      {kalender !== null && active > 0 ? (
        <JalurTagihan ruang={ruang} query={query} data={data} kal={kalender} />
      ) : (
        <>
          <BillGroup
            title={TAGIHAN_COPY.overdue}
            icon={<WarningCircleIcon size={18} weight="fill" className="text-danger" />}
            items={g.overdue}
          />
          <BillGroup
            title={TAGIHAN_COPY.thisPeriod}
            icon={<CalendarDotsIcon size={18} />}
            items={g.period}
          />
          <BillGroup
            title={TAGIHAN_COPY.next}
            icon={<CalendarDotsIcon size={18} />}
            items={g.next}
          />
        </>
      )}
      {active > 0 ? (
        <AddBillIsland
          label={TAGIHAN_COPY.add}
          variant="secondary"
          plus
          className="w-full laptop:hidden"
        />
      ) : null}
      {g.archived.length > 0 ? (
        <details className={`group ${card} px-4`}>
          <summary
            className={`flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-lg text-label font-bold text-text-soft ${focusRing}`}
          >
            {TAGIHAN_COPY.archived(g.archived.length)}
            <CaretDownIcon size={16} weight="bold" className="shrink-0 group-open:rotate-180" />
          </summary>
          <ul className="pb-1">
            {g.archived.map((bill) => (
              <li key={bill.billId} className={rowDivider}>
                <ArchivedBillView bill={bill} />
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </>
  );
}

export function RencanaReal({
  ruang,
  bagian,
  query,
  data,
  kalender = null,
}: {
  ruang: Ruang;
  bagian: Bagian;
  /** Query yang dibawa tautan (mode nyata: hanya `theme`), '' atau '?a=b'. */
  query: string;
  data: RencanaData;
  /** Proyeksi saldo + tagihan terbuka (`api.cashflow_calendar`); kosong = daftar kelompok lama. */
  kalender?: KalenderData | null;
}) {
  const hasBudgets = data.budgets.some((b) => b.budget !== null);
  const hasBills = data.bills.some((b) => !b.archived);
  const empty =
    !hasBudgets && !hasBills && data.previous.budgetCount === 0 && data.subscriptions.length === 0;
  const billNameByRoot: Record<string, string> = {};
  for (const b of data.bills) if (!b.archived) billNameByRoot[b.rootCategoryId] = b.name;
  const wajibRoots: Record<string, true> = {};
  for (const b of data.budgets) if (b.budget !== null && b.wajib) wajibRoots[b.categoryId] = true;
  return (
    <RencanaHostIsland
      ruang={ruang}
      month={data.period.labelMonth.slice(0, 7)}
      range={splitPeriodLabel(data.period.label).range}
      rows={data.budgets}
      subRows={data.subBudgets}
      previous={data.previous.amounts}
      billNameByRoot={billNameByRoot}
      bill={{
        bills: data.bills,
        occurrences: [...data.due, ...data.upcoming],
        accounts: data.accounts,
        categories: data.categories,
        today: data.today,
        wajibRoots,
      }}
    >
      <PageHeader
        title="Rencana"
        action={
          bagian === 'anggaran' && hasBudgets && unbudgetedRows(data.budgets).length > 0 ? (
            <SetBudgetIsland label={RENCANA_COPY.set} variant="secondary" plus />
          ) : bagian === 'tagihan' && hasBills ? (
            <AddBillIsland label={TAGIHAN_COPY.add} variant="secondary" plus />
          ) : undefined
        }
      />
      <div className="flex flex-col gap-3 laptop:max-w-180">
        <Segmen ruang={ruang} bagian={bagian} query={query} />
        {bagian === 'anggaran' ? (
          <BagiPendapatanIsland key={ruang + data.period.from} periode={data.period.label} />
        ) : null}
        {empty ? (
          <EmptyState
            art="meong-semangat"
            title={RENCANA_COPY.emptyTitle(ruang)}
            headingLevel={2}
            description={RENCANA_COPY.emptyDescription}
            action={
              <div className="flex flex-wrap items-center justify-center gap-2">
                <SetBudgetIsland label={RENCANA_COPY.setFirst} variant="primary" />
                <AddBillIsland label={TAGIHAN_COPY.add} variant="secondary" />
              </div>
            }
          />
        ) : bagian === 'anggaran' ? (
          <Anggaran data={data} ruang={ruang} query={query} />
        ) : (
          <Tagihan data={data} ruang={ruang} query={query} kalender={kalender} />
        )}
      </div>
    </RencanaHostIsland>
  );
}

/** Gagal muat (galat loader ditangkap page): salinan tetap + Coba lagi (`router.refresh`). */
export function RencanaFailed() {
  return (
    <>
      <PageHeader title="Rencana" />
      <div className="laptop:max-w-180">
        <ErrorState
          title={RENCANA_COPY.failedTitle}
          description={RENCANA_COPY.failedDescription}
          actions={<RetryIsland />}
        />
      </div>
    </>
  );
}
