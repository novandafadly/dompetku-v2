import type { ReactNode } from 'react';
import { AjakanBeta } from '@/features/beta/ajakan';

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <>
      <AjakanBeta sumber="berdua" />
      {children}
    </>
  );
}
