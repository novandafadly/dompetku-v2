'use client';

import { fullDateLabel, todayWIB } from '@dompetku/domain';
import { useRouter } from 'next/navigation';
import { useActionState, useState, useTransition } from 'react';
import { errorState, guardAction } from '@/lib/safe-action';
import { Button } from '@/components/ui/button';
import { MeongTile } from '@/components/ui/category-icon';
import { CaretLeftIcon } from '@/components/ui/icons/caret-left';
import { FUR_CHOICES, type Fur } from '@/components/ui/meong-fur';
import { focusRing } from '@/components/ui/styles';
import { PasswordField } from '@/features/auth/password-field';
import type { Ruang } from '@/features/ledger/types';
import { buildHref } from '@/features/shell/hrefs';
import { useNav } from '@/features/shell/nav-provider';
import { cancelAccountDeletionAction, updateSettingsAction } from '../_actions/pengaturan';
import type { AccountClosureVM, UserSettingsVM } from '@/server/ledger/settings';
import { changePasswordAction, deleteAccountAction, type FormState } from '@/server/auth/actions';

const IDLE: FormState = { kind: 'idle' };
const changePasswordGuarded = guardAction(changePasswordAction, errorState);
const deleteAccountGuarded = guardAction(deleteAccountAction, errorState);

export function PengaturanBack({ ruang }: { ruang: Ruang }) {
  const router = useRouter();
  const nav = useNav();
  return (
    <button
      type="button"
      onClick={() => {
        if (window.history.length > 1) router.back();
        else router.push(buildHref(ruang, 'beranda', nav.query));
      }}
      className={`-ml-1 inline-flex min-h-11 items-center gap-1.5 self-start rounded-md px-1 text-body font-bold text-accent-text hover-pointer:underline ${focusRing}`}
    >
      <CaretLeftIcon size={16} weight="bold" />
      Menu
    </button>
  );
}

export function PasswordForm() {
  const [state, action, pending] = useActionState(changePasswordGuarded, IDLE);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const fieldError = (field: string) =>
    state.kind === 'error' && state.field === field ? state.message : undefined;
  return (
    <form
      action={(form) => {
        action(form);
        setCurrent('');
        setNext('');
      }}
      noValidate
      className="flex flex-col gap-4"
    >
      <PasswordField
        label="Kata sandi saat ini"
        name="current"
        autoComplete="current-password"
        value={current}
        onChange={setCurrent}
        error={fieldError('current')}
      />
      <PasswordField
        label="Kata sandi baru"
        name="password"
        autoComplete="new-password"
        value={next}
        onChange={setNext}
        error={fieldError('password')}
        hint="Minimal 12 karakter."
      />
      {state.kind === 'error' && state.field === undefined ? (
        <p role="alert" className="text-body font-medium text-danger">
          {state.message}
        </p>
      ) : null}
      {state.kind === 'done' ? (
        <p role="status" className="text-body font-medium text-text">
          {state.message}
        </p>
      ) : null}
      <Button type="submit" size="lg" loading={pending}>
        Ganti kata sandi
      </Button>
    </form>
  );
}

const ERROR_COPY: Record<string, string> = {
  partner_exists:
    'Pasanganmu masih tergabung di Bersama. Sendiri hanya bisa dipilih bila Bersama tidak berisi pasangan.',
  kas_in_use: 'Masih ada Kas Terpisah yang aktif. Arsipkan dulu sebelum mematikannya.',
};

function FieldError({ message }: { message: string }) {
  return (
    <p role="alert" className="text-body font-medium text-danger">
      {message}
    </p>
  );
}

/** Mode ruang (Sendiri/Berdua), saklar Kas Terpisah, bulu kucing; simpan langsung, galat dari SQL ditampilkan. */
export function RuangSettingsForm({ initial }: { initial: UserSettingsVM }) {
  const router = useRouter();
  const [value, setValue] = useState(initial);
  const [error, setError] = useState<{ field: 'mode' | 'other'; message: string } | null>(null);
  const [pending, start] = useTransition();
  function save(patch: { spaceMode?: 'sendiri' | 'berdua'; kasAktif?: boolean; fur?: Fur }) {
    setError(null);
    start(async () => {
      const res = await updateSettingsAction(patch);
      if (res.ok) {
        setValue(res.value);
        router.refresh();
      } else {
        setError({
          field: patch.spaceMode === undefined ? 'other' : 'mode',
          message: ERROR_COPY[res.error.code] ?? 'Belum tersimpan. Coba lagi.',
        });
      }
    });
  }
  return (
    <div className="flex flex-col gap-4">
      <fieldset className="flex flex-col gap-2" disabled={pending}>
        <legend className="text-body font-semibold text-text">Cara kamu memakai DompetKu</legend>
        {(
          [
            ['sendiri', 'Sendiri', 'Hanya ruang Pribadi.'],
            ['berdua', 'Berdua', 'Pribadi dan Bersama dengan pasangan atau keluarga.'],
          ] as const
        ).map(([id, label, hint]) => (
          <label
            key={id}
            className="flex min-h-11 flex-wrap items-center gap-x-3 rounded-xl border border-hairline p-3"
          >
            <input
              type="radio"
              name="space_mode"
              id={`mode-${id}`}
              checked={value.spaceMode === id}
              onChange={() => {
                save({ spaceMode: id });
              }}
              className={`size-5 shrink-0 accent-accent ${focusRing}`}
            />
            <span className="text-body font-bold text-text">{label}</span>
            <span className="basis-full pl-8 text-body text-text-soft">{hint}</span>
          </label>
        ))}
        {error?.field === 'mode' ? <FieldError message={error.message} /> : null}
      </fieldset>
      <fieldset className="flex flex-col gap-2" disabled={pending}>
        <legend className="text-body font-semibold text-text">Warna profil</legend>
        <div className="grid grid-cols-1 gap-2 min-[360px]:grid-cols-2">
          {FUR_CHOICES.map((f) => (
            <label
              key={f.id}
              className={`flex min-h-11 items-center gap-3 rounded-xl border p-3 ${
                value.fur === f.id ? 'border-accent-text' : 'border-hairline'
              }`}
            >
              <input
                type="radio"
                name="fur"
                aria-label={f.label}
                checked={value.fur === f.id}
                onChange={() => {
                  save({ fur: f.id });
                }}
                className={`size-5 shrink-0 accent-accent ${focusRing}`}
              />
              <MeongTile tile={f.tile} size={32} />
              <span className="text-body font-bold text-text">{f.label}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <label className="flex min-h-11 flex-wrap items-center gap-x-3 rounded-xl border border-hairline p-3">
        <input
          type="checkbox"
          role="switch"
          checked={value.kasAktif}
          disabled={pending}
          onChange={(e) => {
            save({ kasAktif: e.target.checked });
          }}
          className={`size-5 shrink-0 accent-accent ${focusRing}`}
        />
        <span className="text-body font-bold text-text">Kas Terpisah</span>
        <span className="basis-full pl-8 text-body text-text-soft">
          Saldo yang tidak masuk kekayaan bersih dan anggaran pribadi, misalnya kas kantor atau
          organisasi.
        </span>
      </label>
      {error !== null && error.field !== 'mode' ? <FieldError message={error.message} /> : null}
    </div>
  );
}

/**
 * Hapus akun (0155): saat belum diminta, form kata sandi + frasa HAPUS; saat masa tenggang,
 * tanggal penghapusan dan tombol batal. Sesudah permintaan, sesi berakhir (redirect ke masuk).
 */
export function DeleteAccountForm({ closure }: { closure: AccountClosureVM }) {
  const router = useRouter();
  const [state, action, pending] = useActionState(deleteAccountGuarded, IDLE);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [cancelPending, startCancel] = useTransition();
  const [cancelError, setCancelError] = useState(false);
  const fieldError = (field: string) =>
    state.kind === 'error' && state.field === field ? state.message : undefined;

  if (closure.status === 'pending' && closure.purgeAfter !== null) {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-body text-text">
          Akunmu dijadwalkan dihapus pada{' '}
          <strong>{fullDateLabel(todayWIB(new Date(closure.purgeAfter)))}</strong>. Sampai tanggal
          itu kamu masih bisa membatalkannya.
        </p>
        <Button
          type="button"
          size="lg"
          variant="secondary"
          loading={cancelPending}
          onClick={() => {
            setCancelError(false);
            startCancel(async () => {
              const res = await cancelAccountDeletionAction();
              if (res.ok) router.refresh();
              else setCancelError(true);
            });
          }}
        >
          Batalkan penghapusan
        </Button>
        {cancelError ? (
          <p role="alert" className="text-body font-medium text-danger">
            Belum berhasil dibatalkan. Coba lagi.
          </p>
        ) : null}
      </div>
    );
  }
  return (
    <form
      action={(form) => {
        action(form);
        setPassword('');
        setConfirm('');
      }}
      noValidate
      className="flex flex-col gap-4"
    >
      <p className="text-body text-text-soft">
        Setelah 30 hari, seluruh isi ruang Pribadimu dihapus permanen dan namamu diganti menjadi
        Pengguna terhapus. Catatan di ruang Bersama tetap ada untuk pasanganmu. Sebelum itu kamu
        bisa membatalkannya. Salinan cadangan sistem hilang sendiri sesuai masa simpannya.
      </p>
      <PasswordField
        label="Kata sandi"
        name="password"
        autoComplete="current-password"
        value={password}
        onChange={setPassword}
        error={fieldError('password')}
      />
      <label className="flex flex-col gap-1.5">
        <span className="text-body font-semibold text-text">Ketik HAPUS untuk mengonfirmasi</span>
        <input
          name="confirm"
          value={confirm}
          onChange={(e) => {
            setConfirm(e.target.value);
          }}
          autoComplete="off"
          className={`min-h-11 rounded-xl border border-hairline bg-surface-2 px-3 text-body text-text ${focusRing}`}
        />
        {fieldError('confirm') ? (
          <span role="alert" className="text-body font-medium text-danger">
            {fieldError('confirm')}
          </span>
        ) : null}
      </label>
      {state.kind === 'error' && state.field === undefined ? (
        <p role="alert" className="text-body font-medium text-danger">
          {state.message}
        </p>
      ) : null}
      <Button type="submit" size="lg" variant="danger" loading={pending}>
        Hapus akun saya
      </Button>
    </form>
  );
}
