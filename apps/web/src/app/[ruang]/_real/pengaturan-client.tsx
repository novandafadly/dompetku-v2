'use client';

import { useRouter } from 'next/navigation';
import { useActionState, useState, useTransition } from 'react';
import { Button } from '@/components/ui/button';
import { CaretLeftIcon } from '@/components/ui/icons/caret-left';
import { focusRing } from '@/components/ui/styles';
import { PasswordField } from '@/features/auth/password-field';
import type { Ruang } from '@/features/ledger/types';
import { buildHref } from '@/features/shell/hrefs';
import { useNav } from '@/features/shell/nav-provider';
import { updateSettingsAction } from '../_actions/pengaturan';
import type { UserSettingsVM } from '@/server/ledger/settings';
import { changePasswordAction, type FormState } from '@/server/auth/actions';

const IDLE: FormState = { kind: 'idle' };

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
  const [state, action, pending] = useActionState(changePasswordAction, IDLE);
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
  partner_exists: 'Pasanganmu masih tergabung di Bersama. Keluarkan dulu sebelum memilih Sendiri.',
  kas_in_use: 'Masih ada Kas Terpisah yang aktif. Arsipkan dulu sebelum mematikannya.',
};

/** Mode ruang (Sendiri/Berdua) dan saklar Kas Terpisah; simpan langsung, galat dari SQL ditampilkan. */
export function RuangSettingsForm({ initial }: { initial: UserSettingsVM }) {
  const router = useRouter();
  const [value, setValue] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  function save(patch: { spaceMode?: 'sendiri' | 'berdua'; kasAktif?: boolean }) {
    setError(null);
    start(async () => {
      const res = await updateSettingsAction(patch);
      if (res.ok) {
        setValue(res.value);
        router.refresh();
      } else {
        setError(ERROR_COPY[res.error.code] ?? 'Belum tersimpan. Coba lagi.');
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
          <div
            key={id}
            className="flex min-h-11 items-start gap-3 rounded-xl border border-hairline p-3"
          >
            <input
              type="radio"
              name="space_mode"
              id={`mode-${id}`}
              aria-label={label}
              checked={value.spaceMode === id}
              onChange={() => {
                save({ spaceMode: id });
              }}
              className="mt-1"
            />
            <span className="flex flex-col">
              <span className="text-body font-bold text-text">{label}</span>
              <span className="text-body text-text-soft">{hint}</span>
            </span>
          </div>
        ))}
      </fieldset>
      <div className="flex min-h-11 items-start gap-3 rounded-xl border border-hairline p-3">
        <input
          type="checkbox"
          aria-label="Kas Terpisah"
          role="switch"
          checked={value.kasAktif}
          disabled={pending}
          onChange={(e) => {
            save({ kasAktif: e.target.checked });
          }}
          className="mt-1"
        />
        <span className="flex flex-col">
          <span className="text-body font-bold text-text">Kas Terpisah</span>
          <span className="text-body text-text-soft">
            Saldo yang tidak masuk kekayaan bersih dan anggaran pribadi, misalnya kas kantor atau
            organisasi.
          </span>
        </span>
      </div>
      {error !== null ? (
        <p role="alert" className="text-body font-medium text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
