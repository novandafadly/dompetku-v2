import { addMonths, monthName, type IsoDate } from '@dompetku/domain';
import type { Route } from 'next';
import Link from 'next/link';
import { buttonClass } from '@/components/ui/button';
import { CaretRightIcon } from '@/components/ui/icons/caret-right';
import { card, focusRing } from '@/components/ui/styles';
import { BERDUA_COPY as C } from './copy';

const href = (query: string) => `/bersama/rencana/review${query}` as Route;

/** Ajakan di Beranda Bersama: tanpa nominal, tanpa tombol tutup (hilang saat sepakat / 10 hari). */
export function ReviewPromptCard({
  query,
  labelMonth,
  from,
  to,
}: {
  query: string;
  labelMonth: IsoDate;
  from: IsoDate;
  to: IsoDate;
}) {
  const month = monthName(labelMonth.slice(0, 7));
  const next = addMonths(labelMonth.slice(0, 7), 1);
  return (
    <section aria-labelledby="ajakan-review" className={`flex flex-col gap-2 p-4 ${card}`}>
      <p className="text-caption font-bold text-text-muted">{C.promptTag}</p>
      <h2 id="ajakan-review" className="text-body font-extrabold text-text">
        {C.promptTitle(month)}
      </h2>
      <p className="text-label font-medium text-text-soft">
        {C.promptBody(from, to, monthName(next))}
      </p>
      <Link href={href(query)} className={buttonClass('primary', 'md', 'self-start')}>
        {C.promptAction}
      </Link>
    </section>
  );
}

/** Beranda Pribadi: satu baris tautan tanpa angka. */
export function ReviewPromptLine({ query, labelMonth }: { query: string; labelMonth: IsoDate }) {
  return (
    <Link
      href={href(query)}
      className={`flex min-h-11 items-center justify-between gap-2 px-4 py-2 text-label font-bold text-accent-text ${card} ${focusRing}`}
    >
      {C.promptLine(monthName(labelMonth.slice(0, 7)))}
      <CaretRightIcon size={14} weight="bold" />
    </Link>
  );
}
