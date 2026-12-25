'use client';

import { useEffect } from 'react';
import { ERROR_COPY, ErrorView } from '@/components/ui/error-view';

/**
 * Isi batas galat segmen (error.tsx): pesan Indonesia tanpa isi galat asli (bisa memuat data),
 * tombol Muat ulang memanggil `reset`. Digest ikut ditampilkan sebagai kode rujukan.
 */
export function ErrorBoundaryView({
  error,
  reset,
  home,
}: {
  error: Error & { digest?: string };
  reset: () => void;
  home: { href: string; label: string };
}) {
  useEffect(() => {
    // Hanya nama dan digest: pesan galat bisa memuat nominal atau deskripsi.
    console.error('[error-boundary]', error.name, error.digest ?? '');
  }, [error]);
  return (
    <ErrorView
      title={ERROR_COPY.title}
      description={ERROR_COPY.description}
      reference={error.digest}
      onRetry={reset}
      home={home}
    />
  );
}
