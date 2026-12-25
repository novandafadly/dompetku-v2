'use client';

import { useEffect } from 'react';
import { buttonClass } from '@/components/ui/button';
import { ERROR_COPY } from '@/lib/error-copy';

/**
 * Isi batas galat segmen (error.tsx): pesan Indonesia tanpa isi galat asli (bisa memuat data),
 * tombol Muat ulang memanggil `reset`, digest ditampilkan sebagai kode rujukan. Sengaja ringan
 * (tanpa ikon): `error.tsx` ikut JS muat dingin setiap rute di segmennya (anggaran 162 kB).
 */
const HOMES = {
  ruang: { href: '/pribadi/beranda', label: 'Ke Beranda' },
  auth: { href: '/masuk', label: 'Ke halaman masuk' },
} as const;

export function ErrorBoundaryView({
  error,
  reset,
  home,
}: {
  error: Error & { digest?: string };
  reset: () => void;
  home: keyof typeof HOMES;
}) {
  useEffect(() => {
    // Hanya nama dan digest: pesan galat bisa memuat nominal atau deskripsi.
    console.error('[error-boundary]', error.name, error.digest ?? '');
  }, [error]);
  return (
    <section
      role="alert"
      className="mx-auto flex max-w-120 flex-col items-start gap-3 rounded-2xl border border-hairline bg-surface p-5"
    >
      <h1 className="text-headline font-extrabold text-text">{ERROR_COPY.title}</h1>
      <p className="text-label font-medium text-pretty text-text-soft">{ERROR_COPY.description}</p>
      {error.digest ? <p className="text-caption text-text-muted">Kode: {error.digest}</p> : null}
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={reset} className={buttonClass('primary')}>
          Muat ulang
        </button>
        <a href={HOMES[home].href} className={buttonClass('secondary')}>
          {HOMES[home].label}
        </a>
      </div>
    </section>
  );
}
