import { monthName, type Rupiah } from '@dompetku/domain';
import type { ReactNode } from 'react';
import { ArrowDownIcon } from '@/components/ui/icons/arrow-down';
import { CircleIcon } from '@/components/ui/icons/circle';
import { InfoIcon } from '@/components/ui/icons/info';
import { MinusCircleIcon } from '@/components/ui/icons/minus-circle';
import { PlusCircleIcon } from '@/components/ui/icons/plus-circle';
import { MoneyText } from '@/components/ui/money-text';
import { SpaceTag } from '@/components/ui/space-tag';
import { heroCard } from '@/components/ui/styles';
import type { Ruang } from '@/features/ledger/types';
import { BigAmount } from './big-amount';
import type { LaporanPeriodVM, LaporanSummaryVM } from './types';

function LedgerRow({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 border-t border-hairline py-2.25 text-label font-medium text-text first:border-t-0">
      <dt>{label}</dt>
      <dd className="ml-auto">{children}</dd>
    </div>
  );
}

function Note({ icon, children }: { icon?: ReactNode; children: ReactNode }) {
  return (
    <p className="flex items-start gap-2 text-meta font-medium text-text-soft">
      <span className="mt-px shrink-0 text-text-muted">{icon ?? <InfoIcon size={16} />}</span>
      <span>{children}</span>
    </p>
  );
}

/** Catatan pembanding / periode (keputusan 2: periode berjalan tidak dibandingkan). */
function buildNotes(period: LaporanPeriodVM, summary: LaporanSummaryVM): ReactNode[] {
  const prevName = monthName(summary.previous.labelMonth.slice(0, 7));
  const notes: ReactNode[] = [];
  if (period.isCurrent) {
    notes.push(<Note key="run">Periode belum selesai; angka masih bisa bertambah.</Note>);
    if (summary.previous.pengeluaran > 0) {
      notes.push(
        <Note key="prev">
          {`${prevName} (lengkap): `}
          <MoneyText value={summary.previous.pengeluaran} size="inherit" /> pengeluaran.
        </Note>,
      );
    }
  } else if (summary.deltaPengeluaran !== null) {
    const d = summary.deltaPengeluaran;
    notes.push(
      d === 0 ? (
        <Note key="delta">{`Sama seperti ${prevName}`}</Note>
      ) : (
        <Note key="delta" icon={<ArrowDownIcon size={16} className={d > 0 ? 'rotate-180' : ''} />}>
          <MoneyText value={Math.abs(d)} size="inherit" />
          {d < 0 ? ' lebih sedikit dari ' : ' lebih banyak dari '}
          {prevName}
        </Note>
      ),
    );
  }
  if (period.basis === 'kalender') {
    notes.push(
      <Note key="kal">
        Bulan kalender memotong periode gajian, jadi angkanya bisa berbeda dari tampilan periode
        gajian.
      </Note>,
    );
  }
  return notes;
}

/**
 * Ringkasan periode (S9-LP1): Pengeluaran besar, buku besar tiga baris (Pemasukan, Pengeluaran,
 * Selisih dengan kata + ikon), catatan. Server Component. Semua nominal dari `period_trend` (SQL).
 */
export function SummaryCardView({
  ruang,
  period,
  summary,
  title,
  labelledBy,
  uangBersama,
}: {
  ruang: Ruang;
  period: LaporanPeriodVM;
  summary: LaporanSummaryVM;
  /** Nama periode (`Oktober 2026`). */
  title: string;
  labelledBy: string;
  /**
   * Ruang Bersama: perubahan saldo uang bersama periode ini (SQL). Menggantikan baris Selisih
   * ("Defisit" hampir selalu muncul karena setoran bukan pemasukan).
   */
  uangBersama?: Rupiah | undefined;
}) {
  const sel = summary.selisih;
  const notes = buildNotes(period, summary);
  return (
    <section
      aria-labelledby={labelledBy}
      data-testid="laporan-ringkasan"
      className={`flex flex-col gap-3 p-4 @container laptop:p-6 ${heroCard}`}
    >
      <div className="flex items-start justify-between gap-2">
        <h2 id={labelledBy} className="text-label font-bold text-text-soft">
          {`Pengeluaran ${title}`}
        </h2>
        <SpaceTag space={ruang} cat />
      </div>
      <BigAmount value={summary.pengeluaran} />
      <dl>
        <LedgerRow label="Pemasukan">
          <MoneyText
            value={summary.pemasukan}
            kind={summary.pemasukan > 0 ? 'income' : 'neutral'}
            size="inherit"
            className="font-bold"
          />
        </LedgerRow>
        <LedgerRow label="Pengeluaran">
          <MoneyText
            value={summary.pengeluaran === 0 ? 0 : -summary.pengeluaran}
            size="inherit"
            className="font-bold"
          />
        </LedgerRow>
        {uangBersama === undefined ? (
          <LedgerRow
            label={
              <span className="flex items-center gap-1.5 font-extrabold">
                {sel > 0 ? (
                  <PlusCircleIcon size={14} weight="fill" className="text-income" />
                ) : sel < 0 ? (
                  <MinusCircleIcon size={14} weight="fill" className="text-danger" />
                ) : (
                  <CircleIcon size={14} className="text-text-soft" />
                )}
                <span>Selisih</span>
                <span className="font-bold">
                  {sel > 0 ? 'Surplus' : sel < 0 ? 'Defisit' : 'Seimbang'}
                </span>
              </span>
            }
          >
            <MoneyText
              value={sel}
              kind={sel > 0 ? 'income' : 'neutral'}
              size="inherit"
              className={`font-extrabold ${sel < 0 ? 'text-danger' : ''}`}
            />
          </LedgerRow>
        ) : (
          <LedgerRow
            label={
              <span className="font-extrabold">
                {uangBersama > 0
                  ? 'Uang bersama naik'
                  : uangBersama < 0
                    ? 'Uang bersama turun'
                    : 'Uang bersama tetap'}
              </span>
            }
          >
            <MoneyText value={Math.abs(uangBersama)} size="inherit" className="font-extrabold" />
          </LedgerRow>
        )}
      </dl>
      {notes.length > 0 ? <div className="flex flex-col gap-1.5">{notes}</div> : null}
    </section>
  );
}
