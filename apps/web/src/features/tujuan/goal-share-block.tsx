import { shortDateLabel } from '@dompetku/domain';
import { InfoIcon } from '@/components/ui/icons/info';
import { MoneyText } from '@/components/ui/money-text';
import { TUJUAN_COPY as C, monthName } from './copy';
import type { GoalSharePerson, GoalShareVM, GoalVM } from './types';

/**
 * Blok porsi setoran di kartu Tujuan Bersama (0164, PR 2). Menggantikan baris `Perlu/bulan` bila
 * tujuan punya porsi aktif. Server Component: semua rupiah datang dari `api.goal_shares` (UI hanya
 * memilih kalimat dengan membandingkan nilai dengan 0/null). Pasangan: porsi dan setoran saja,
 * tanpa angka bulanan (server mengirim `null`). Tanpa merah, peringkat, bilah per orang, atau kata
 * penagih.
 */

const LINE = 'text-meta font-medium text-text-soft break-words';

function periodLabel(share: GoalShareVM): { label: string; period: string } {
  return {
    label: monthName(share.periodEndsOn),
    period: `${shortDateLabel(share.periodStartsOn)} sampai ${shortDateLabel(share.periodEndsOn)}`,
  };
}

function MonthLine({
  person,
  goal,
  share,
}: {
  person: GoalSharePerson;
  goal: GoalVM;
  share: GoalShareVM;
}) {
  // Tanpa tanggal target (kebutuhan `null`) atau tujuan tercapai: tanpa sisa per orang.
  if (person.needThisMonth === null || person.periodRemaining === null || goal.reached) return null;
  const { label, period } = periodLabel(share);
  const left = person.periodRemaining;
  return (
    <>
      <p className={`${LINE} font-semibold text-text`}>
        {left === 0
          ? C.shareMonthDone(label, period)
          : C.shareMonth(
              label,
              period,
              person.periodNet !== null && person.periodNet >= 0 ? person.periodNet : null,
              left,
            )}
      </p>
      {left > 0 ? (
        <p className="text-caption font-medium text-text-muted">{C.shareNotInSafe}</p>
      ) : null}
    </>
  );
}

function PersonBlock({
  person,
  goal,
  share,
}: {
  person: GoalSharePerson;
  goal: GoalVM;
  share: GoalShareVM;
}) {
  const who = person.isYou ? C.shareYou : person.name;
  return (
    <div className="flex flex-col gap-0.5">
      <p className="text-label font-bold break-words text-text">
        {C.sharePerson(who, person.percent)}
      </p>
      {person.percent === 0 ? null : (
        <p className="num text-body font-semibold break-words text-text">
          {C.shareProgress(person.netDeposit, person.shareAmount)}
        </p>
      )}
      {person.totalOut > 0 ? (
        <p className={LINE}>{C.shareInOut(person.totalIn, person.totalOut)}</p>
      ) : null}
      {person.overAmount > 0 ? <p className={LINE}>{C.shareOver(person.overAmount)}</p> : null}
      {person.isYou ? <MonthLine person={person} goal={goal} share={share} /> : null}
    </div>
  );
}

export function GoalShareBlock({ goal, share }: { goal: GoalVM; share: GoalShareVM }) {
  return (
    <div
      className="flex flex-col gap-2 border-t border-hairline pt-2.5"
      data-testid="goal-share"
      aria-label={C.shareHeading}
      role="group"
    >
      {share.people.map((p) => (
        <PersonBlock key={p.userId} person={p} goal={goal} share={share} />
      ))}
      <p className="flex flex-wrap items-baseline gap-x-2 text-meta font-semibold text-text">
        <span>{C.sharedMoney}</span>
        <MoneyText value={share.sharedMoney} size="inherit" className="font-bold text-text" />
      </p>
      <p className="flex items-start gap-1.5 text-caption font-medium text-text-muted">
        <InfoIcon size={14} className="mt-px shrink-0" />
        <span className="text-pretty break-words">
          {`${share.versionNo > 1 ? C.shareChangedBy(share.setByName, share.setOn) : C.shareSetBy(share.setByName, share.setOn)}${
            share.previous === null ? '' : ` ${C.sharePrevious(share.previous)}`
          }`}
        </span>
      </p>
    </div>
  );
}
