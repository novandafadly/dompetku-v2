'use client';

import { lazy, Suspense, type ComponentProps } from 'react';
import type { FurForm as FurFormType, NameForm as NameFormType } from './profil-client';

/** Pulau klien Profil, dimuat malas: tidak ikut JS muat awal rute lain (ADR 0002). */

const load = () => import('./profil-client');
const Back = lazy(() => load().then((m) => ({ default: m.ProfilBack })));
const Name = lazy(() => load().then((m) => ({ default: m.NameForm })));
const Fur = lazy(() => load().then((m) => ({ default: m.FurForm })));

export function ProfilBackIsland(props: ComponentProps<typeof Back>) {
  return (
    <Suspense fallback={null}>
      <Back {...props} />
    </Suspense>
  );
}

export function ProfilNameIsland(props: ComponentProps<typeof NameFormType>) {
  return (
    <Suspense fallback={null}>
      <Name {...props} />
    </Suspense>
  );
}

export function ProfilFurIsland(props: ComponentProps<typeof FurFormType>) {
  return (
    <Suspense fallback={null}>
      <Fur {...props} />
    </Suspense>
  );
}
