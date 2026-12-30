import Link from 'next/link';
import type { Route } from 'next';
import { notFound } from 'next/navigation';
import { isPrototype } from '@/server/env';
import { listArchives } from '@/server/ledger/keluar';
import { ruangContext } from '../_real/context';
import { titleFor } from '../route-title';
import { reasonLabel, dateLabel } from './copy';

export const generateMetadata = titleFor('Arsip Bersama');

/** Daftar arsip Bersama (hanya baca). Mode nyata saja; prototipe 404. */
export default async function Page({ params }: { params: Promise<{ ruang: string }> }) {
  if (isPrototype()) notFound();
  const ctx = await ruangContext(params);
  const archives = await listArchives(ctx);
  return (
    <section className="flex flex-col gap-4 laptop:max-w-180 laptop:pt-6">
      <h1 className="text-headline font-extrabold text-text outline-none laptop:text-title-lg">
        Arsip Bersama
      </h1>
      <p className="text-body text-text-soft">
        Bersama yang sudah berakhir. Isinya bisa kamu baca dan ekspor, tetapi tidak bisa diubah.
      </p>
      {archives.length === 0 ? (
        <p className="rounded-2xl border border-hairline bg-surface p-4 text-body text-text-soft">
          Belum ada arsip.
        </p>
      ) : (
        <ul className="flex flex-col gap-3">
          {archives.map((a) => (
            <li key={a.spaceId}>
              <Link
                href={`/${ctx.ruang}/arsip/${a.spaceId}` as Route}
                className="flex flex-col gap-1 rounded-2xl border border-hairline bg-surface p-4"
              >
                <span className="text-title font-bold text-text">{a.members.join(' dan ')}</span>
                <span className="text-body text-text-soft">
                  Berakhir {dateLabel(a.closedAt)} · {reasonLabel(a.reason, a.closedByMe)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
