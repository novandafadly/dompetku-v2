'use client';

import { ErrorBoundaryView } from '../_errors/boundary';

export default function RuangError(props: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return <ErrorBoundaryView {...props} home={{ href: '/pribadi/beranda', label: 'Ke Beranda' }} />;
}
