import type { Route } from 'next';
import Link from 'next/link';
import type { Ruang } from '@/features/ledger/types';
import type { SeparationNoticeVM } from '@/server/ledger/keluar';
import { ackNoticeForm } from '../beranda/ack-notice';

/**
 * Kartu Beranda: Bersama berakhir. Hanya siapa dan tanggal (tanpa isi keuangan). Server Component;
 * tombol Tutup adalah form ke Server Action, jadi tanpa JS klien tambahan di Beranda.
 */
export function SeparationNoticeCard({
  ruang,
  notices,
}: {
  ruang: Ruang;
  notices: SeparationNoticeVM[];
}) {
  if (notices.length === 0) return null;
  return (
    <div className="mb-4 flex flex-col gap-3">
      {notices.map((n) => (
        <section
          key={n.id}
          role="status"
          className="flex flex-col gap-2 rounded-2xl border border-hairline bg-surface p-4"
        >
          <h2 className="text-title font-bold text-text">Bersama berakhir</h2>
          <p className="text-body text-text-soft">
            {n.byName} mengakhiri Bersama pada {n.dateLabel}. Isinya jadi arsip baca saja, dan kamu
            punya Bersama baru yang kosong.
          </p>
          <div className="flex flex-wrap items-center gap-4">
            <Link
              href={`/${ruang}/arsip/${n.archiveSpaceId}` as Route}
              className="text-body font-bold text-accent-text hover-pointer:underline"
            >
              Buka arsip
            </Link>
            <form action={ackNoticeForm}>
              <input type="hidden" name="id" value={n.id} />
              <button
                type="submit"
                className="min-h-11 text-body font-bold text-text-soft hover-pointer:underline"
              >
                Tutup
              </button>
            </form>
          </div>
        </section>
      ))}
    </div>
  );
}
