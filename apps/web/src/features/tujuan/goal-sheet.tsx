'use client';

import { dayLabel, formatRupiah, type IsoDate, type Rupiah } from '@dompetku/domain';
import { useEffect, useId, useRef, useState } from 'react';
import { Alert, SelectField } from '@/components/ui/form-parts';
import { DateInput } from '@/components/ui/date-input';
import { FieldError } from '@/components/ui/field-messages';
import { InfoIcon } from '@/components/ui/icons/info';
import { WarningIcon } from '@/components/ui/icons/warning';
import { MoneyInput } from '@/components/ui/money-input';
import { SaveButton } from '@/components/ui/save-button';
import { Sheet } from '@/components/ui/sheet';
import { SpaceTag } from '@/components/ui/space-tag';
import { focusRing } from '@/components/ui/styles';
import { TextField } from '@/components/ui/text-field';
import { Button } from '@/components/ui/button';
import { newClientId } from '@/features/ledger/client-id';
import type { LedgerErrorCode, Ruang } from '@/features/ledger/types';
import { TUJUAN_COPY as C } from './copy';
import { FIELD_DATE, FIELD_NAME, FIELD_TARGET, goalFailedText } from './galat';
import type { GoalLatest, GoalVM } from './types';

const FORM_ID = 'tujuan';
const NAME_MAX = 60;
const MAX_TARGET = 10 ** 13;
/** Batas DB untuk tanggal target (0137). */
const MAX_DATE = '2100-12-31';

/** Dompet tabungan aktif ruang ini yang boleh dipilih (tanpa tujuan aktif). */
export interface GoalWallet {
  id: string;
  name: string;
  balance: Rupiah;
}

export interface CreateGoalSubmit {
  clientId: string;
  accountId: string;
  name: string;
  target: Rupiah;
  targetOn?: IsoDate;
}
export interface UpdateGoalSubmit {
  goalId: string;
  name: string;
  target: Rupiah;
  targetOn: IsoDate | null;
  /** Versi yang dilihat saat lembar dibuka (atau yang sengaja dipakai sesudah konflik). */
  goalVersion: number;
}
export type GoalSaveResult =
  | { ok: true }
  | {
      ok: false;
      code: LedgerErrorCode;
      field?: string;
      /** Hanya `goal_changed`: keadaan terbaru tujuan (kosong bila gagal dimuat). */
      latest?: GoalLatest;
    };

export interface GoalSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  ruang: Ruang;
  today: IsoDate;
  /** `null` = Tambah tujuan; terisi = Ubah tujuan itu (dompet terkunci). */
  goal: GoalVM | null;
  wallets: readonly GoalWallet[];
  /** Tambah dari Detail dompet: dompet terkunci (harus ada di `wallets`). */
  lockedWalletId?: string | undefined;
  onCreate: (input: CreateGoalSubmit) => Promise<GoalSaveResult>;
  onUpdate: (input: UpdateGoalSubmit) => Promise<GoalSaveResult>;
  onSaved: (info: { name: string; created: boolean }) => void;
}

/** Isian lembar yang dikirim ke server. */
interface Fields {
  name: string;
  target: Rupiah | null;
  date: string;
}

interface Errors {
  name?: string | undefined;
  target?: string | undefined;
  wallet?: string | undefined;
  date?: string | undefined;
}

/** Hari ini + 50 tahun, paling jauh 2100-12-31 (batas isian tanggal target; bukan hitung uang). */
function maxDate(today: IsoDate): IsoDate {
  const d = `${String(Number(today.slice(0, 4)) + 50)}${today.slice(4)}`;
  return d > MAX_DATE ? MAX_DATE : d;
}

/**
 * Sheet `Tambah tujuan` / `Ubah tujuan` (S13-TJ4, TJ5), satu komponen untuk keduanya. Satu `clientId`
 * per pembukaan: klik ganda dan `Coba lagi` = permintaan yang sama. Tanpa pratinjau `Perlu Rp …`:
 * angkanya dari SQL sesudah simpan (UI tidak membagi). Dompet hanya dipilih saat Tambah dan tidak
 * bisa diganti sesudahnya (K7).
 */
export function GoalSheet(props: GoalSheetProps) {
  const [session, setSession] = useState(0);
  const [wasOpen, setWasOpen] = useState(props.open);
  if (props.open !== wasOpen) {
    setWasOpen(props.open);
    if (props.open) setSession((s) => s + 1);
  }
  return <GoalSession key={session} {...props} />;
}

function GoalSession({
  open,
  onOpenChange,
  ruang,
  today,
  goal: initialGoal,
  wallets,
  lockedWalletId,
  onCreate,
  onUpdate,
  onSaved,
}: GoalSheetProps) {
  // Tujuan dibekukan saat lembar dibuka: muat ulang halaman selagi lembar terbuka tidak boleh
  // memasangkan versi baru dengan isian lama (itu menimpa perubahan pasangan diam-diam).
  const [opened] = useState(initialGoal);
  // Dasar perbandingan dan versi yang dikirim: awalnya yang dilihat saat dibuka; sesudah konflik,
  // keadaan terbaru yang sengaja dipilih pengguna.
  const [base, setBase] = useState(opened);
  const [conflict, setConflict] = useState<GoalLatest | null>(null);
  const useLatestRef = useRef<HTMLButtonElement>(null);
  const goneCloseRef = useRef<HTMLButtonElement>(null);
  const goal = base;
  const editing = opened !== null;
  const [clientId] = useState(newClientId);
  const [name, setName] = useState(goal?.name ?? '');
  const [target, setTarget] = useState<Rupiah | null>(goal?.target ?? null);
  const [walletId, setWalletId] = useState(
    lockedWalletId ?? (wallets.length === 1 ? (wallets[0]?.id ?? '') : ''),
  );
  const [date, setDate] = useState<string>(goal?.targetOn ?? '');
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<Errors>({});
  const [galat, setGalat] = useState<{ text: string; retry: boolean } | null>(null);
  const busy = useRef(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const targetRef = useRef<HTMLInputElement>(null);
  const walletRef = useRef<HTMLSelectElement>(null);
  const dateRef = useRef<HTMLInputElement>(null);
  const targetErrId = useId();
  const noteId = useId();
  const gone = conflict !== null && conflict.goal.status !== 'active';
  useEffect(() => {
    if (conflict === null) return;
    (gone ? goneCloseRef : useLatestRef).current?.focus();
  }, [conflict, gone]);

  const wallet = wallets.find((w) => w.id === walletId);
  const walletName = goal?.accountName ?? wallet?.name ?? 'Dompet ini';
  const locked = editing || lockedWalletId !== undefined;
  const noWallet = !editing && wallets.length === 0;
  // Tanggal lama yang sudah lewat tetap boleh dipertahankan saat Ubah (bingkai TJ5).
  const dateMin = goal?.targetOn != null && goal.targetOn < today ? goal.targetOn : today;

  function clear(key?: keyof Errors) {
    if (key !== undefined) setErrors((e) => ({ ...e, [key]: undefined }));
    setGalat(null);
  }

  /**
   * `against` = keadaan terbaru yang sengaja dipilih sesudah konflik (versi dan dasar perbandingan);
   * `merged` = isian yang dikirim di atasnya: kolom yang disentuh orangnya tetap, sisanya ikut terbaru.
   */
  async function save(against?: GoalVM, merged?: Fields) {
    if (busy.current || noWallet || (conflict !== null && against === undefined)) return;
    const ref = against ?? goal;
    const fields = merged ?? { name, target, date };
    const trimmed = fields.name.trim();
    const { target: fTarget, date: fDate } = fields;
    const next: Errors = {};
    if (trimmed.length < 1 || trimmed.length > NAME_MAX) next.name = FIELD_NAME;
    if (fTarget === null || fTarget <= 0 || fTarget > MAX_TARGET) next.target = FIELD_TARGET;
    if (!editing && walletId === '') next.wallet = goalFailedText('goal_pocket_invalid');
    if (fDate !== '' && fDate !== ref?.targetOn && fDate < today) {
      next.date = goalFailedText('goal_target_past');
    }
    setErrors(next);
    setGalat(null);
    if (next.name !== undefined) return nameRef.current?.focus();
    if (next.target !== undefined || fTarget === null) return targetRef.current?.focus();
    if (next.wallet !== undefined) return walletRef.current?.focus();
    if (next.date !== undefined) return dateRef.current?.focus();

    if (
      ref !== null &&
      trimmed === ref.name &&
      fTarget === ref.target &&
      (fDate === '' ? null : fDate) === ref.targetOn
    ) {
      onOpenChange(false); // tanpa perubahan: tutup tanpa toast, tanpa memanggil server
      return;
    }

    busy.current = true;
    setSaving(true);
    let res: GoalSaveResult;
    try {
      res =
        ref === null
          ? await onCreate({
              clientId,
              accountId: walletId,
              name: trimmed,
              target: fTarget,
              ...(fDate === '' ? {} : { targetOn: fDate }),
            })
          : await onUpdate({
              goalId: ref.goalId,
              name: trimmed,
              target: fTarget,
              targetOn: fDate === '' ? null : fDate,
              goalVersion: ref.version,
            });
    } catch {
      res = { ok: false, code: 'network' };
    } finally {
      busy.current = false;
      setSaving(false);
    }
    if (res.ok) {
      onSaved({ name: trimmed, created: ref === null });
      return;
    }
    switch (res.code) {
      case 'goal_changed':
        if (res.latest === undefined) {
          setGalat({ text: goalFailedText('goal_changed'), retry: false });
        } else {
          setConflict(res.latest);
        }
        break;
      case 'goal_exists':
      case 'goal_pocket_invalid':
      case 'account_archived':
        // Dompet terkunci (Detail dompet) tidak punya pemilih untuk menampung galatnya.
        if (lockedWalletId !== undefined) {
          setGalat({ text: goalFailedText(res.code, walletName), retry: false });
          break;
        }
        setErrors({ wallet: goalFailedText(res.code, walletName) });
        walletRef.current?.focus();
        break;
      case 'goal_target_past':
        setErrors({ date: goalFailedText('goal_target_past') });
        dateRef.current?.focus();
        break;
      case 'invalid': {
        const field = res.field ?? '';
        if (/target_?on/i.test(field)) {
          setErrors({ date: FIELD_DATE });
          dateRef.current?.focus();
        } else if (field.includes('target')) {
          setErrors({ target: FIELD_TARGET });
          targetRef.current?.focus();
        } else if (field.includes('name')) {
          setErrors({ name: FIELD_NAME });
          nameRef.current?.focus();
        } else if (field.includes('account')) {
          setErrors({ wallet: goalFailedText('goal_pocket_invalid') });
          walletRef.current?.focus();
        } else {
          setGalat({ text: goalFailedText('unknown'), retry: true });
        }
        break;
      }
      case 'network':
      case 'unknown':
        setGalat({ text: goalFailedText(res.code), retry: true });
        break;
      default:
        setGalat({ text: goalFailedText(res.code, walletName), retry: false });
    }
  }

  const left = NAME_MAX - name.length;
  const nameHint = name.length >= 50 ? `${C.nameLeft(left)} ${C.nameHint}` : C.nameHint;
  const baseTitle = editing ? C.editTitle : C.addTitle;

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!saving) onOpenChange(next);
      }}
      title={C.sheetTitle(baseTitle, ruang)}
      titleContent={
        <>
          {baseTitle}
          <SpaceTag space={ruang} />
        </>
      }
      tint={ruang}
      initialFocus={nameRef}
      footer={
        <SaveButton
          formId={FORM_ID}
          saving={saving}
          disabled={noWallet || conflict !== null}
          label={editing ? C.saveChanges : C.save}
        />
      }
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
        <TextField
          label={C.nameField}
          value={name}
          onChange={(v) => {
            setName(v);
            clear('name');
          }}
          error={errors.name}
          hint={nameHint}
          maxLength={NAME_MAX}
          readOnly={saving}
          autoComplete="off"
          inputRef={nameRef}
        />
        <div className="flex flex-col gap-1.5">
          <MoneyInput
            label={C.targetField}
            value={target}
            onChange={(v) => {
              setTarget(v);
              clear('target');
            }}
            readOnly={saving}
            inputRef={targetRef}
            {...(errors.target === undefined ? {} : { describedBy: targetErrId })}
          />
          {errors.target === undefined ? null : (
            <div role="alert">
              <FieldError id={targetErrId}>{errors.target}</FieldError>
            </div>
          )}
        </div>
        {locked ? (
          <div className="flex flex-col gap-1">
            <p className="text-body font-semibold break-words text-text">
              {C.walletLocked(walletName)}
            </p>
            {editing ? (
              <p className="text-caption font-medium text-text-muted">{C.walletLockedNote}</p>
            ) : wallet === undefined ? null : (
              <WalletNote wallet={wallet} id={noteId} />
            )}
          </div>
        ) : noWallet ? (
          <p
            role="status"
            className="flex items-start gap-2 rounded-lg bg-surface-2 p-3 text-meta font-medium text-text-soft"
          >
            <InfoIcon size={14} className="mt-0.5 shrink-0" />
            <span className="text-pretty">{C.allHaveGoals}</span>
          </p>
        ) : (
          <div className="flex flex-col gap-1.5">
            <SelectField
              label={C.walletField}
              value={walletId}
              onChange={(v) => {
                setWalletId(v);
                clear('wallet');
              }}
              error={errors.wallet}
              hint={C.walletOnlySavings}
              selectRef={walletRef}
              busy={saving}
            >
              {wallets.length === 1 ? null : (
                <option value="" className="bg-surface text-text">
                  Pilih dompet
                </option>
              )}
              {wallets.map((w) => (
                <option key={w.id} value={w.id} title={w.name} className="bg-surface text-text">
                  {w.name}
                </option>
              ))}
            </SelectField>
            {wallet === undefined ? null : <WalletNote wallet={wallet} id={noteId} />}
          </div>
        )}
        <div className="flex flex-col gap-1">
          <DateInput
            label={C.dateField}
            value={date}
            onChange={(v) => {
              setDate(v);
              clear('date');
            }}
            min={dateMin}
            max={maxDate(today)}
            error={errors.date}
            busy={saving}
            inputRef={dateRef}
          />
          {date !== '' ? (
            <button
              type="button"
              onClick={() => {
                setDate('');
                clear('date');
              }}
              className={`inline-flex min-h-11 items-center self-start rounded-md px-1 text-label font-bold text-accent-text hover-pointer:underline ${focusRing}`}
            >
              {C.clearDate}
            </button>
          ) : null}
          <p className="text-caption font-medium text-text-muted">{C.dateHint}</p>
        </div>
      </form>
      {conflict === null ? null : (
        <ConflictBox
          latest={conflict}
          today={today}
          gone={gone}
          useLatestRef={useLatestRef}
          closeRef={goneCloseRef}
          onUseLatest={() => {
            const l = conflict.goal;
            setBase(l);
            setName(l.name);
            setTarget(l.target);
            setDate(l.targetOn ?? '');
            setErrors({});
            setConflict(null);
          }}
          onKeepMine={() => {
            const l = conflict.goal;
            // Hanya yang diubah orangnya sejak lembar dibuka yang tetap; kolom yang tidak disentuh
            // ikut nilai terbaru (QB-04: nama saja yang diganti, target 40 juta tidak kembali ke 30).
            const merged: Fields = {
              name: name.trim() === base?.name ? l.name : name,
              target: target === (base?.target ?? null) ? l.target : target,
              date: date === (base?.targetOn ?? '') ? (l.targetOn ?? '') : date,
            };
            setBase(l);
            setName(merged.name);
            setTarget(merged.target);
            setDate(merged.date);
            setErrors({});
            setConflict(null);
            void save(l, merged);
          }}
          onClose={() => {
            onOpenChange(false);
          }}
        />
      )}
      {galat === null ? null : (
        <Alert
          action={
            galat.retry ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  void save();
                }}
              >
                {C.retry}
              </Button>
            ) : undefined
          }
        >
          {galat.text}
        </Alert>
      )}
      <div aria-hidden="true" className="pb-3" />
    </Sheet>
  );
}

/** Satu kalimat dari saldo yang sudah dimuat (tanpa menghitung): ada isi atau masih kosong. */
function WalletNote({ wallet, id }: { wallet: GoalWallet; id: string }) {
  return (
    <p id={id} className="text-meta font-medium text-text-soft">
      {wallet.balance > 0
        ? C.walletHasMoney(wallet.name, wallet.balance)
        : wallet.balance < 0
          ? C.walletNegative(wallet.name)
          : C.walletEmpty(wallet.name)}
    </p>
  );
}

/**
 * Tujuan baru diubah (atau diselesaikan/diarsipkan) pihak lain sejak lembar dibuka. Kotak
 * `warning-tint` seperti layar konflik Ubah transaksi: pesan tenang, angka terbaru, dan dua pilihan
 * sadar. Tanpa merah, tanpa menyalahkan.
 */
function ConflictBox({
  latest,
  today,
  gone,
  useLatestRef,
  closeRef,
  onUseLatest,
  onKeepMine,
  onClose,
}: {
  latest: GoalLatest;
  today: IsoDate;
  gone: boolean;
  useLatestRef: React.RefObject<HTMLButtonElement | null>;
  closeRef: React.RefObject<HTMLButtonElement | null>;
  onUseLatest: () => void;
  onKeepMine: () => void;
  onClose: () => void;
}) {
  const g = latest.goal;
  const title = gone
    ? C.goneTitle(
        latest.changedBy,
        latest.byYou,
        g.status === 'completed' ? 'completed' : 'archived',
      )
    : C.conflictTitle(latest.changedBy, latest.byYou);
  return (
    <div className="mt-3 flex flex-col gap-2 rounded-lg bg-warning-tint p-3">
      <div role="alert" className="flex flex-col gap-1">
        <p className="flex items-start gap-2 text-label font-semibold text-text">
          <WarningIcon size={18} weight="fill" className="mt-px shrink-0 text-warning" />
          <span className="min-w-0 text-pretty">{title}</span>
        </p>
        <p className="text-meta font-medium text-text-soft">{gone ? C.goneBody : C.conflictBody}</p>
      </div>
      {gone ? (
        <Button ref={closeRef} variant="secondary" className="w-full" onClick={onClose}>
          {C.goneClose}
        </Button>
      ) : (
        <>
          <div role="group" aria-label={C.conflictLatest}>
            <dl className="flex flex-col">
              <ConflictRow term={C.conflictName}>{g.name}</ConflictRow>
              <ConflictRow term={C.conflictTarget}>
                <span className="num whitespace-nowrap">{formatRupiah(g.target)}</span>
              </ConflictRow>
              <ConflictRow term={C.conflictDate}>
                {g.targetOn === null ? C.conflictNoDate : dayLabel(g.targetOn, today)}
              </ConflictRow>
            </dl>
          </div>
          <div className="flex flex-col gap-2">
            <Button ref={useLatestRef} variant="secondary" className="w-full" onClick={onUseLatest}>
              {C.conflictUseLatest}
            </Button>
            <Button variant="text" className="w-full" onClick={onKeepMine}>
              {C.conflictKeepMine}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

function ConflictRow({ term, children }: { term: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-11 items-center justify-between gap-3 border-t border-hairline first:border-t-0">
      <dt className="text-meta font-medium text-text-muted">{term}</dt>
      <dd className="min-w-0 text-right text-label font-bold break-words text-text">{children}</dd>
    </div>
  );
}
