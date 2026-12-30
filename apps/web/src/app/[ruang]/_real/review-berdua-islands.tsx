'use client';

import { lazy, Suspense, type ComponentProps } from 'react';

/** Pulau kesepakatan, dimuat malas (pola `review-islands`): kode hanya untuk Bersama berdua. */
const AgreementLazy = lazy(() =>
  import('./review-berdua-client').then((m) => ({ default: m.AgreementHost })),
);

export function AgreementIsland(props: ComponentProps<typeof AgreementLazy>) {
  return (
    <Suspense fallback={null}>
      <AgreementLazy {...props} />
    </Suspense>
  );
}
