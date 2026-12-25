'use client';

import '../styles/globals.css';
import { ErrorView } from '@/components/ui/error-view';
import { ERROR_COPY } from '@/lib/error-copy';

/**
 * Galat di layout akar (menggantikan root layout, jadi memuat <html> sendiri). Tanpa skrip tema:
 * tema gelap bawaan. Pesan Indonesia, tanpa isi galat asli.
 */
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="id" data-ruang="pribadi" data-theme="dark">
      <body>
        <main className="flex min-h-dvh items-center px-6 py-10">
          <ErrorView
            title={ERROR_COPY.title}
            description={ERROR_COPY.description}
            reference={error.digest}
            onRetry={reset}
            home={{ href: '/', label: 'Ke beranda' }}
          />
        </main>
      </body>
    </html>
  );
}
