'use client';

import { lazy, Suspense } from 'react';

// Dimuat malas: batas galat ikut JS muat dingin tiap rute, tampilannya hanya perlu saat galat.
const View = lazy(() =>
  import('../_errors/boundary').then((m) => ({ default: m.ErrorBoundaryView })),
);

export default function RuangError(props: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <Suspense fallback={null}>
      <View {...props} home="ruang" />
    </Suspense>
  );
}
