import type { Route } from 'next';
import Link from 'next/link';
import { buttonClass } from '@/components/ui/button';

/**
 * Keterangan lingkup pencarian kata kunci di Transaksi (UX-A04). Tanpa rentang tanggal, kata kunci
 * hanya melihat bulan yang tampil; keterangan ini mengatakannya dan menawarkan 12 bulan terakhir.
 * Dengan rentang, ada jalan kembali ke bulan semula (filter lain tetap). Server Component murni:
 * semua tindakan adalah tautan GET.
 */
export function SearchScopeNote({
  scope,
  monthLabel,
  rangeLabel,
  widenHref,
  backHref,
}: {
  scope: 'month' | 'range';
  /** Nama bulan yang sedang tampil ("November 2026"). */
  monthLabel: string;
  /** Rentang yang sedang dipakai ("1 Des 2025 – 27 Des 2026"). */
  rangeLabel: string;
  widenHref: Route;
  backHref: Route;
}) {
  if (scope === 'month') {
    return (
      <p
        data-testid="cari-lingkup"
        className="flex flex-wrap items-center gap-x-3 gap-y-1 text-meta font-medium text-text-muted"
      >
        <span>Pencarian ini hanya melihat {monthLabel}.</span>
        <Link href={widenHref} className={buttonClass('text', 'sm')} scroll={false}>
          Cari di 12 bulan terakhir
        </Link>
      </p>
    );
  }
  return (
    <p
      data-testid="cari-lingkup"
      className="flex flex-wrap items-center gap-x-3 gap-y-1 text-meta font-medium text-text-muted"
    >
      <span>Mencari di {rangeLabel}.</span>
      <Link href={backHref} className={buttonClass('text', 'sm')} scroll={false}>
        Kembali ke {monthLabel}
      </Link>
    </p>
  );
}

/** Tombol "Cari di 12 bulan terakhir" untuk keadaan kosong (di dalam kartu EmptyState). */
export function WidenAction({ href }: { href: Route }) {
  return (
    <Link href={href} className={`${buttonClass('secondary', 'sm')} self-start`} scroll={false}>
      Cari di 12 bulan terakhir
    </Link>
  );
}
