import type { Route } from 'next';
import { notFound } from 'next/navigation';
import { nowIsoWIB, timeLabelWIB, todayWIB, weekdayDateLabel } from '@dompetku/domain';
import { authService, requireUser } from '@/server/auth/next';
import { isPrototype } from '@/server/env';
import { PendaftarReal, type PendaftarView } from '../../_components/pendaftar-real';

export const metadata = { title: 'Pilih pendaftar' };

function dateLabel(d: Date): string {
  return `${weekdayDateLabel(todayWIB(d))}, ${timeLabelWIB(nowIsoWIB(d))} WIB`;
}

/**
 * Pilih pendaftar dari daftar tunggu beta. Hanya pengelola layanan (`app.service_admins`); akun lain
 * melihat 404 yang sama dengan halaman yang tidak ada. Tanpa data keuangan.
 */
export default async function PendaftarPage() {
  if (isPrototype()) notFound();
  const state = await requireUser('full');
  const service = authService();
  if ((await service.adminOverview(state.userId)) === null) notFound();
  const list = await service.adminWaitlist(state.userId);
  if (list === null) notFound();
  const rows: PendaftarView[] = list.rows.map((r) => ({
    email: r.email,
    seats: r.seats,
    status: r.status,
    confirmedLabel: dateLabel(r.confirmedAt),
  }));
  return (
    <PendaftarReal
      rows={rows}
      total={list.total}
      free={list.free}
      open={list.mode === 'undangan'}
      back={'/pengelola' as Route}
    />
  );
}
