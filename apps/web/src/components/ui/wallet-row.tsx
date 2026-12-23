import type { Rupiah } from '@dompetku/domain';
import type { Route } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { CaretRightIcon } from './icons/caret-right';
import { MoneyText } from './money-text';
import { rowSub } from './row-text';
import { rowDivider, rowLink, tile } from './styles';

// Satu berkas per jenis baris: rute hanya memuat baris yang dipakainya (ADR 0002).

/**
 * Dompet: ubin ikon tipe, nama, tipe, saldo, caret; seluruh baris tautan ke riwayat. Di bawah
 * 360 px nama memakai baris sendiri (paling banyak 2 baris, lebar penuh sampai caret) dan tipe +
 * saldo berbagi baris kedua (grid; urutan DOM tetap; saldo memanjang di bawah caret): tipe
 * terpotong ellipsis, saldo tidak pernah menyusut, jadi nama 40 karakter dengan saldo
 * `Rp 12.345.678.900` paling banyak 3 baris, bukan 4.
 */
export function WalletRow({
  href,
  icon,
  name,
  type,
  balance,
  value,
}: {
  href: Route;
  icon: ReactNode;
  name: string;
  /** Baris kedua: tipe dompet (teks) atau teks tujuan (mode nyata, S13-TJ10). */
  type: ReactNode;
  balance: Rupiah;
  /** Pengganti nominal saldo (mode nyata: aset tanpa nilai atau saham bernilai pasar, S14-AS1). */
  value?: ReactNode;
}) {
  return (
    <li className={rowDivider}>
      <Link
        href={href}
        className={`${rowLink} max-narrow:grid max-narrow:grid-cols-tile-text-value-caret max-narrow:items-center max-narrow:gap-y-0.75`}
      >
        <span aria-hidden="true" className={`size-10 ${tile} max-narrow:row-span-2`}>
          {icon}
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.75 max-narrow:contents">
          <span
            title={name}
            className="line-clamp-2 text-body/tight font-semibold break-words text-text max-narrow:col-span-2 max-narrow:col-start-2 max-narrow:row-start-1"
          >
            {name}
          </span>
          <span className={`${rowSub} max-narrow:col-start-2 max-narrow:row-start-2`}>{type}</span>
        </span>{' '}
        <span className="max-narrow:col-span-2 max-narrow:col-start-3 max-narrow:row-start-2 max-narrow:justify-self-end">
          {value ?? <MoneyText value={balance} />}
        </span>
        <CaretRightIcon
          size={16}
          weight="bold"
          className="shrink-0 text-text-muted max-narrow:col-start-4 max-narrow:row-start-1"
        />
      </Link>
    </li>
  );
}
