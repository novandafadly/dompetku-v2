'use client';

import type { Route } from 'next';
import Link from 'next/link';
import { useActionState, useMemo, useState } from 'react';
import { BackLink } from '@/components/ui/back-link';
import { Button } from '@/components/ui/button';
import { PaperPlaneTiltIcon } from '@/components/ui/icons/paper-plane-tilt';
import { card, focusRing } from '@/components/ui/styles';
import { AuthText, AuthTitle } from '@/features/auth/auth-frame';
import { errorState, guardAction } from '@/lib/safe-action';
import {
  adminInviteWaitlistAction,
  adminResendBetaAction,
  type WaitlistSendState,
} from '@/server/auth/admin-actions';
import type { FormState } from '@/server/auth/actions';
import type { WaitlistOutcome } from '@/server/auth/service';
import { Notice } from './notice';
import { WAITLIST_MAX_PER_SEND, WAITLIST_SENDS_PER_HOUR } from '@/server/auth/waitlist-limits';

export interface PendaftarView {
  email: string;
  seats: 1 | 2;
  status: 'ready' | 'registered' | 'invited';
  confirmedLabel: string;
}

const IDLE: WaitlistSendState = { kind: 'idle' };
const IDLE_FORM: FormState = { kind: 'idle' };
const sendGuarded = guardAction(adminInviteWaitlistAction, (e): WaitlistSendState => {
  const s = errorState(e);
  return { kind: 'error', message: s.message };
});
const resendGuarded = guardAction(adminResendBetaAction, errorState);

const STATUS_TEXT: Record<PendaftarView['status'], string> = {
  ready: '',
  registered: 'Sudah punya akun',
  invited: 'Undangan masih terbuka',
};

export const OUTCOME_TEXT: Record<WaitlistOutcome, string> = {
  sent: 'Terkirim.',
  email_failed:
    'Undangan sudah dibuat dan tempatnya terpesan, tetapi emailnya gagal terkirim. Kirim ulang.',
  rate_limited: 'Belum terkirim: batas kirim email tercapai. Coba lagi beberapa jam lagi.',
  user_limit: 'Belum terkirim: tempat tidak cukup.',
  invite_open: 'Belum terkirim: alamat ini sudah punya undangan yang masih terbuka.',
  email_registered: 'Belum terkirim: alamat ini sudah punya akun.',
  not_on_waitlist: 'Belum terkirim: alamat ini sudah tidak ada di daftar tunggu.',
  invalid_email: 'Belum terkirim: alamat email tidak sah.',
  not_found: 'Belum terkirim: tidak ditemukan. Muat ulang halaman.',
};

function Resend({ id }: { id: string }) {
  const [state, resend, pending] = useActionState(resendGuarded, IDLE_FORM);
  return (
    <div className="flex flex-col gap-2">
      {state.kind !== 'idle' ? (
        <Notice tone={state.kind === 'done' ? 'ok' : 'error'}>{state.message}</Notice>
      ) : null}
      <form action={resend}>
        <input type="hidden" name="id" value={id} />
        <Button type="submit" variant="secondary" size="sm" loading={pending}>
          Kirim ulang
        </Button>
      </form>
    </div>
  );
}

export function PendaftarReal({
  rows,
  total,
  free,
  open,
  back,
}: {
  rows: PendaftarView[];
  total: number;
  free: number;
  open: boolean;
  back: Route;
}) {
  const [state, send, pending] = useActionState(sendGuarded, IDLE);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [reviewing, setReviewing] = useState(false);
  const chosen = useMemo(() => rows.filter((r) => picked.has(r.email)), [rows, picked]);
  const used = chosen.reduce((n, r) => n + r.seats, 0);
  const over = used > free;
  const tooMany = chosen.length > WAITLIST_MAX_PER_SEND;
  const ready = rows.filter((r) => r.status === 'ready');

  function toggle(email: string) {
    setReviewing(false);
    const next = new Set(picked);
    if (next.has(email)) next.delete(email);
    else next.add(email);
    setPicked(next);
  }

  if (state.kind === 'done') {
    const sent = state.results.filter((r) => r.outcome === 'sent').length;
    return (
      <>
        <BackLink href={back}>Pengelola</BackLink>
        <AuthTitle>Hasil pengiriman</AuthTitle>
        <AuthText>
          {sent} dari {state.results.length} undangan terkirim. Yang belum terkirim tidak
          membatalkan yang lain; alasannya ada di bawah.
        </AuthText>
        <ul className={`flex flex-col ${card}`}>
          {state.results.map((r) => (
            <li
              key={r.email}
              className="flex flex-col gap-2 border-t border-hairline px-4 py-3 first:border-t-0"
            >
              <span className="text-label font-medium break-all text-text">{r.email}</span>
              <p className="text-label font-bold text-text-soft">{OUTCOME_TEXT[r.outcome]}</p>
              {r.outcome === 'email_failed' && r.inviteId ? <Resend id={r.inviteId} /> : null}
            </li>
          ))}
        </ul>
        <Link
          href="/pengelola/pendaftar"
          className={`self-start text-body font-bold text-accent-text ${focusRing}`}
        >
          Kembali ke daftar tunggu
        </Link>
      </>
    );
  }

  return (
    <>
      <BackLink href={back}>Pengelola</BackLink>
      <AuthTitle>Pilih pendaftar</AuthTitle>
      <AuthText>
        Orang yang sudah mengonfirmasi emailnya di daftar tunggu, paling lama dulu. Tidak ada data
        keuangan di layar ini.
      </AuthText>
      {!open ? (
        <Notice tone="error">
          Pendaftaran sedang ditutup. Undangan tetap bisa dikirim, tetapi tautannya baru berfungsi
          setelah pendaftaran dibuka di halaman Pengelola.
        </Notice>
      ) : null}
      <section aria-labelledby="ringkas" className={`flex flex-col gap-2 p-4 ${card}`}>
        <h2 id="ringkas" className="text-body font-extrabold text-text">
          Tempat
        </h2>
        <p className="text-label font-medium text-text-soft" aria-live="polite">
          Pilihanmu memakai <strong className="text-text">{used}</strong> tempat dari{' '}
          <strong className="text-text">{free}</strong> yang tersisa
          {over ? '. Tempat tidak cukup, kurangi pilihan.' : '.'}
        </p>
        <p className="text-label font-medium text-text-soft">
          Berdua memakai 2 tempat. {ready.length} dari {total} orang di daftar bisa dipilih.
        </p>
      </section>
      {rows.length === 0 ? (
        <p className="text-label font-medium text-text-soft">Belum ada yang mendaftar.</p>
      ) : (
        <ul className={`flex flex-col ${card}`}>
          {rows.map((r) => {
            const disabled = r.status !== 'ready';
            const id = `p-${r.email}`;
            return (
              <li key={r.email} className="border-t border-hairline first:border-t-0">
                <label
                  htmlFor={id}
                  className={`flex min-h-11 items-start gap-3 px-4 py-3 ${disabled ? 'opacity-70' : ''}`}
                >
                  <input
                    id={id}
                    type="checkbox"
                    disabled={disabled}
                    checked={picked.has(r.email)}
                    onChange={() => {
                      toggle(r.email);
                    }}
                    className={`mt-0.5 size-5 shrink-0 accent-accent ${focusRing}`}
                  />
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="text-label font-medium break-all text-text">{r.email}</span>
                    <span className="text-label font-medium text-text-soft">
                      {r.seats === 2 ? 'Berdua' : 'Sendiri'} · dikonfirmasi {r.confirmedLabel}
                    </span>
                    {disabled ? (
                      <span className="text-label font-bold text-text">
                        {STATUS_TEXT[r.status]}
                      </span>
                    ) : null}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      )}
      {total > rows.length ? (
        <p className="text-label font-medium text-text-soft">
          Menampilkan {rows.length} dari {total} orang, paling lama dulu.
        </p>
      ) : null}
      {state.kind === 'error' ? <Notice tone="error">{state.message}</Notice> : null}
      {tooMany ? (
        <Notice tone="error">
          Paling banyak {WAITLIST_MAX_PER_SEND} orang sekali kirim, kamu memilih {chosen.length}.
          Kurangi pilihan, lalu kirim sisanya di kiriman berikutnya (batas {WAITLIST_SENDS_PER_HOUR}{' '}
          undangan per jam).
        </Notice>
      ) : null}
      {reviewing ? (
        <form action={send} className={`flex flex-col gap-3 p-4 ${card}`}>
          <h2 className="text-body font-extrabold text-text">Periksa sebelum mengirim</h2>
          <p className="text-label font-medium text-text-soft">
            {chosen.length} orang, {used} tempat dari {free} yang tersisa. Email undangan langsung
            terkirim, berlaku 7 hari, sekali pakai.
          </p>
          <ul className="flex flex-col gap-1">
            {chosen.map((r) => (
              <li key={r.email} className="text-label font-medium break-all text-text">
                {r.email} · {r.seats === 2 ? 'Berdua (2 tempat)' : 'Sendiri (1 tempat)'}
                <input type="hidden" name="email" value={r.email} />
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2">
            <Button
              type="submit"
              loading={pending}
              disabled={over || tooMany || chosen.length === 0}
            >
              <PaperPlaneTiltIcon size={18} weight="bold" />
              Kirim {chosen.length} undangan
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setReviewing(false);
              }}
            >
              Ubah pilihan
            </Button>
          </div>
        </form>
      ) : (
        <Button
          type="button"
          disabled={chosen.length === 0 || over || tooMany}
          onClick={() => {
            setReviewing(true);
          }}
        >
          Periksa pilihan ({chosen.length})
        </Button>
      )}
    </>
  );
}
