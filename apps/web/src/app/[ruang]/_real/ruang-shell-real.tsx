import type { IsoDate } from '@dompetku/domain';
import type { ReactNode } from 'react';
import type { Fur } from '@/components/ui/meong-fur';
import type { AccountVM, CategoryVM, Ruang } from '@/features/ledger/types';
import type { SplitContextVM } from '@/features/ledger/patungan-types';
import type { TripChoiceVM } from '@/features/ledger/trip-types';
import { RuangShell } from '../ruang-shell';
// Action entri didaftarkan untuk setiap page `[ruang]`: toast "Urungkan" hidup lebih lama daripada
// page yang membuatnya (Batalkan di Detail → toast di daftar Transaksi → `restoreEntryAction`).
// Next mencari Server Action di worker page yang sedang terbuka; action yang hanya terdaftar di
// page lain diteruskan (forward) tanpa menyegarkan UI, dan gagal untuk rute dinamis `[ruang]`.
// Impor dari graf server layout mendaftarkan semua export modul `'use server'` ini.
import '../_actions/entri';
import '../_actions/trip';
import { PwaBridge } from './pwa-bridge';

/**
 * Shell mode nyata (Server Component): tanpa DemoProvider, sheet Catat nyata (`realCatatSource`)
 * dimuat malas; preload memuat chunk sheet nyata, bukan data demo. Opsi awal = dompet dan
 * kategori ruang halaman ini dari layout server; ruang lain diminta lewat action saat pindah
 * ruang di sheet (Review Focus 4). Klien tetap satu komponen `RuangShell` (anggaran JS).
 */
export function RuangShellReal({
  ruang,
  accounts,
  categories,
  split,
  trips,
  today,
  solo,
  fur = 'jahe',
  greeting,
  accountKey,
  children,
}: {
  ruang: Ruang;
  accounts: AccountVM[];
  categories: CategoryVM[];
  /** Bersama dua anggota (S12-CT1); tidak ada di Pribadi atau Bersama solo. */
  split?: SplitContextVM | undefined;
  /** Trip aktif ruang ini untuk pemilih Catat (S15); tidak ada bila tidak ada yang bisa dipilih. */
  trips?: TripChoiceVM[] | undefined;
  today: IsoDate;
  /** Mode Sendiri (0154): penanda yang menyembunyikan pilihan ruang Bersama lewat CSS. */
  solo: boolean;
  /** Bulu kucing Pribadi (0156): penanda `data-fur` menukar ubin lewat CSS; jahe = bawaan, tanpa penanda. */
  fur?: Fur;
  /** Sapaan di header HP (Server Component); tampil hanya di Beranda lewat CSS (`data-beranda`). */
  greeting?: ReactNode;
  /** Id akun pemilik sesi: kunci cadangan isian Catat (FE-01). */
  accountKey?: string;
  children: ReactNode;
}) {
  return (
    <RuangShell
      ruang={ruang}
      greeting={greeting}
      real={{
        options: {
          accounts,
          categories,
          ...(split === undefined ? {} : { split }),
          ...(trips === undefined ? {} : { trips }),
        },
        today,
        ...(accountKey === undefined ? {} : { accountKey }),
      }}
    >
      <PwaBridge />
      {solo ? <i hidden data-solo /> : null}
      {fur === 'jahe' ? null : <i hidden data-fur={fur} />}
      {children}
    </RuangShell>
  );
}
