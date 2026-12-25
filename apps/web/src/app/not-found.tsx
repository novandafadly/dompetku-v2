import type { Metadata } from 'next';
import { ERROR_COPY, ErrorView } from '@/components/ui/error-view';

export const metadata: Metadata = { title: 'Halaman tidak ditemukan | DompetKu' };

export default function NotFound() {
  return (
    <main className="flex min-h-dvh items-center px-6 py-10">
      <ErrorView
        title={ERROR_COPY.notFoundTitle}
        description={ERROR_COPY.notFoundDescription}
        home={{ href: '/', label: 'Ke beranda' }}
      />
    </main>
  );
}
