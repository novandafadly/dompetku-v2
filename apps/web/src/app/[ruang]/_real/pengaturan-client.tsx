'use client';

import { useRouter } from 'next/navigation';
import { useActionState, useState } from 'react';
import { Button } from '@/components/ui/button';
import { CaretLeftIcon } from '@/components/ui/icons/caret-left';
import { focusRing } from '@/components/ui/styles';
import { PasswordField } from '@/features/auth/password-field';
import type { Ruang } from '@/features/ledger/types';
import { buildHref } from '@/features/shell/hrefs';
import { useNav } from '@/features/shell/nav-provider';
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
