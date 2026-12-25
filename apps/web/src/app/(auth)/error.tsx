'use client';

import { lazy, Suspense } from 'react';

const View = lazy(() =>
  import('../_errors/boundary').then((m) => ({ default: m.ErrorBoundaryView })),
);

export default function AuthError(props: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <Suspense fallback={null}>
      <View {...props} home="auth" />
    </Suspense>
  );
}
