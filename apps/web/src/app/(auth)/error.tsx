'use client';

import { ErrorBoundaryView } from '../_errors/boundary';

export default function AuthError(props: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return <ErrorBoundaryView {...props} home={{ href: '/masuk', label: 'Ke halaman masuk' }} />;
}
