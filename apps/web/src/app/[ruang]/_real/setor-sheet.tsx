'use client';

import type { IsoDate } from '@dompetku/domain';
import { useRouter } from 'next/navigation';
import { CatatSheet } from '@/features/catat/catat-sheet';
import { buildAddWalletHref, RUANG_LABEL } from '@/features/shell/hrefs';
import { useNav } from '@/features/shell/nav-provider';
import { realCatatSource } from './catat-source-real';
import { useSessionValue } from './catat-real';

/**
 * Lembar `Setor` di kartu Tujuan Bersama (PR 3, dimuat malas saat pertama dipakai): sheet Transfer
 * yang sudah ada, ruang sumber Pribadi dan tujuan = dompet tujuan di Bersama. Dompet Pribadi pemencet
 * dimuat lewat Server Action atas namanya sendiri saat sheet dibuka (`catatOptions('pribadi')`), jadi
 * nama dompet Pribadi tidak pernah ada di data halaman Bersama yang juga dilihat pasangan. Simpan =
 * `space_transfer` (bukan transfer satu ruang), sehingga setoran masuk hitungan porsi orangnya.
 * Satu sumber per pembukaan: saldo Pribadi tidak basi. Tanpa cadangan isian (`accountKey` kosong):
 * tidak bertukar dengan cadangan Catat biasa. Bukan alur Catat, jadi tanpa metrik `catat_*`.
 */
export function SetorSheet({
  open,
  onOpenChange,
  today,
  accountId,
  returnFocus,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  today: IsoDate;
  /** Dompet tujuan di Bersama. */
  accountId: string;
  returnFocus: HTMLElement | null;
}) {
  const router = useRouter();
  const nav = useNav();
  const source = useSessionValue(open, () => ({
    ...realCatatSource({
      ruang: 'bersama',
      options: { accounts: [], categories: [] },
      ruangLabel: RUANG_LABEL,
    }),
    track: () => undefined,
  }));
  if (source === null) return null;
  return (
    <CatatSheet
      open={open}
      onOpenChange={onOpenChange}
      ruang="pribadi"
      source={source}
      today={today}
      keypad="os"
      returnFocus={returnFocus}
      initialTransfer={{ toRuang: 'bersama', counterAccountId: accountId }}
      onAddAccount={(r) => {
        router.push(buildAddWalletHref(r, nav.query));
      }}
    />
  );
}
