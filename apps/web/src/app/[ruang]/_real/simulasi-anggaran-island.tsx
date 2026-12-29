'use client';

import { lazy, Suspense, useState } from 'react';
import { focusRing } from '@/components/ui/styles';
import type { Ruang } from '@/features/ledger/types';

const loadSheet = () => import('./simulasi-anggaran-sheet');
const SimulasiAnggaranSheet = lazy(loadSheet);
const preloadSheet = () => {
  void loadSheet();
};

/**
 * Pemicu tipis untuk panel Smart Budget Insight tahap 2 (dipakai bersama Beranda dan Rencana).
 * Panel simulasi dimuat malas hanya saat tombol ditekan agar tidak menambah beban JS awal rute.
 */
export function SimulasiAnggaranIsland({
  ruang,
  categoryId,
  categoryName,
  className = '',
}: {
  ruang: Ruang;
  categoryId: string;
  categoryName: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [returnFocus, setReturnFocus] = useState<HTMLElement | null>(null);

  return (
    <div className={className}>
      <button
        type="button"
        aria-haspopup="dialog"
        data-lihat-simulasi={categoryId}
        onPointerEnter={preloadSheet}
        onFocus={preloadSheet}
        onClick={(e) => {
          setReturnFocus(e.currentTarget);
          setOpen(true);
        }}
        className={`flex min-h-11 w-full items-center justify-center rounded-lg px-2 text-center text-caption font-bold text-accent-text hover-pointer:bg-hover active:bg-hover ${focusRing}`}
      >
        <span>
          Lihat simulasi<span className="sr-only">{` ${categoryName}`}</span>
        </span>
      </button>
      {open ? (
        <Suspense fallback={null}>
          <SimulasiAnggaranSheet
            key={`${ruang}:${categoryId}`}
            open={open}
            onOpenChange={setOpen}
            ruang={ruang}
            categoryId={categoryId}
            categoryName={categoryName}
            returnFocus={returnFocus}
          />
        </Suspense>
      ) : null}
    </div>
  );
}
