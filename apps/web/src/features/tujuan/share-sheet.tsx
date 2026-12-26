'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { Alert } from '@/components/ui/form-parts';
import { MoneyText } from '@/components/ui/money-text';
import { SaveButton } from '@/components/ui/save-button';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { Sheet } from '@/components/ui/sheet';
import { SpaceTag } from '@/components/ui/space-tag';
import { TextField } from '@/components/ui/text-field';
import { Button } from '@/components/ui/button';
import type { LedgerErrorCode, Ruang } from '@/features/ledger/types';
import { TUJUAN_COPY as C } from './copy';
import { goalFailedText } from './galat';
import type { GoalSharePreview, GoalShareVM, GoalVM } from './types';

const FORM_ID = 'porsi-tujuan';
const PREVIEW_DELAY_MS = 250;

export type ShareStart = 'goal' | 'today';
export interface ShareParts {
  parts: { userId: string; percent: number }[];
  start: ShareStart;
}
export type SharePreviewResult =
  { ok: true; value: GoalSharePreview } | { ok: false; code: LedgerErrorCode };
export type ShareSaveResult =
  { ok: true; changed: boolean } | { ok: false; code: LedgerErrorCode; field?: string };

export interface ShareSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  ruang: Ruang;
  goal: GoalVM | null;
  /** Porsi aktif yang dilihat (versinya dikirim balik saat simpan/hentikan); `null` = belum ada. */
  share: GoalShareVM | null;
  /** Dua anggota, pemanggil lebih dulu. */
  members: { userId: string; name: string }[];
  /** Pemberitahuan bentrok versi (porsi baru saja diubah); angka terbaru sudah di `share`. */
  notice: string | null;
  onPreview: (goalId: string, input: ShareParts) => Promise<SharePreviewResult>;
  onSave: (
    goalId: string,
    expectedPlan: string | null,
    input: ShareParts,
  ) => Promise<ShareSaveResult>;
  onStop: (goalId: string, expectedPlan: string) => Promise<ShareSaveResult>;
  onDone: (info: { name: string; kind: 'saved' | 'stopped' | 'same' }) => void;
}

/** `Atur porsi` (PR 2): satu sesi per pembukaan dan per versi porsi yang dilihat. */
export function ShareSheet(props: ShareSheetProps) {
  const [session, setSession] = useState(0);
  const [wasOpen, setWasOpen] = useState(props.open);
  if (props.open !== wasOpen) {
    setWasOpen(props.open);
    if (props.open) setSession((s) => s + 1);
  }
  return <ShareSession key={`${String(session)}:${props.share?.planId ?? '-'}`} {...props} />;
}

function digitsOf(v: string): string {
  return v.replace(/\D/g, '').slice(0, 3);
}

/** Bilangan bulat 0..100 dari isian (`null` = kosong/tidak valid). */
function pctOf(v: string): number | null {
  if (v === '') return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 && n <= 100 ? n : null;
}

function ShareSession({
  open,
  onOpenChange,
  ruang,
  goal,
  share,
  members,
  notice,
  onPreview,
  onSave,
  onStop,
  onDone,
}: ShareSheetProps) {
  const you = members[0];
  const partner = members[1];
  const initialYou = share?.people[0].percent ?? 50;
  const [mode, setMode] = useState<'even' | 'custom'>(
    share === null || initialYou === 50 ? 'even' : 'custom',
  );
  const [youText, setYouText] = useState(String(initialYou));
  const [partnerText, setPartnerText] = useState(String(100 - initialYou));
  const [start, setStart] = useState<ShareStart>('goal');
  const [saving, setSaving] = useState(false);
  const [confirmStop, setConfirmStop] = useState(false);
  const [galat, setGalat] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  // Jawaban pratinjau membawa kunci isian yang dijawabnya; "Menghitung…" = belum ada jawaban untuk
  // kunci sekarang. Mengetuk ulang pilihan yang sama tidak mengubah kunci, jadi tidak pernah macet.
  const [answer, setAnswer] = useState<{
    key: string;
    result: { state: 'failed' } | { state: 'ok'; value: GoalSharePreview };
  } | null>(null);
  const busy = useRef(false);
  const seq = useRef(0);
  const youRef = useRef<HTMLInputElement>(null);
  const noteId = useId();

  const youPct = pctOf(youText);
  const partnerPct = pctOf(partnerText);
  const valid = youPct !== null && partnerPct !== null && youPct + partnerPct === 100;
  const goalId = goal?.goalId ?? null;
  const partsKey = valid ? `${String(youPct)}:${String(partnerPct)}:${start}` : '';

  useEffect(() => {
    if (!open || goalId === null || you === undefined || partner === undefined || !valid) return;
    const mine = ++seq.current;
    const timer = setTimeout(() => {
      void onPreview(goalId, {
        parts: [
          { userId: you.userId, percent: youPct },
          { userId: partner.userId, percent: partnerPct },
        ],
        start,
      })
        .then((r) => {
          // Jawaban lama tidak menimpa yang baru.
          if (mine !== seq.current) return;
          setAnswer({
            key: partsKey,
            result: r.ok ? { state: 'ok', value: r.value } : { state: 'failed' },
          });
        })
        .catch(() => {
          if (mine === seq.current) setAnswer({ key: partsKey, result: { state: 'failed' } });
        });
    }, PREVIEW_DELAY_MS);
    return () => {
      clearTimeout(timer);
    };
    // `partsKey` memuat persen dan pilihan mulai; sisanya stabil selama sesi.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [partsKey, open, goalId]);

  function pickMode(next: string) {
    const m = next === 'even' ? 'even' : 'custom';
    setMode(m);
    setGalat(null);
    setFieldError(null);
    if (m === 'even') {
      setYouText('50');
      setPartnerText('50');
    }
  }

  function edit(who: 'you' | 'partner', raw: string) {
    const v = digitsOf(raw);
    setGalat(null);
    setFieldError(null);
    const n = pctOf(v);
    const other = n === null ? '' : String(100 - n);
    if (who === 'you') {
      setYouText(v);
      setPartnerText(other);
    } else {
      setPartnerText(v);
      setYouText(other);
    }
  }

  function failure(code: LedgerErrorCode) {
    // Versi basi: pemberitahuan dan angka terbaru datang dari host (`notice`), tanpa kotak galat kedua.
    if (code === 'goal_shares_changed') return;
    setGalat(goalFailedText(code));
  }

  async function save() {
    if (busy.current || goalId === null || you === undefined || partner === undefined) return;
    if (!valid) {
      setFieldError(C.sharePercentHint);
      youRef.current?.focus();
      return;
    }
    busy.current = true;
    setSaving(true);
    setGalat(null);
    let res: ShareSaveResult;
    try {
      res = await onSave(goalId, share?.planId ?? null, {
        parts: [
          { userId: you.userId, percent: youPct },
          { userId: partner.userId, percent: partnerPct },
        ],
        start,
      });
    } catch {
      res = { ok: false, code: 'network' };
    } finally {
      busy.current = false;
      setSaving(false);
    }
    if (res.ok) onDone({ name: goal?.name ?? '', kind: res.changed ? 'saved' : 'same' });
    else failure(res.code);
  }

  async function stop() {
    if (busy.current || goalId === null || share === null) return;
    busy.current = true;
    setSaving(true);
    setGalat(null);
    let res: ShareSaveResult;
    try {
      res = await onStop(goalId, share.planId);
    } catch {
      res = { ok: false, code: 'network' };
    } finally {
      busy.current = false;
      setSaving(false);
    }
    if (res.ok) onDone({ name: goal?.name ?? '', kind: 'stopped' });
    else {
      setConfirmStop(false);
      failure(res.code);
    }
  }

  const youName = C.shareYou;
  const partnerName = partner?.name ?? '';
  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!saving) onOpenChange(next);
      }}
      title={C.sheetTitle(C.shareSheetTitle, ruang)}
      titleContent={
        <>
          {C.shareSheetTitle}
          <SpaceTag space={ruang} />
        </>
      }
      tint={ruang}
      initialFocus={youRef}
      footer={<SaveButton formId={FORM_ID} saving={saving} label={C.shareSave} />}
    >
      <form
        id={FORM_ID}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
        className="flex flex-col gap-3"
      >
        <p className="text-meta font-medium text-text-soft break-words">
          {C.shareSheetIntro(goal?.name ?? '')}
        </p>
        {notice === null ? null : (
          <p role="status" className="text-meta font-semibold text-text break-words">
            {notice}
          </p>
        )}
        <SegmentedControl
          label={C.shareSheetTitle}
          items={[
            { value: 'even', label: C.shareSplitEven },
            { value: 'custom', label: C.shareSplitCustom },
          ]}
          value={mode}
          onChange={pickMode}
        />
        <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2">
          <TextField
            label={C.sharePercentField(youName)}
            value={youText}
            onChange={(v) => {
              edit('you', v);
              setMode('custom');
            }}
            inputMode="numeric"
            maxLength={3}
            readOnly={saving}
            error={fieldError ?? undefined}
            inputRef={youRef}
            autoComplete="off"
          />
          <TextField
            label={C.sharePercentField(partnerName)}
            value={partnerText}
            onChange={(v) => {
              edit('partner', v);
              setMode('custom');
            }}
            inputMode="numeric"
            maxLength={3}
            readOnly={saving}
            autoComplete="off"
          />
        </div>
        <p id={noteId} className="text-caption font-medium text-text-muted">
          {C.sharePercentHint}
        </p>
        {share === null ? (
          <fieldset className="flex flex-col gap-1">
            <legend className="text-label font-semibold text-text">{C.shareStartLegend}</legend>
            <SegmentedControl
              label={C.shareStartLegend}
              items={[
                {
                  value: 'goal',
                  label: goal === null ? C.shareStartGoal : C.shareStartGoalOn(goal.createdOn),
                },
                { value: 'today', label: C.shareStartToday },
              ]}
              value={start}
              onChange={(v) => {
                setStart(v === 'today' ? 'today' : 'goal');
              }}
            />
            <p className="text-caption font-medium text-text-muted">{C.shareStartNote}</p>
          </fieldset>
        ) : null}
        <Preview
          state={answer?.key === partsKey && valid ? answer.result : { state: 'loading' }}
          valid={valid}
        />
        {partnerName === '' ? null : (
          <p className="text-caption font-medium break-words text-text-muted">
            {C.shareVisible(partnerName)}
          </p>
        )}
      </form>
      {galat === null ? null : <Alert>{galat}</Alert>}
      {share === null ? null : confirmStop ? (
        <div className="mt-3 flex flex-col gap-2 rounded-lg bg-surface-2 p-3">
          <p className="text-label font-bold text-text">{C.shareStopTitle}</p>
          <p className="text-meta font-medium text-text-soft break-words">{C.shareStopBody}</p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              size="sm"
              aria-disabled={saving || undefined}
              onClick={() => {
                void stop();
              }}
            >
              {C.shareStopConfirm}
            </Button>
            <Button
              variant="text"
              size="sm"
              onClick={() => {
                setConfirmStop(false);
              }}
            >
              {C.back}
            </Button>
          </div>
        </div>
      ) : (
        <Button
          variant="text"
          size="sm"
          className="mt-3 self-start"
          onClick={() => {
            setConfirmStop(true);
          }}
        >
          {C.shareStop}
        </Button>
      )}
      <div aria-hidden="true" className="pb-3" />
    </Sheet>
  );
}

function Preview({
  state,
  valid,
}: {
  state: { state: 'loading' } | { state: 'failed' } | { state: 'ok'; value: GoalSharePreview };
  valid: boolean;
}) {
  if (!valid) return null;
  return (
    <section
      aria-label={C.sharePreviewHeading}
      aria-live="polite"
      className="flex flex-col gap-1.5 rounded-lg border border-hairline p-3"
    >
      <p className="text-label font-bold text-text">{C.sharePreviewHeading}</p>
      {state.state === 'loading' ? (
        <p className="text-meta font-medium text-text-muted">{C.sharePreviewLoading}</p>
      ) : state.state === 'failed' ? (
        <p className="text-meta font-medium text-text-soft">{C.sharePreviewFailed}</p>
      ) : (
        <>
          {state.value.people.map((p) => (
            <div key={p.userId} className="flex flex-col gap-0.5">
              <p className="text-meta font-semibold break-words text-text">
                {C.sharePerson(p.isYou ? C.shareYou : p.name, p.percent)}
              </p>
              {p.percent === 0 ? null : (
                <MoneyText
                  value={p.shareAmount}
                  size="inherit"
                  className="text-body font-bold text-text"
                />
              )}
              {p.needThisMonth === null || p.percent === 0 ? null : (
                <p className="text-meta font-medium break-words text-text-soft">
                  {C.shareNeedThisMonth(p.needThisMonth)}
                </p>
              )}
            </div>
          ))}
          <p className="flex flex-wrap items-baseline gap-x-2 text-meta font-semibold text-text">
            <span>{C.sharedMoney}</span>
            <MoneyText
              value={state.value.sharedMoney}
              size="inherit"
              className="font-bold text-text"
            />
          </p>
          <div className="flex flex-col gap-0.5 border-t border-hairline pt-1.5">
            <p className="flex flex-wrap items-baseline gap-x-2 text-meta font-semibold text-text">
              <span>{C.shareToShare}</span>
              <MoneyText
                value={state.value.toShare}
                size="inherit"
                className="font-bold text-text"
              />
            </p>
            <p className="text-caption font-medium break-words text-text-muted">
              {state.value.toShare === 0 && state.value.sharedMoney >= state.value.target
                ? C.shareToShareReached(state.value.target, state.value.sharedMoney)
                : C.shareToShareFormula(state.value.target, state.value.sharedMoney)}
            </p>
          </div>
        </>
      )}
    </section>
  );
}
