'use client';

import { useRouter } from 'next/navigation';
import { lazy, Suspense, useState, useTransition, type ComponentProps } from 'react';
import { focusRing } from '@/components/ui/styles';
import { ChecklistStepButton } from '@/features/beranda/onboarding-checklist-view';
import { useOpenCatat, usePreloadCatat } from '@/features/shell/catat';
import { dismissInAppReminderAction } from '../_actions/pengaturan';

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

/** Tombol tutup satu pengingat tagihan H-1 di Beranda (Issue #138). */
export function DismissReminder({
  deliveryId,
  billName,
}: {
  deliveryId: string;
  billName: string;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [failed, setFailed] = useState(false);
  return (
    <button
      type="button"
      disabled={pending}
      aria-label={`Tutup pengingat ${billName}`}
      onClick={() => {
        setFailed(false);
        start(async () => {
          const res = await dismissInAppReminderAction({ deliveryId });
          if (res.ok) router.refresh();
          else setFailed(true);
        });
      }}
      className={`inline-flex min-h-11 items-center rounded-xl px-3 text-label font-semibold text-text-soft hover-pointer:text-text disabled:opacity-50 ${focusRing}`}
    >
      {failed ? 'Coba lagi' : 'Tutup'}
    </button>
  );
}
