'use client';

import { useId, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { MoneyInput } from '@/components/ui/money-input';
import { MoneyText } from '@/components/ui/money-text';
import { card, focusRing, rowDivider } from '@/components/ui/styles';
import { toast } from '@/components/ui/toast';
import type { ActionResult, LedgerErrorCode } from '@/features/ledger/types';
import { BERDUA_COPY as C } from '@/features/review-berdua/copy';
import type { Agreement, AgreementMember } from '@/features/review-berdua/types';
import { approveAgreementAction, proposeAgreementAction } from '../_actions/review';

/**
 * Kartu `Setoran {bulan}`: usulan, persetujuan, dan kesepakatan berlaku. Versi yang dilihat
 * (`open`/`agreed`) dikirim balik; bila sudah berganti, DB menolak tanpa efek dan layar disegarkan.
 */
interface Props {
  agreement: Agreement;
  month: string;
  partner: string;
}

export function AgreementHost(props: Props) {
  const [notice, setNotice] = useState<string | null>(null);
  const { agreed, open, labelMonth } = props.agreement;
  return (
    <>
      {notice === null ? null : (
        <p role="alert" className={`p-4 text-label font-semibold text-text ${card}`}>
          {notice}
        </p>
      )}
      {/* key: kartu dan isian formulir mengikuti versi terbaru dari server. */}
      <AgreementCard
        key={`${labelMonth}:${open?.id ?? '-'}:${agreed?.id ?? '-'}`}
        {...props}
        onNotice={setNotice}
      />
    </>
  );
}

function Amounts({
  members,
  pick,
}: {
  members: readonly AgreementMember[];
  pick: 'agreed' | 'proposed';
}) {
  return (
    <dl>
      {members.map((m) => {
        const value = m[pick];
        return (
          <div
            key={m.userId}
            className={`flex flex-wrap items-baseline justify-between gap-x-3 py-2.25 text-label font-medium text-text ${rowDivider}`}
          >
            <dt className="min-w-0 break-words">{m.isMe ? 'Kamu' : m.name}</dt>
            <dd className="ml-auto font-bold whitespace-nowrap">
              {value === null ? C.none : <MoneyText value={value} size="inherit" />}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

function Note({ text }: { text: string | null }) {
  if (text === null) return null;
  return <p className="text-label font-medium break-words text-text-soft">“{text}”</p>;
}

function AgreementCard({
  agreement,
  month,
  partner,
  onNotice,
}: Props & { onNotice: (text: string | null) => void }) {
  const { agreed, canPropose, members } = agreement;
  // Usulan yang tidak sempat disetujui sebelum periodenya lewat tidak lagi ditampilkan menunggu.
  const open = canPropose ? agreement.open : null;
  const router = useRouter();
  const headingId = useId();
  const noteId = useId();
  const hintId = useId();
  const [editing, setEditing] = useState(false);
  const [amounts, setAmounts] = useState(() =>
    Object.fromEntries(members.map((m) => [m.userId, m.prefill])),
  );
  const [note, setNote] = useState(agreement.prefillNote ?? '');
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const form = canPropose && (editing || (open === null && agreed === null));

  async function run(
    call: () => Promise<ActionResult<{ changed: boolean }>>,
    done: string,
  ): Promise<void> {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    onNotice(null);
    let code: LedgerErrorCode | null = null;
    let changed = true;
    try {
      const res = await call();
      if (res.ok) changed = res.value.changed;
      else code = res.error.code;
    } catch {
      code = 'network';
    }
    running.current = false;
    setBusy(false);
    if (code === null) {
      setEditing(false);
      toast({ message: changed ? done : C.unchanged });
      return;
    }
    if (code === 'agreement_changed') {
      onNotice(C.stale);
      router.refresh();
      return;
    }
    onNotice(code === 'network' ? C.network : C.failed);
  }

  const propose = () =>
    run(
      () =>
        proposeAgreementAction('bersama', {
          labelMonth: agreement.labelMonth,
          parts: members.map((m) => ({ userId: m.userId, amount: amounts[m.userId] ?? null })),
          note,
          expectedOpen: open?.id ?? null,
          expectedAgreed: agreed?.id ?? null,
        }),
      C.proposed(partner),
    );

  const heading = form
    ? C.formTitle(month)
    : open !== null
      ? open.mine
        ? C.waiting(partner)
        : C.proposedBy(partner, month)
      : agreed !== null
        ? C.formTitle(month)
        : C.noAgreement(month);

  return (
    <section aria-labelledby={headingId} className={`flex flex-col gap-3 p-4 ${card}`}>
      <h2 id={headingId} className="text-body font-bold break-words text-text">
        {heading}
      </h2>
      {form ? (
        <form
          noValidate
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void propose();
          }}
        >
          {members.map((m) => (
            <MoneyInput
              key={m.userId}
              label={m.isMe ? C.yourDeposit : C.deposit(m.name)}
              value={amounts[m.userId] ?? null}
              onChange={(v) => {
                setAmounts((old) => ({ ...old, [m.userId]: v }));
              }}
              readOnly={busy}
            />
          ))}
          <div className="flex flex-col gap-1.5">
            <label htmlFor={noteId} className="text-meta font-semibold text-text-soft">
              {C.note}
            </label>
            <textarea
              id={noteId}
              value={note}
              maxLength={200}
              rows={2}
              readOnly={busy}
              aria-describedby={hintId}
              onChange={(e) => {
                setNote(e.target.value);
              }}
              className={`w-full min-w-0 rounded-lg border border-border bg-bg px-3.5 py-2.5 text-body font-medium text-text ${focusRing}`}
            />
            <p id={hintId} className="text-caption font-medium break-words text-text-muted">
              {C.visible(partner)}
            </p>
          </div>
          <Button
            type="submit"
            loading={busy}
            className="py-2 text-center break-words whitespace-normal!"
          >
            {busy ? C.proposing : C.propose(partner)}
          </Button>
          {editing ? (
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => {
                setEditing(false);
              }}
            >
              {C.cancel}
            </Button>
          ) : null}
        </form>
      ) : (
        <>
          {open !== null ? (
            <>
              <Amounts members={members} pick="proposed" />
              <Note text={open.note} />
            </>
          ) : null}
          {agreed !== null ? (
            <>
              <p className="text-meta font-semibold text-text-soft">
                {open !== null ? `${C.stillAgreed} · ` : ''}
                {C.agreedOn(agreed.approvedOn)}
              </p>
              <Amounts members={members} pick="agreed" />
              <Note text={agreed.note} />
            </>
          ) : null}
          {open !== null && !open.mine && canPropose ? (
            <Button
              loading={busy}
              onClick={() =>
                void run(
                  () => approveAgreementAction('bersama', { agreementId: open.id }),
                  C.approved(month),
                )
              }
            >
              {busy ? C.approving : C.approve}
            </Button>
          ) : null}
          {canPropose ? (
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => {
                onNotice(null);
                setEditing(true);
              }}
            >
              {open !== null ? C.editProposal : C.proposeAgain}
            </Button>
          ) : null}
        </>
      )}
    </section>
  );
}
