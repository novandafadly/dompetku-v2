'use client';

import { lazy, Suspense, useState, type ComponentProps } from 'react';
import type { NoSpendButton } from '@/features/beranda/no-spend-button';

/**
 * Pulau klien Beranda nyata, dimuat malas. Halaman tetap dirender lengkap di server (React.lazy
 * di-resolve saat SSR); di browser kodenya dimuat terpisah lalu dihidrasi. Alasannya anggaran JS:
 * page Beranda dipakai bersama prototipe, dan kode yang hanya dipakai mode nyata tidak boleh
 * menambah JS muat awal rute prototipe (ADR 0002, 162 kB).
 */

const load = () => import('./beranda-client');
const NoSpend = lazy(() => load().then((m) => ({ default: m.NoSpendButton })));
const Catat = lazy(() => load().then((m) => ({ default: m.CatatStep })));

const Income = lazy(() => load().then((m) => ({ default: m.CatatIncomeLink })));

export function CatatIncomeIsland({ label }: { label: string }) {
  return (
    <Suspense fallback={null}>
      <Income label={label} />
    </Suspense>
  );
}

export function NoSpendIsland(props: ComponentProps<typeof NoSpendButton>) {
  return (
    <Suspense fallback={null}>
      <NoSpend {...props} />
    </Suspense>
  );
}

export function CatatStepIsland({ label }: { label: string }) {
  return (
    <Suspense fallback={null}>
      <Catat label={label} />
    </Suspense>
  );
}

const FormBeli = lazy(() => import('./bisa-beli'));

export function BisaBeliIsland(props: ComponentProps<typeof FormBeli>) {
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
