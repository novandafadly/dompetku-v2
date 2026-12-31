'use client';

import type { Route } from 'next';
import Link from 'next/link';
import { useActionState, useState } from 'react';
import { errorState, guardAction } from '@/lib/safe-action';
import { BackLink } from '@/components/ui/back-link';
import { Button } from '@/components/ui/button';
import { PaperPlaneTiltIcon } from '@/components/ui/icons/paper-plane-tilt';
import { card, focusRing } from '@/components/ui/styles';
import { TextField } from '@/components/ui/text-field';
import { AuthText, AuthTitle } from '@/features/auth/auth-frame';
import {
  adminCreateBetaAction,
  adminResendBetaAction,
  adminRevokeBetaAction,
  adminSetCapAction,
  adminSetModeAction,
} from '@/server/auth/admin-actions';
import type { FormState } from '@/server/auth/actions';
import { Notice } from './notice';

const IDLE: FormState = { kind: 'idle' };
const createGuarded = guardAction(adminCreateBetaAction, errorState);
const resendGuarded = guardAction(adminResendBetaAction, errorState);
const capGuarded = guardAction(adminSetCapAction, errorState);

export interface InviteView {
  id: string;
  email: string;
  seats: 1 | 2;
  status: 'open' | 'used' | 'revoked' | 'expired';
  expiresLabel: string;
}

const STATUS: Record<InviteView['status'], string> = {
  open: 'Menunggu',
  used: 'Dipakai',
  revoked: 'Dicabut',
  expired: 'Kedaluwarsa',
};

function Row({ invite }: { invite: InviteView }) {
  const [state, resend, pending] = useActionState(resendGuarded, IDLE);
  return (
    <li className="flex flex-col gap-2 border-t border-hairline px-4 py-3 first:border-t-0">
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <span className="min-w-0 text-label font-medium break-all text-text">{invite.email}</span>
        <span className="text-label font-bold text-text-soft">
          {STATUS[invite.status]} · {invite.seats === 2 ? 'Berdua' : 'Sendiri'}
        </span>
      </div>
      {invite.status === 'open' ? (
        <>
          <p className="text-label font-medium text-text-soft">
            Berlaku sampai {invite.expiresLabel}.
          </p>
          {state.kind !== 'idle' ? (
            <Notice tone={state.kind === 'done' ? 'ok' : 'error'}>{state.message}</Notice>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <form action={resend}>
              <input type="hidden" name="id" value={invite.id} />
              <Button type="submit" variant="secondary" size="sm" loading={pending}>
                Kirim ulang
              </Button>
            </form>
            <form action={adminRevokeBetaAction}>
              <input type="hidden" name="id" value={invite.id} />
              <Button type="submit" variant="danger" size="sm">
                Cabut
              </Button>
            </form>
          </div>
        </>
      ) : null}
    </li>
  );
}

export function PengelolaReal({
  overview,
  invites,
  home,
}: {
  overview: {
    mode: 'tutup' | 'undangan';
    maxAccounts: number;
    used: number;
    reserved: number;
    available: number;
  };
  invites: InviteView[];
  home: Route;
}) {
  const [state, create, pending] = useActionState(createGuarded, IDLE);
  const [capState, setCap, capPending] = useActionState(capGuarded, IDLE);
  const [email, setEmail] = useState('');
  const [cap, setCapText] = useState(String(overview.maxAccounts));
  const open = overview.mode === 'undangan';
  return (
    <>
      <BackLink href={home}>Beranda</BackLink>
      <AuthTitle>Pengelola</AuthTitle>
      <AuthText>
        Undangan beta, tempat, dan pendaftaran. Tidak ada data keuangan di layar ini.
      </AuthText>
      <section aria-labelledby="tempat" className={`flex flex-col gap-3 p-4 ${card}`}>
        <h2 id="tempat" className="text-body font-extrabold text-text">
          Tempat
        </h2>
        <dl className="grid grid-cols-2 gap-2 text-label font-medium text-text-soft">
          <dt>Akun terpakai</dt>
          <dd className="text-right font-bold text-text">{overview.used}</dd>
          <dt>Dipesan undangan</dt>
          <dd className="text-right font-bold text-text">{overview.reserved}</dd>
          <dt>Tersisa</dt>
          <dd className="text-right font-bold text-text">{overview.available}</dd>
          <dt>Batas total akun</dt>
          <dd className="text-right font-bold text-text">{overview.maxAccounts}</dd>
        </dl>
        <form action={setCap} noValidate className="flex flex-col gap-3">
          <TextField
            label="Batas total akun"
            name="cap"
            inputMode="numeric"
            autoComplete="off"
            value={cap}
            onChange={setCapText}
            error={
              capState.kind === 'error' && capState.field === 'cap' ? capState.message : undefined
            }
          />
          {capState.kind === 'done' ? <Notice tone="ok">{capState.message}</Notice> : null}
          <Button type="submit" variant="secondary" loading={capPending}>
            Simpan batas
          </Button>
        </form>
      </section>
      <section aria-labelledby="pendaftaran" className={`flex flex-col gap-3 p-4 ${card}`}>
        <h2 id="pendaftaran" className="text-body font-extrabold text-text">
          Pendaftaran: {open ? 'dibuka untuk yang diundang' : 'ditutup'}
        </h2>
        <p className="text-label font-medium text-text-soft">
          {open
            ? 'Tautan undangan yang sudah terkirim bisa dipakai. Tutup untuk menolak semuanya tanpa menghabiskan tautan.'
            : 'Tidak ada yang bisa mendaftar, termasuk yang sudah diundang. Tautan mereka tetap utuh.'}
        </p>
        <form action={adminSetModeAction}>
          <input type="hidden" name="mode" value={open ? 'tutup' : 'undangan'} />
          <Button
            type="submit"
            variant={open ? 'danger' : 'primary'}
            className={`w-full ${focusRing}`}
          >
            {open ? 'Tutup pendaftaran' : 'Buka pendaftaran'}
          </Button>
        </form>
      </section>
      <section aria-labelledby="daftar-tunggu" className={`flex flex-col gap-3 p-4 ${card}`}>
        <h2 id="daftar-tunggu" className="text-body font-extrabold text-text">
          Daftar tunggu
        </h2>
        <p className="text-label font-medium text-text-soft">
          Pilih beberapa orang yang sudah mengonfirmasi emailnya dan kirim undangan sekaligus.
        </p>
        <Link
          href={'/pengelola/pendaftar' as Route}
          className={`self-start text-body font-bold text-accent-text ${focusRing}`}
        >
          Pilih pendaftar
        </Link>
      </section>
      <section aria-labelledby="undang" className={`flex flex-col gap-3 p-4 ${card}`}>
        <h2 id="undang" className="text-body font-extrabold text-text">
          Undang
        </h2>
        <form action={create} noValidate className="flex flex-col gap-4">
          <TextField
            label="Email"
            name="email"
            type="email"
            inputMode="email"
            autoComplete="off"
            placeholder="nama@email.com"
            value={email}
            onChange={setEmail}
            error={state.kind === 'error' && state.field === 'email' ? state.message : undefined}
            hint="Tautan berlaku 7 hari, sekali pakai."
          />
          <fieldset className="flex flex-col gap-2">
            <legend className="text-body font-semibold text-text">Pilihan awal</legend>
            {(
              [
                ['1', 'Sendiri', 'Memesan 1 tempat.'],
                ['2', 'Berdua', 'Memesan 2 tempat (satu untuk pasangan).'],
              ] as const
            ).map(([id, label, hint]) => (
              <label
                key={id}
                className="flex min-h-11 flex-wrap items-center gap-x-3 rounded-xl border border-hairline p-3"
              >
                <input
                  type="radio"
                  name="seats"
                  value={id}
                  defaultChecked={id === '1'}
                  className={`size-5 shrink-0 accent-accent ${focusRing}`}
                />
                <span className="text-body font-bold text-text">{label}</span>
                <span className="basis-full pl-8 text-body text-text-soft">{hint}</span>
              </label>
            ))}
          </fieldset>
          {state.kind === 'error' && state.field === undefined ? (
            <Notice tone="error">{state.message}</Notice>
          ) : null}
          {state.kind === 'done' ? <Notice tone="ok">{state.message}</Notice> : null}
          <Button type="submit" loading={pending}>
            <PaperPlaneTiltIcon size={18} weight="bold" />
            Kirim undangan
          </Button>
        </form>
      </section>
      <section aria-labelledby="daftar" className="flex flex-col gap-2">
        <h2 id="daftar" className="text-label font-bold text-text-soft">
          Undangan
        </h2>
        {invites.length === 0 ? (
          <p className="text-label font-medium text-text-soft">Belum ada undangan.</p>
        ) : (
          <ul className={`flex flex-col ${card}`}>
            {invites.map((i) => (
              <Row key={i.id} invite={i} />
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
