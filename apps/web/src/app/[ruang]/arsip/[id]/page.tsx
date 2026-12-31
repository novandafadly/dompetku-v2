import { formatRupiah } from '@dompetku/domain';
import Link from 'next/link';
import type { Route } from 'next';
import { notFound } from 'next/navigation';
import { isPrototype } from '@/server/env';
import { getArsipDetail } from '@/server/ledger/arsip';
import { ruangContext } from '../../_real/context';
import { titleFor } from '../../route-title';
import { dateLabel, reasonLabel } from '../copy';

export const generateMetadata = titleFor('Isi arsip Bersama');

const CARD = 'flex flex-col gap-3 rounded-2xl border border-hairline bg-surface p-4';

/**
 * Satu arsip Bersama, hanya baca: saldo dompet saat ditutup dan transaksi terakhir. Id yang bukan
 * arsip milik user (ruang hidup, orang lain, rusak) = 404. Tidak ada tombol yang menulis.
 */
export default async function Page({ params }: { params: Promise<{ ruang: string; id: string }> }) {
  if (isPrototype()) notFound();
  const ctx = await ruangContext(params);
  const { id } = await params;
  const a = await getArsipDetail(ctx, id);
  if (!a) notFound();
  return (
    <section className="flex flex-col gap-4 laptop:max-w-180 laptop:pt-6">
      <Link
        href={`/${ctx.ruang}/arsip` as Route}
        className="self-start text-body font-bold text-accent-text hover-pointer:underline"
      >
        Semua arsip
      </Link>
      <h1 className="text-headline font-extrabold text-text outline-none laptop:text-title-lg">
        Arsip Bersama {a.members.join(' dan ')}
      </h1>
      <p className="text-body text-text-soft">
        Berakhir {dateLabel(a.closedAt)}. Arsip ini hanya bisa dibaca dan diekspor.
      </p>
      <div className={CARD}>
        <h2 className="text-title font-bold text-text">Saldo dompet</h2>
        {a.accounts.length === 0 ? (
          <p className="text-body text-text-soft">Tidak ada dompet.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {a.accounts.map((w) => (
              <li key={w.name} className="flex justify-between gap-3 text-body text-text">
                <span>{w.name}</span>
                <span className="font-semibold tabular-nums">{formatRupiah(w.balance)}</span>
              </li>
            ))}
            <li className="flex justify-between gap-3 border-t border-hairline pt-2 text-body font-bold text-text">
              <span>Total</span>
              <span className="tabular-nums">{formatRupiah(a.total)}</span>
            </li>
          </ul>
        )}
      </div>
      <div className={CARD}>
        <h2 className="text-title font-bold text-text">Patungan</h2>
        {a.patungan ? (
          <p className="text-body text-text">
            {a.patungan.debtorName} masih berutang {formatRupiah(a.patungan.amount)} kepada{' '}
            {a.patungan.creditorName} saat Bersama ditutup.
          </p>
        ) : (
          <p className="text-body text-text-soft">Tidak ada patungan yang belum lunas.</p>
        )}
        {[...(a.patungan?.pending ?? []), ...a.pendingOnly].map((p, i) => (
          <p key={String(i)} className="text-body text-text-soft">
            Pelunasan {formatRupiah(p.amount)} dari {p.fromName} ke {p.toName} belum diterima dan
            tidak bisa diterima lagi.
          </p>
        ))}
      </div>
      <div className={CARD}>
        <h2 className="text-title font-bold text-text">Transaksi terakhir</h2>
        {a.recent.length === 0 ? (
          <p className="text-body text-text-soft">Belum ada transaksi.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {a.recent.map((r, i) => (
              <li
                key={`${r.occurredOn}-${String(i)}`}
                className="flex justify-between gap-3 text-body text-text"
              >
                <span className="min-w-0 truncate">
                  {r.occurredOn} · {r.category ?? r.kind}
                  {r.note ? ` · ${r.note}` : ''}
                </span>
                <span className="shrink-0 font-semibold tabular-nums">
                  {formatRupiah(r.amount)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <a
        href={`/${ctx.ruang}/arsip/${a.spaceId}/ekspor`}
        className="self-start text-body font-bold text-accent-text hover-pointer:underline"
      >
        Unduh semua transaksi (CSV)
      </a>
      <p className="text-label text-text-soft">{reasonLabel(a.reason, a.closedByMe)}</p>
    </section>
  );
}
