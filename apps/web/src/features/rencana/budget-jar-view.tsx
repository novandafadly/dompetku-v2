import { Toples, type TingkatToples } from '@/components/meong/toples';
import { WarningIcon } from '@/components/ui/icons/warning';
import { WarningOctagonIcon } from '@/components/ui/icons/warning-octagon';
import { MoneyText } from '@/components/ui/money-text';
import { formatRupiah } from '@dompetku/domain';
import { budgetLevel } from './copy';
import type { BudgetOverviewVM } from './types';

/**
 * Satu anggaran sebagai toples ikan teri (redesign Meong). Server Component tanpa JS: pembungkus
 * tombol (pulau klien) dipasang pemanggil. Angka tetap tertulis (sisa, atau `Lewat Rp …`); toples
 * hanya gambar yang ikut menghitung, jadi status juga ikon + teks, tidak gambar saja.
 * `BudgetItemView` tetap dipakai Review bulanan dan Beranda, tidak diubah.
 */
const KE_TOPLES: Record<ReturnType<typeof budgetLevel>, TingkatToples> = {
  ok: 'ok',
  near: 'near',
  // Tepat habis: toples kosong tanpa tulang (belum melewati batas).
  full: 'near',
  over: 'over',
};

export function BudgetJarView({
  row,
  rincianCount = 0,
}: {
  row: BudgetOverviewVM;
  /** Jumlah anggaran rincian yang ikut induk ini (dari SQL via `budgetedSubs`). */
  rincianCount?: number;
}) {
  const level = budgetLevel(row);
  const budget = row.budget ?? 0;
  const remaining = row.remaining ?? 0;
  const tone =
    level === 'over' || level === 'full'
      ? 'text-danger'
      : level === 'near'
        ? 'text-warning'
        : 'text-text';
  return (
    <span className="flex w-full flex-col items-center gap-1.5 text-center">
      <Toples
        pct={row.pct ?? 0}
        wajib={row.wajib}
        level={KE_TOPLES[level]}
        className="block h-auto w-full max-w-24"
      />
      <span
        data-budget-name
        className="line-clamp-2 break-words text-label/tight font-semibold text-text"
      >
        {row.name}
      </span>
      <span
        className={`flex max-w-full flex-wrap items-center justify-center gap-x-1 gap-y-0.5 text-label/tight font-extrabold ${tone}`}
      >
        {level === 'over' || level === 'full' ? (
          <WarningOctagonIcon size={16} weight="fill" />
        ) : level === 'near' ? (
          <WarningIcon size={16} weight="fill" />
        ) : null}
        {level === 'over' ? (
          <span>
            Lewat <MoneyText value={-remaining} size="inherit" />
          </span>
        ) : level === 'full' ? (
          <span>Terpakai penuh</span>
        ) : (
          <MoneyText value={remaining} size="inherit" />
        )}
      </span>
      <span className="text-caption font-medium text-text-muted">
        {level === 'over' ? 'dianggarkan ' : 'sisa dari '}
        <MoneyText value={budget} size="inherit" />
      </span>
      {level === 'over' || level === 'full' ? null : (
        <span className="num text-caption font-medium text-text-muted">{`${String(row.pct ?? 0)}% terpakai`}</span>
      )}
      {level === 'near' && row.perkiraanLewat !== undefined && row.perkiraanLewat > 0 ? (
        <span
          data-perkiraan
          className="flex w-full flex-col items-center gap-1 rounded-lg bg-warning-tint px-1.5 py-1.5 text-caption font-semibold text-warning [overflow-wrap:anywhere]"
        >
          <span>
            Perkiraan lewat batas{' '}
            <MoneyText value={row.perkiraanLewat} size="inherit" className="font-extrabold" />{' '}
            <span className="font-medium">di akhir periode</span>
          </span>
          {row.batasHarian !== undefined && row.sisaHari !== undefined && row.sisaHari > 0 ? (
            <span
              data-batas-harian
              className="flex w-full flex-col items-center border-t border-hairline pt-1 text-text"
            >
              <span className="font-extrabold">
                Batas belanja <MoneyText value={row.batasHarian} size="inherit" />
                /hari
              </span>
              <span className="font-medium text-text-soft">
                {`${String(row.sisaHari)} hari termasuk hari ini`}
              </span>
            </span>
          ) : null}
        </span>
      ) : null}
      {/* Angka lengkap untuk pembaca layar (dan Rencana = Laporan): terpakai dari anggaran, sisa. */}
      <span className="sr-only">
        {`Terpakai ${formatRupiah(row.spent)} dari ${formatRupiah(budget)}`}
        {level === 'over' ? '' : ` · sisa ${formatRupiah(remaining)}`}
      </span>
      {rincianCount > 0 ? (
        <span className="text-caption font-medium text-text-muted">{`${String(rincianCount)} rincian`}</span>
      ) : null}
    </span>
  );
}
