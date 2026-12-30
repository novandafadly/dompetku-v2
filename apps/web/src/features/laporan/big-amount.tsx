import { formatRupiah, spokenRupiah } from '@dompetku/domain';
import type { CSSProperties } from 'react';
import { bigNumberEm } from './present';

/**
 * Angka besar kartu ringkasan: `Rp` kecil + digit yang mengecil agar satu baris (SPEC §7). Ukuran =
 * `min(44px, (lebar kartu − 30px) / em)`; `em` dihitung server dari jumlah digit dan titik. Kartu
 * induk harus container (`@container`) agar `cqw` mengukur kartu, bukan layar.
 */
export function BigAmount({
  value,
  kind = 'expense',
}: {
  value: number;
  kind?: 'expense' | 'neutral';
}) {
  const digits = `${value < 0 ? '−' : ''}${formatRupiah(Math.abs(value)).replace(/^Rp\s/, '')}`;
  const style = {
    '--em': String(bigNumberEm(digits)),
  } as CSSProperties;
  return (
    <p className="num flex items-baseline gap-1.5 whitespace-nowrap">
      <span aria-hidden="true" className="text-headline font-bold text-text-muted">
        Rp
      </span>
      <span
        aria-hidden="true"
        data-testid="laporan-angka-besar"
        className="laporan-angka leading-none font-extrabold"
        style={style}
      >
        {digits}
      </span>
      <span className="sr-only">{spokenRupiah(value, kind)}</span>
    </p>
  );
}
