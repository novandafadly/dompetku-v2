'use client';

import { lazy, Suspense, useState, type ComponentProps } from 'react';
import { ChecklistStepButton } from '@/features/beranda/onboarding-checklist-view';
import { useOpenCatat, usePreloadCatat } from '@/features/shell/catat';

export { NoSpendButton } from '@/features/beranda/no-spend-button';
export { SimulasiAnggaranIsland as SimulasiAnggaran } from './simulasi-anggaran-island';

/** Tautan "Catat pemasukan" di catatan kartu Aman: membuka sheet Catat. */
export function CatatIncomeLink({ label }: { label: string }) {
  const openCatat = useOpenCatat();
  const preloadCatat = usePreloadCatat();
  return (
    <button
      type="button"
      onClick={() => {
        openCatat();
      }}
      onPointerEnter={preloadCatat}
      onFocus={preloadCatat}
      className="font-bold text-accent-text underline underline-offset-2"
    >
      {label}
    </button>
  );
}

/** Langkah checklist "Catat satu pengeluaran" mode nyata: membuka sheet Catat (pulau klien kecil). */
export function CatatStep({ label }: { label: string }) {
  const openCatat = useOpenCatat();
  const preloadCatat = usePreloadCatat();
  return (
    <ChecklistStepButton
      label={label}
      onClick={() => {
        openCatat();
      }}
      onIntent={preloadCatat}
    />
  );
}

// Tombol hanya di mode nyata. Formulir baru dimuat saat panel dibuka.
const FormBeli = lazy(() => import('./bisa-beli'));

export function BisaBeli(props: ComponentProps<typeof FormBeli>) {
  const [buka, setBuka] = useState(false);
  return (
    <div className="border-t border-border pt-2">
      <button
        type="button"
        aria-expanded={buka}
        onClick={() => {
          setBuka(!buka);
        }}
        className="flex min-h-11 w-full items-center justify-between gap-2 rounded-lg text-label font-bold text-accent-text"
      >
        Bisa Beli?
        <span aria-hidden="true">{buka ? '−' : '+'}</span>
      </button>
      {buka ? (
        <Suspense fallback={<p role="status">Memuat simulasi…</p>}>
          <FormBeli {...props} />
        </Suspense>
      ) : null}
    </div>
  );
}
