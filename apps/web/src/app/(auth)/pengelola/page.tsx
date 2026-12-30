import type { Route } from 'next';
import { notFound } from 'next/navigation';
import { nowIsoWIB, timeLabelWIB, todayWIB, weekdayDateLabel } from '@dompetku/domain';
import { authService, requireUser } from '@/server/auth/next';
import { isPrototype } from '@/server/env';
import { PengelolaReal, type InviteView } from '../_components/pengelola-real';

export const metadata = { title: 'Pengelola' };

function dateLabel(d: Date): string {
  return `${weekdayDateLabel(todayWIB(d))}, ${timeLabelWIB(nowIsoWIB(d))} WIB`;
}

/**
 * Layar pengelola layanan: undangan beta, tempat, mode pendaftaran. Hanya akun di
 * `app.service_admins`; akun lain melihat 404 yang sama dengan halaman yang tidak ada. Tanpa data
 * keuangan.
 */
export default async function PengelolaPage() {
  if (isPrototype()) notFound();
  const state = await requireUser('full');
  const service = authService();
  const overview = await service.adminOverview(state.userId);
  if (overview === null) notFound();
  const rows = await service.adminListInvites(state.userId);
  const invites: InviteView[] = rows.map((r) => ({
    id: r.id,
    // Undangan yang dianonimkan (0173) tampil sebagai teks biasa, bukan alamat palsu.
    email: /^hapus-[0-9a-f-]+@dompetku\.invalid$/i.test(r.email) ? 'Email sudah dihapus' : r.email,
    seats: r.seats,
    status: r.status,
    expiresLabel: dateLabel(r.expiresAt),
  }));
  return <PengelolaReal overview={overview} invites={invites} home={'/pribadi/beranda' as Route} />;
}
