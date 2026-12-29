'use client';

import { formatRibuan, formatRupiah, shortDateLabel, type Rupiah } from '@dompetku/domain';
import { useEffect, useId, useRef, useState, type ReactNode, type SubmitEvent } from 'react';
import { Button } from '@/components/ui/button';
import { InfoIcon } from '@/components/ui/icons/info';
import { WarningIcon } from '@/components/ui/icons/warning';
import { WarningCircleIcon } from '@/components/ui/icons/warning-circle';
import { WarningOctagonIcon } from '@/components/ui/icons/warning-octagon';
import { MoneyText } from '@/components/ui/money-text';
import { Sheet } from '@/components/ui/sheet';
import { TextField } from '@/components/ui/text-field';
import type { ActionResult, Ruang } from '@/features/ledger/types';
import type {
  BudgetComparisonVM,
  BudgetInsightSnapshotVM,
  BudgetSimulationOutcomeVM,
  BudgetSimulationResultVM,
} from '@/features/rencana/types';
import { muatInsightAnggaranAction, simulasiAnggaranAction } from '../_actions/rencana';

export type MuatInsightFn = (input: {
  categoryId: string;
}) => Promise<ActionResult<BudgetInsightSnapshotVM | null>>;

export type SimulasiInsightFn = (input: {
  categoryId: string;
  nominal: string;
  versi?: string;
}) => Promise<ActionResult<BudgetSimulationResultVM | null>>;

function Notice({ tone, children }: { tone: 'info' | 'warning' | 'danger'; children: ReactNode }) {
  const Ikon = tone === 'danger' ? WarningOctagonIcon : tone === 'warning' ? WarningIcon : InfoIcon;
  const cls =
    tone === 'danger'
      ? 'bg-danger-tint text-danger'
      : tone === 'warning'
        ? 'bg-warning-tint text-warning'
        : 'bg-surface-2 text-text-soft';
  return (
    <p className={`flex items-start gap-2 rounded-lg p-3 text-label font-semibold ${cls}`}>
      <Ikon size={18} weight={tone === 'info' ? 'regular' : 'fill'} className="mt-0.5 shrink-0" />
      <span className="min-w-0 text-pretty">{children}</span>
    </p>
  );
}

function formatRentang(from: string, to: string): string {
  return from === to ? shortDateLabel(from) : `${shortDateLabel(from)} – ${shortDateLabel(to)}`;
}

function formatSisa(remaining: Rupiah): ReactNode {
  if (remaining < 0) {
    return (
      <span className="font-bold text-danger">
        Lewat <MoneyText value={-remaining} size="inherit" />
      </span>
    );
  }
  if (remaining === 0) {
    return <span className="font-bold text-danger">Terpakai penuh</span>;
  }
  return <MoneyText value={remaining} size="inherit" />;
}

function PembandingSection({ comparison }: { comparison: BudgetComparisonVM | null }) {
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-1.5 rounded-xl border border-hairline bg-surface-2 p-3"
    >
      <h3 id={headingId} className="text-label font-bold text-text">
        Dibanding periode lalu
      </h3>
      {comparison === null ? (
        <p className="text-label text-text-soft">Belum ada data pembanding</p>
      ) : (
        <>
          <p className="text-label font-semibold text-text text-pretty">
            {comparison.delta > 0 ? (
              <>
                Selama {comparison.days} hari pertama, pengeluaran naik{' '}
                <MoneyText value={comparison.delta} size="inherit" className="font-extrabold" />.
              </>
            ) : comparison.delta < 0 ? (
              <>
                Selama {comparison.days} hari pertama, pengeluaran turun{' '}
                <MoneyText value={-comparison.delta} size="inherit" className="font-extrabold" />.
              </>
            ) : (
              <>Selama {comparison.days} hari pertama, pengeluaran sama dengan periode lalu.</>
            )}
          </p>
          <dl className="flex flex-col gap-1 text-caption text-text-soft [&_.num]:whitespace-normal! [&_.num]:[overflow-wrap:anywhere]">
            <div className="flex flex-wrap items-baseline justify-between gap-x-2">
              <dt>Periode ini ({formatRentang(comparison.currentFrom, comparison.currentTo)})</dt>
              <dd className="ml-auto font-bold text-text">
                <MoneyText value={comparison.currentSpent} size="inherit" />
              </dd>
            </div>
            <div className="flex flex-wrap items-baseline justify-between gap-x-2">
              <dt>
                Periode lalu ({formatRentang(comparison.previousFrom, comparison.previousTo)})
              </dt>
              <dd className="ml-auto font-bold text-text">
                <MoneyText value={comparison.previousSpent} size="inherit" />
              </dd>
            </div>
          </dl>
          <p className="text-caption text-text-muted">
            Belanja hari ini masuk sisa anggaran, tidak masuk pembanding hari penuh.
          </p>
        </>
      )}
    </section>
  );
}

function HasilTabel({
  snapshot,
  simulation,
}: {
  snapshot: BudgetInsightSnapshotVM;
  simulation: BudgetSimulationOutcomeVM;
}) {
  const perkiraanSimulasiNode: ReactNode =
    simulation.status === 'over' ? (
      <span className="font-bold text-danger">Sudah lewat</span>
    ) : simulation.status === 'full' ? (
      <span className="font-bold text-danger">Terpakai penuh</span>
    ) : simulation.perkiraanLewat !== null ? (
      <span className="font-bold text-warning">
        <MoneyText value={simulation.perkiraanLewat} size="inherit" />
      </span>
    ) : simulation.covered ? (
      <span className="font-bold text-income">Tertutup</span>
    ) : (
      '—'
    );

  return (
    <div className="flex flex-col gap-2.5 rounded-xl border border-hairline bg-surface-2 p-3">
      <table className="w-full border-collapse text-label [&_.num]:whitespace-normal! [&_.num]:[overflow-wrap:anywhere]">
        <caption className="sr-only">Perbandingan kondisi sekarang dan hasil simulasi</caption>
        <thead>
          <tr className="border-b border-hairline text-caption font-bold text-text-muted">
            <th scope="col" className="pb-2 pr-2 text-left font-bold">
              Hasil
            </th>
            <th scope="col" className="pb-2 px-1.5 text-right font-bold">
              Sekarang
            </th>
            <th scope="col" className="pb-2 pl-1.5 text-right font-bold text-text">
              Simulasi
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-hairline">
          <tr>
            <th scope="row" className="py-2 pr-2 text-left font-medium text-text-soft">
              Anggaran
            </th>
            <td className="py-2 px-1.5 text-right text-text-soft">
              <MoneyText value={snapshot.budget} size="inherit" />
            </td>
            <td className="py-2 pl-1.5 text-right font-bold text-text">
              <MoneyText value={simulation.budget} size="inherit" />
            </td>
          </tr>
          <tr>
            <th scope="row" className="py-2 pr-2 text-left font-medium text-text-soft">
              Sisa
            </th>
            <td className="py-2 px-1.5 text-right text-text-soft">
              {formatSisa(snapshot.remaining)}
            </td>
            <td className="py-2 pl-1.5 text-right font-bold text-text">
              {formatSisa(simulation.remaining)}
            </td>
          </tr>
          <tr>
            <th scope="row" className="py-2 pr-2 text-left font-medium text-text-soft">
              Batas per hari
            </th>
            <td className="py-2 px-1.5 text-right text-text-soft">
              <MoneyText value={snapshot.dailyLimit} size="inherit" />
            </td>
            <td className="py-2 pl-1.5 text-right font-bold text-text">
              <MoneyText value={simulation.dailyLimit} size="inherit" />
            </td>
          </tr>
          <tr>
            <th scope="row" className="py-2 pr-2 text-left font-medium text-text-soft">
              Perkiraan lewat batas
            </th>
            <td className="py-2 px-1.5 text-right text-text-soft">
              {snapshot.perkiraanLewat !== null ? (
                <MoneyText value={snapshot.perkiraanLewat} size="inherit" />
              ) : (
                '—'
              )}
            </td>
            <td className="py-2 pl-1.5 text-right">{perkiraanSimulasiNode}</td>
          </tr>
          {snapshot.wajib && snapshot.amanAktual !== null && simulation.amanSimulasi !== null ? (
            <tr>
              <th scope="row" className="py-2 pr-2 text-left font-medium text-text-soft">
                Aman Dipakai jika Wajib
              </th>
              <td className="py-2 px-1.5 text-right text-text-soft">
                <MoneyText value={snapshot.amanAktual} size="inherit" />
              </td>
              <td className="py-2 pl-1.5 text-right font-bold text-text">
                <MoneyText value={simulation.amanSimulasi} size="inherit" />
              </td>
            </tr>
          ) : null}
        </tbody>
      </table>

      {simulation.status === 'over' ? (
        <Notice tone="danger">
          Nominal ini berada di bawah pengeluaran aktual. Anggaran sudah lewat batas{' '}
          <MoneyText value={-simulation.remaining} size="inherit" className="font-extrabold" /> dan
          batas per hari menjadi Rp 0.
        </Notice>
      ) : simulation.status === 'full' ? (
        <Notice tone="warning">
          Nominal ini tepat sama dengan pengeluaran aktual. Anggaran terpakai penuh dan batas per
          hari menjadi Rp 0.
        </Notice>
      ) : null}

      {!snapshot.wajib ? (
        <p className="text-caption font-medium text-text-soft">
          Anggaran biasa tidak mengubah Aman Dipakai.
        </p>
      ) : null}
    </div>
  );
}

/**
 * Panel bersama Smart Budget Insight tahap 2 (dibuka dari toples Beranda maupun Rencana).
 * Menampilkan ringkasan batas harian, perbandingan periode gajian lalu, dan simulasi nominal
 * anggaran induk tanpa menyimpan perubahan apa pun.
 */
export default function SimulasiAnggaranSheet({
  open,
  onOpenChange,
  ruang,
  categoryId,
  categoryName,
  returnFocus,
  onLoad,
  onSimulate,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  ruang: Ruang;
  categoryId: string;
  categoryName: string;
  returnFocus?: HTMLElement | null;
  onLoad?: MuatInsightFn;
  onSimulate?: SimulasiInsightFn;
}) {
  const [loadSeq, setLoadSeq] = useState(0);
  const [loading, setLoading] = useState(true);
  const [simulating, setSimulating] = useState(false);
  const [snapshot, setSnapshot] = useState<BudgetInsightSnapshotVM | null>(null);
  const [nominal, setNominal] = useState('');
  const [fieldError, setFieldError] = useState<string | undefined>(undefined);
  const [loadError, setLoadError] = useState<'network' | 'gone' | null>(null);
  const [simError, setSimError] = useState<string | null>(null);
  const [staleNotice, setStaleNotice] = useState(false);
  const [simulation, setSimulation] = useState<BudgetSimulationOutcomeVM | null>(null);
  const reqIdRef = useRef(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const req = onLoad ? onLoad({ categoryId }) : muatInsightAnggaranAction(ruang, { categoryId });
    void req.then(
      (res) => {
        if (cancelled) return;
        if (!res.ok) {
          setLoadError(res.error.code === 'not_found' ? 'gone' : 'network');
          setSnapshot(null);
        } else if (res.value === null) {
          setLoadError('gone');
          setSnapshot(null);
        } else {
          setSnapshot(res.value);
          setNominal(formatRibuan(res.value.budget));
          setLoadError(null);
        }
        setLoading(false);
      },
      () => {
        if (cancelled) return;
        setLoadError('network');
        setSnapshot(null);
        setLoading(false);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [categoryId, loadSeq, onLoad, open, ruang]);

  function retryLoad() {
    setLoading(true);
    setLoadError(null);
    setFieldError(undefined);
    setSimError(null);
    setStaleNotice(false);
    setSimulation(null);
    setLoadSeq((n) => n + 1);
  }

  async function handleSubmit(e: SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!snapshot || simulating) return;
    const reqId = ++reqIdRef.current;
    setSimulating(true);
    setFieldError(undefined);
    setSimError(null);
    setStaleNotice(false);
    try {
      const payload = { categoryId, nominal, versi: snapshot.versi };
      const res = onSimulate
        ? await onSimulate(payload)
        : await simulasiAnggaranAction(ruang, payload);
      if (reqId !== reqIdRef.current) return;
      if (!res.ok) {
        if (res.error.code === 'invalid') {
          setFieldError(
            'Nominal harus lebih dari Rp 0 dan maksimal Rp 10 triliun. Contoh 2.600.000 atau 2,6jt.',
          );
          inputRef.current?.focus();
        } else if (res.error.code === 'not_found') {
          setLoadError('gone');
          setSnapshot(null);
          setSimulation(null);
        } else {
          setSimError('Simulasi belum berhasil. Coba lagi.');
        }
        return;
      }
      if (res.value === null) {
        setLoadError('gone');
        setSnapshot(null);
        setSimulation(null);
        return;
      }
      setSnapshot(res.value.snapshot);
      if (res.value.stale) {
        setSimulation(null);
        setStaleNotice(true);
        return;
      }
      if (res.value.validationError === 'sub_exceeds_parent') {
        setSimulation(null);
        setFieldError(
          `Nominal tidak boleh lebih kecil dari total anggaran rincian (${formatRupiah(res.value.snapshot.subAllocated)}).`,
        );
        inputRef.current?.focus();
        return;
      }
      setSimulation(res.value.simulation);
    } catch {
      if (reqId !== reqIdRef.current) return;
      setSimError('Simulasi belum berhasil. Coba lagi.');
    } finally {
      if (reqId === reqIdRef.current) setSimulating(false);
    }
  }

  function handleReset() {
    if (!snapshot || simulating) return;
    setNominal(formatRibuan(snapshot.budget));
    setFieldError(undefined);
    setSimError(null);
    setStaleNotice(false);
    setSimulation(null);
    inputRef.current?.focus();
  }

  const title = snapshot ? snapshot.name : categoryName;

  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      tint={ruang}
      returnFocus={returnFocus}
      footer={
        <Button
          type="button"
          variant="secondary"
          className="w-full"
          onClick={() => {
            onOpenChange(false);
          }}
        >
          Tutup
        </Button>
      }
    >
      <div className="flex flex-col gap-3 pb-2">
        {loading ? (
          <p role="status" className="py-6 text-center text-label font-medium text-text-soft">
            Memuat simulasi anggaran…
          </p>
        ) : loadError === 'gone' ? (
          <div className="flex flex-col gap-3">
            <Notice tone="warning">
              Anggaran ini sudah dihapus atau tidak aktif lagi pada periode berjalan.
            </Notice>
          </div>
        ) : loadError === 'network' ? (
          <div className="flex flex-col gap-3">
            <Notice tone="danger">Data simulasi belum bisa dimuat. Coba lagi.</Notice>
            <Button type="button" variant="secondary" onClick={retryLoad}>
              Coba lagi
            </Button>
          </div>
        ) : snapshot ? (
          <>
            <div className="flex flex-col gap-1 rounded-xl border border-hairline bg-surface-2 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-caption font-semibold text-text-muted">{snapshot.periodLabel}</p>
                {snapshot.wajib ? (
                  <span className="rounded-md bg-accent-tint px-2 py-0.5 text-caption font-bold text-accent-text">
                    Wajib
                  </span>
                ) : null}
              </div>
              <p className="text-body font-bold text-text">
                {snapshot.remaining < 0 ? (
                  <>
                    Lewat <MoneyText value={-snapshot.remaining} size="inherit" />
                  </>
                ) : snapshot.remaining === 0 ? (
                  'Terpakai penuh'
                ) : (
                  <>
                    Sisa <MoneyText value={snapshot.remaining} size="inherit" />
                  </>
                )}{' '}
                <span className="text-label font-medium text-text-soft">
                  dari <MoneyText value={snapshot.budget} size="inherit" />
                </span>
              </p>
              {snapshot.perkiraanLewat !== null ? (
                <p className="flex items-start gap-1.5 text-label font-semibold text-warning">
                  <WarningIcon size={16} weight="fill" className="mt-0.5 shrink-0" />
                  <span>
                    Perkiraan lewat batas{' '}
                    <MoneyText
                      value={snapshot.perkiraanLewat}
                      size="inherit"
                      className="font-extrabold"
                    />{' '}
                    di akhir periode
                  </span>
                </p>
              ) : null}
              <p className="text-label font-bold text-text">
                Batas belanja <MoneyText value={snapshot.dailyLimit} size="inherit" />
                /hari{' '}
                <span className="font-medium text-text-soft">
                  · {snapshot.daysLeft} hari termasuk hari ini
                </span>
              </p>
            </div>

            <PembandingSection comparison={snapshot.comparison} />

            <form
              onSubmit={(e) => {
                void handleSubmit(e);
              }}
              className="flex flex-col gap-2.5"
            >
              <TextField
                label="Coba nominal anggaran"
                inputMode="numeric"
                autoComplete="off"
                maxLength={32}
                inputRef={inputRef}
                readOnly={simulating}
                value={nominal}
                error={fieldError}
                {...(snapshot.subAllocated > 0
                  ? {
                      hint: `Minimal ${formatRupiah(snapshot.subAllocated)} sesuai total anggaran rincian.`,
                    }
                  : {})}
                onChange={(value) => {
                  setNominal(value);
                  setFieldError(undefined);
                  setSimError(null);
                }}
              />
              <div className="flex flex-wrap gap-2">
                <Button type="submit" size="sm" loading={simulating} className="flex-1">
                  Simulasikan
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={simulating}
                  onClick={handleReset}
                >
                  Atur ulang
                </Button>
              </div>
            </form>

            <div role="status" aria-live="polite" className="flex flex-col gap-2.5">
              {staleNotice ? (
                <Notice tone="info">
                  Data anggaran, pengeluaran, atau periode berubah. Tinjau angka terbaru lalu tekan
                  Simulasikan lagi.
                </Notice>
              ) : null}
              {simError ? (
                <p className="flex items-start gap-2 rounded-lg bg-danger-tint p-3 text-label font-semibold text-danger">
                  <WarningCircleIcon size={18} weight="fill" className="mt-0.5 shrink-0" />
                  <span>{simError}</span>
                </p>
              ) : null}
              {simulation ? <HasilTabel snapshot={snapshot} simulation={simulation} /> : null}
            </div>

            <p className="text-caption font-medium text-text-muted">
              Simulasi ini tidak mengubah anggaranmu.
            </p>
          </>
        ) : null}
      </div>
    </Sheet>
  );
}
