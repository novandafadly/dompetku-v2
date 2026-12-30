import { monthName } from '@dompetku/domain';
import type { Route } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { CaretRightIcon } from '@/components/ui/icons/caret-right';
import { ListCard } from '@/components/ui/list-card';
import { MoneyText } from '@/components/ui/money-text';
import { card, focusRing, heroCard, rowDivider } from '@/components/ui/styles';
import { BigAmount } from '@/features/laporan/big-amount';
import { laporanHref } from '@/features/laporan/href';
import { PeriodPicker } from '@/features/laporan/period-picker';
import { bulanTahunLabel } from '@/features/laporan/present';
import { debtSentence } from '@/features/ledger/patungan-copy';
import { BERDUA_COPY as C } from '@/features/review-berdua/copy';
import type { ReviewBerduaData } from '@/features/review-berdua/types';
import { buildPatunganHref } from '@/features/shell/patungan-hrefs';
import { PageHeader } from '@/features/shell/page-header';
import { AgreementIsland } from './review-berdua-islands';
import { ReviewCopyIsland } from './review-islands';
import { ReviewBudgetsView, ReviewUnbudgetedView } from './review-views';

/**
 * Review berdua (Bersama dua anggota): uang bersama, yang berubah, kesepakatan setoran. Server
 * Component; semua angka dari SQL. Netral: tanpa merah, peringkat, atau saran nominal.
 */
const WRAP = 'flex flex-col gap-3 tablet:gap-4 laptop:max-w-250';
const textLink = `inline-flex min-h-11 items-center gap-1 self-start rounded-md text-label font-bold text-accent-text hover-pointer:underline ${focusRing}`;

function hrefWith(path: string, query: string, set: Record<string, string | null>): Route {
  const p = new URLSearchParams(query);
  for (const [k, v] of Object.entries(set)) {
    if (v === null) p.delete(k);
    else p.set(k, v);
  }
  const q = p.toString();
  return `${path}${q === '' ? '' : `?${q}`}` as Route;
}

function Row({ label, children, total }: { label: string; children: ReactNode; total?: boolean }) {
  return (
    <div
      className={`flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 py-2.25 text-label text-text ${rowDivider} ${total ? 'font-extrabold' : 'font-medium'}`}
    >
      <dt className="min-w-0 break-words">{label}</dt>
      <dd className="ml-auto font-bold whitespace-nowrap">{children}</dd>
    </div>
  );
}

/** Baris bertanda; nol tidak tampil. */
function Signed({ label, value }: { label: string; value: number }) {
  if (value === 0) return null;
  return (
    <Row label={label}>
      {value > 0 ? '+' : '−'}
      <MoneyText value={Math.abs(value)} size="inherit" />
    </Row>
  );
}

function MoneyCard({ query, data }: { query: string; data: ReviewBerduaData }) {
  const { money, split } = data;
  const debt = split?.amount == null ? null : debtSentence(split, split.amount);
  const iOwe = split !== null && split.debtorId === split.me.id;
  const paid = money.members.filter((m) => m.splitPaid > 0);
  return (
    <section
      aria-labelledby="rb-uang"
      className={`flex flex-col gap-2 p-4 @container laptop:p-6 ${heroCard}`}
    >
      <h2 id="rb-uang" className="text-label font-bold text-text-soft">
        {C.money}
      </h2>
      <BigAmount value={money.closing} kind="neutral" />
      <p className="text-label font-bold text-text">{C.change(money.change)}</p>
      <dl>
        {money.opening === 0 ? null : (
          <Row label={C.opening}>
            <MoneyText value={money.opening} size="inherit" />
          </Row>
        )}
        {money.members.map((m) => (
          <Signed key={m.userId} label={C.deposit(m.name)} value={m.setoran} />
        ))}
        <Signed label={C.income} value={money.income} />
        <Signed label={C.spending} value={-money.spending} />
        {money.members.map((m) => (
          <Signed key={m.userId} label={C.withdrawn(m.name)} value={-m.diambil} />
        ))}
        <Signed label={C.other} value={money.other} />
        <Row label={C.closing} total>
          <MoneyText value={money.closing} size="inherit" />
        </Row>
      </dl>
      {paid.map((m) => (
        <p key={m.userId} className="text-meta font-medium break-words text-text-soft">
          {C.splitPaid(m.name, m.isMe, m.splitPaid)}
        </p>
      ))}
      {split === null || split.splitCount === 0 ? null : (
        <>
          {debt === null ? null : (
            <p className="text-meta font-medium break-words text-text-soft">
              {C.splitNow} {debt.before}
              <span className="whitespace-nowrap">{debt.amount}</span>
              {debt.after}
            </p>
          )}
          <Link href={buildPatunganHref(query, iOwe ? 'lunasi' : undefined)} className={textLink}>
            {iOwe ? C.settle : C.openSplit}
            <CaretRightIcon size={14} weight="bold" />
          </Link>
        </>
      )}
    </section>
  );
}

function ChangesCard({
  query,
  data,
  month,
  prevMonth,
}: {
  query: string;
  data: ReviewBerduaData;
  month: string;
  prevMonth: string;
}) {
  return (
    <ListCard title={C.changes(prevMonth)}>
      {data.review.period.isCurrent ? (
        <p className="pt-1 text-label font-medium text-text-muted">{C.changesLater}</p>
      ) : data.changes.length === 0 ? (
        <p className="pt-1 text-label font-medium text-text-muted">{C.noChanges}</p>
      ) : (
        <ul>
          {data.changes.map((k) => (
            <li
              key={k.categoryId}
              className={`flex flex-wrap items-baseline justify-between gap-x-3 py-2.25 text-label font-medium text-text ${rowDivider}`}
            >
              <span className="min-w-0 break-words">
                {k.name} {C.changeRow(k.delta)}
              </span>
              <span className="ml-auto font-bold whitespace-nowrap">
                <MoneyText value={Math.abs(k.delta)} size="inherit" />
              </span>
            </li>
          ))}
        </ul>
      )}
      {data.review.period.isCurrent ? null : (
        <p className="text-meta font-medium text-text-muted">
          {C.days(prevMonth, data.money.prevDays, month, data.money.days)}
        </p>
      )}
      <Link
        href={laporanHref('bersama', query, {
          periode: data.review.period.isCurrent ? null : data.review.period.labelMonth.slice(0, 7),
        })}
        className={textLink}
      >
        {C.toReport(month)}
        <CaretRightIcon size={14} weight="bold" />
      </Link>
    </ListCard>
  );
}

/** Setoran periode yang dilihat terhadap kesepakatannya, lalu kemajuan tujuan bersama. */
function ProgressCard({
  data,
  month,
  title,
}: {
  data: ReviewBerduaData;
  month: string;
  title: string;
}) {
  const { viewed, goals, money } = data;
  const showDeposits = money.hasActivity || viewed.agreed !== null;
  if (!showDeposits && goals.length === 0) return null;
  return (
    <ListCard title={title}>
      {showDeposits ? (
        <dl>
          {viewed.members.map((m) => (
            <Row key={m.userId} label={C.depositedIn(m.name, month)}>
              {C.ofAgreed(m.deposited, m.agreed)}
            </Row>
          ))}
        </dl>
      ) : null}
      {goals.length === 0 ? null : (
        <>
          <h3 className="pt-2 text-meta font-bold text-text-soft">{C.goals}</h3>
          <dl>
            {goals.map((g) => (
              <Row key={g.goalId} label={g.name}>
                {C.goalOf(g.saved, g.target)}
              </Row>
            ))}
          </dl>
        </>
      )}
    </ListCard>
  );
}

export function ReviewBerduaReal({ query, data }: { query: string; data: ReviewBerduaData }) {
  const { review, money, next } = data;
  const { period } = review;
  const title = period.label.split(' · ')[0] ?? period.label;
  const viewed = period.labelMonth.slice(0, 7);
  const month = monthName(viewed);
  const nextMonth = monthName(next.labelMonth.slice(0, 7));
  const prevMonth = monthName(period.prev ?? viewed);
  const hasBudgets = review.budgets.some((b) => b.budget !== null);
  const partner = next.members.find((m) => !m.isMe)?.name ?? '';
  return (
    <>
      <PageHeader title={C.title(title)} />
      <div className={WRAP}>
        <p aria-hidden="true" className="text-title font-extrabold text-text laptop:hidden">
          {C.link}
        </p>
        <PeriodPicker
          ruang="bersama"
          period={period}
          query={query}
          showBasis={false}
          hrefFor={({ periode }) =>
            // Periode berjalan juga disebut: tanpa `periode` halaman membuka periode yang selesai.
            hrefWith('/bersama/rencana/review', query, {
              periode: periode ?? next.labelMonth.slice(0, 7),
            })
          }
        />
        <div className="flex flex-col gap-3 tablet:gap-4 laptop:grid laptop:grid-cols-2 laptop:items-start">
          <div className="flex min-w-0 flex-col gap-3 tablet:gap-4">
            {money.hasActivity ? (
              <>
                <MoneyCard query={query} data={data} />
                <ChangesCard query={query} data={data} month={month} prevMonth={prevMonth} />
              </>
            ) : (
              <p className={`p-4 text-label font-medium text-text-muted ${card}`}>{C.noActivity}</p>
            )}
          </div>
          <div className="flex min-w-0 flex-col gap-3 tablet:gap-4">
            <ProgressCard data={data} month={month} title={C.agreementSection(nextMonth)} />
            <AgreementIsland agreement={next} month={nextMonth} partner={partner} />
            {review.copy === null ? null : (
              <ReviewCopyIsland
                ruang="bersama"
                toMonth={review.copy.toMonth}
                fromTitle={title}
                toTitle={bulanTahunLabel(review.copy.toMonth)}
                count={review.copy.count}
              />
            )}
            <Link
              href={hrefWith('/bersama/rencana', query, { bagian: 'anggaran', periode: viewed })}
              className={textLink}
            >
              {C.budgetLink(month)}
              <CaretRightIcon size={14} weight="bold" />
            </Link>
            {hasBudgets || review.unbudgeted.length > 0 ? (
              <details className="flex flex-col gap-3">
                <summary
                  className={`min-h-11 cursor-pointer rounded-md py-3 text-label font-bold text-text-soft ${focusRing}`}
                >
                  {C.folded}
                </summary>
                <div className="flex flex-col gap-3">
                  {hasBudgets ? <ReviewBudgetsView budgets={review.budgets} /> : null}
                  {review.unbudgeted.length > 0 ? (
                    <ReviewUnbudgetedView rows={review.unbudgeted} />
                  ) : null}
                </div>
              </details>
            ) : null}
          </div>
        </div>
      </div>
    </>
  );
}
