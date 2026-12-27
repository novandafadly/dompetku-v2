import { formatRupiah, shortDateLabel, weekdayShort, dayOfMonth } from '@dompetku/domain';
import type { Route } from 'next';
import Link from 'next/link';
import { Jejak } from '@/components/meong/jejak';
import { Meong } from '@/components/meong/cat';
import { InfoIcon } from '@/components/ui/icons/info';
import { WarningCircleIcon } from '@/components/ui/icons/warning-circle';
import { MoneyText } from '@/components/ui/money-text';
import { segmentItemDense, segmentTrack } from '@/components/ui/segment-styles';
import { card, rowDivider } from '@/components/ui/styles';
import type { Ruang } from '@/features/ledger/types';
import { BillAmountColumn, BillBodyView } from '@/features/rencana/bill-row-view';
import { buildJalur, saldoPct, type JalurRow, type JalurStop } from '@/features/rencana/jalur';
import { KALENDER_COPY as C } from '@/features/rencana/kalender-copy';
import type { KalenderData, KalenderDays, RencanaData } from '@/features/rencana/types';
import { BillBodyIsland } from './rencana-islands';
import { BILL_BODY, BillRowItem } from './tagihan-row';

/**
 * Jalur tagihan (redesign Meong, menggantikan layar Kalender arus kas yang terpisah): ringkasan
 * saldo, pemilih 30/60/90 hari, lalu titik-titik tagihan dengan jejak kaki (satu telapak = satu
 * hari). Server Component penuh; hanya tombol Bayar/Batalkan/buka sheet yang pulau klien (sama
 * dengan daftar lama). Semua nominal dari SQL (`api.cashflow_calendar`).
 */

const WINDOWS: readonly KalenderDays[] = [30, 60, 90];

function hariHref(ruang: Ruang, query: string, days: KalenderDays): Route {
  const p = new URLSearchParams(query);
  p.set('bagian', 'tagihan');
  p.delete('hari');
  if (days !== 30) p.set('hari', String(days));
  return `/${ruang}/rencana?${p.toString()}` as Route;
}

const fullDate = (d: string) => `${shortDateLabel(d)} ${d.slice(0, 4)}`;

function Kurang() {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-danger-tint px-2 py-0.5 text-caption font-bold text-danger">
      <WarningCircleIcon size={12} weight="fill" />
      {C.shortBadge}
    </span>
  );
}

function Ringkasan({ kal }: { kal: KalenderData }) {
  return (
    <section aria-label="Ringkasan proyeksi saldo" className={`${card} flex flex-col gap-3 p-4`}>
      <div className="grid grid-cols-2 gap-3">
        <div className="flex flex-col gap-0.5">
          <span className="text-caption font-semibold text-text-muted">{C.startBalance}</span>
          {kal.startBalance === 0 ? (
            <span className="text-body font-bold text-text-muted">{C.noBalance}</span>
          ) : (
            <MoneyText
              value={kal.startBalance}
              kind="neutral"
              size="list"
              className={kal.startBalance < 0 ? 'text-danger' : 'text-text'}
            />
          )}
        </div>
        <div className="flex flex-col gap-0.5">
          <span className="text-caption font-semibold text-text-muted">{C.lowestBalance}</span>
          <div className="flex flex-wrap items-center gap-1.5">
            {kal.lowestBalance === 0 ? (
              <span className="text-body font-bold text-text-muted">{C.zeroBalance}</span>
            ) : (
              <MoneyText
                value={kal.lowestBalance}
                kind="neutral"
                size="list"
                className={kal.lowestBalance < 0 ? 'text-danger' : 'text-text'}
              />
            )}
            {kal.lowestBalance < 0 ? <Kurang /> : null}
          </div>
          <span className="text-caption font-medium text-text-muted">
            {fullDate(kal.lowestDay)}
          </span>
        </div>
      </div>
      <div className="flex items-baseline justify-between gap-3 border-t border-hairline pt-3">
        <span className="text-caption font-semibold text-text-muted">{C.billsTotal}</span>
        <span className="text-meta font-semibold text-text-soft">
          {kal.totalBillsCount === 0 ? (
            C.noBills
          ) : (
            <>
              {C.billsCount(kal.totalBillsCount)} ·{' '}
              <MoneyText value={kal.totalBillsAmount} kind="neutral" size="inherit" />
            </>
          )}
        </span>
      </div>
      {kal.firstShortDay !== null ? (
        <p
          role="status"
          className="flex items-start gap-2 rounded-lg bg-danger-tint px-3 py-2 text-meta font-semibold text-danger"
        >
          <WarningCircleIcon size={18} weight="fill" className="mt-0.5 shrink-0" />
          <span>{C.shortStarts(fullDate(kal.firstShortDay))}</span>
        </p>
      ) : null}
      <p className="flex items-start gap-2 text-caption font-medium text-text-muted">
        <InfoIcon size={16} className="mt-0.5 shrink-0" />
        <span className="text-pretty">{C.honestNote}</span>
      </p>
    </section>
  );
}

function Baris({ row }: { row: JalurRow }) {
  const { item } = row;
  const { occ, bill } = item;
  // Perkiraan belum punya kemunculan: tidak ada Bayar, hanya lencana.
  if (row.projected || occ === null) {
    return (
      <li className={rowDivider}>
        <div className="-mx-4 flex flex-wrap items-start">
          <BillBodyIsland billId={bill.billId} className={BILL_BODY}>
            <BillBodyView item={item} caret />
          </BillBodyIsland>
          <BillAmountColumn amount={row.amount}>
            <span className="rounded-full border border-hairline px-2 py-0.5 text-caption font-semibold text-text-muted">
              {C.projectedBadge}
            </span>
          </BillAmountColumn>
        </div>
      </li>
    );
  }
  return <BillRowItem item={item} />;
}

function Judul({ stop }: { stop: JalurStop }) {
  if (stop.kind === 'lewat') {
    return (
      <p className="flex items-center gap-1.5 text-label font-extrabold text-danger">
        <WarningCircleIcon size={16} weight="fill" />
        {`Lewat jatuh tempo · ${String(stop.rows.length)} tagihan`}
      </p>
    );
  }
  const n = stop.daysAhead ?? 0;
  const jarak = n === 0 ? 'Hari ini' : n === 1 ? 'Besok' : `${String(n)} hari lagi`;
  return (
    <p className="text-label font-extrabold text-text">
      {jarak}
      {stop.day === null ? null : ` · ${shortDateLabel(stop.day)}`}
      {stop.rows.length > 0 ? ` · ${String(stop.rows.length)} tagihan` : ''}
    </p>
  );
}

function Chip({ stop }: { stop: JalurStop }) {
  if (stop.kind === 'lewat' || stop.day === null) {
    return (
      <span
        aria-hidden="true"
        className="flex size-11 items-center justify-center rounded-xl bg-danger-tint text-danger"
      >
        <WarningCircleIcon size={20} weight="fill" />
      </span>
    );
  }
  return (
    <span
      aria-hidden="true"
      className="flex size-11 flex-col items-center justify-center rounded-xl border border-hairline bg-surface-2"
    >
      <span className="text-tiny font-bold tracking-eyebrow text-text-muted uppercase">
        {weekdayShort(stop.day)}
      </span>
      <span className="text-subheading/none font-extrabold text-text">{dayOfMonth(stop.day)}</span>
    </span>
  );
}

function SaldoJadi({ stop, start }: { stop: JalurStop; start: number }) {
  if (stop.closing === null) return null;
  const pct = saldoPct(stop.closing, start);
  return (
    <div className="flex flex-col gap-1.5 py-3">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <span className="text-meta font-semibold text-text-muted">Saldo jadi</span>
        <span className="flex items-center gap-1.5">
          {stop.closing === 0 ? (
            <span className="text-label font-bold text-text-muted">{C.zeroBalance}</span>
          ) : (
            <MoneyText
              value={stop.closing}
              kind="neutral"
              size="list"
              className={stop.closing < 0 ? 'text-danger' : 'text-text'}
            />
          )}
          {stop.short ? <Kurang /> : null}
        </span>
      </div>
      <span aria-hidden="true" className="h-1.5 w-full overflow-hidden rounded-sm bg-surface-2">
        <span
          className={`block h-full ${stop.short ? 'bg-danger' : 'bg-chart-aman'}`}
          style={{ width: `${String(pct)}%` }}
        />
      </span>
    </div>
  );
}

function HariIni({ stop, kal }: { stop: JalurStop; kal: KalenderData }) {
  const lewat = stop.rows.length;
  return (
    <div className="flex items-center gap-3 py-3">
      <svg viewBox="0 -18 64 74" width={48} height={56} aria-hidden="true" className="shrink-0">
        <Meong x={32} y={40} scale={0.55} pose="bangun" />
      </svg>
      <p className="text-meta font-medium text-text-soft">
        {lewat === 0 && kal.days[0]?.overdueCount === 0
          ? C.nothingOverdue
          : C.afterOverdue(formatRupiah(stop.closing ?? kal.startBalance))}
      </p>
    </div>
  );
}

function Titik({ stop, kal, last }: { stop: JalurStop; kal: KalenderData; last: boolean }) {
  return (
    <li className="flex gap-x-3" data-stop={stop.kind}>
      <div className="flex w-12 shrink-0 flex-col items-center">
        <Chip stop={stop} />
        {last ? null : <Jejak hari={stop.gapToNext} />}
      </div>
      <div className="flex min-w-0 flex-1 flex-col pb-4">
        <div className="flex min-h-11 items-center">
          <Judul stop={stop} />
        </div>
        {stop.kind === 'hari-ini' && stop.rows.length === 0 ? (
          <HariIni stop={stop} kal={kal} />
        ) : null}
        {stop.rows.length > 0 ? (
          <div className={`${card} px-4`}>
            <ul>
              {stop.rows.map((r) => (
                <Baris key={r.key} row={r} />
              ))}
            </ul>
            {stop.kind === 'lewat' ? null : <SaldoJadi stop={stop} start={kal.startBalance} />}
          </div>
        ) : null}
      </div>
    </li>
  );
}

export function JalurTagihan({
  ruang,
  query,
  data,
  kal,
}: {
  ruang: Ruang;
  query: string;
  data: Pick<RencanaData, 'bills' | 'due' | 'upcoming'>;
  kal: KalenderData;
}) {
  const { stops, leftover } = buildJalur(data, kal);
  return (
    <>
      <nav aria-label={C.windowAria} className={`${segmentTrack} w-full`}>
        {WINDOWS.map((d) => (
          <Link
            key={d}
            href={hariHref(ruang, query, d)}
            scroll={false}
            aria-current={d === kal.daysWindow ? 'page' : undefined}
            className={segmentItemDense(d === kal.daysWindow)}
          >
            {C.windowLabel(d)}
          </Link>
        ))}
      </nav>
      <Ringkasan kal={kal} />
      <ol aria-label="Jalur tagihan" className="flex flex-col">
        {stops.map((s, i) => (
          <Titik
            key={`${s.kind}-${s.day ?? 'lewat'}`}
            stop={s}
            kal={kal}
            last={i === stops.length - 1}
          />
        ))}
      </ol>
      {leftover.length > 0 ? (
        <section aria-label={C.leftoverTitle} className={`${card} px-4 pb-1`}>
          <h2 className="pt-3 pb-1 text-label font-bold text-text-soft">{C.leftoverTitle}</h2>
          <ul>
            {leftover.map((item) => (
              <BillRowItem key={item.occ?.occurrenceId ?? item.bill.billId} item={item} />
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}
