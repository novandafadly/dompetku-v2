'use server';

import { notFound } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { authService, requestHeaders, requireUser } from './next';
import type { FormState } from './actions';
import type { WaitlistResult } from './service';
import { SEND_LIMITED } from './send-limit';
import { WAITLIST_MAX_PER_SEND } from './waitlist-limits';

/**
 * Server Action layar pengelola (`/pengelola`). Setiap aksi memeriksa pengelola layanan di DB
 * (`app.service_admins`); akun lain mendapat "tidak ditemukan" yang sama dengan halamannya.
 * Tanpa data keuangan: hanya undangan beta, mode pendaftaran, dan batas akun.
 */

function text(form: FormData, name: string): string {
  const v = form.get(name);
  return typeof v === 'string' ? v : '';
}

async function adminUser(): Promise<string> {
  const state = await requireUser('full');
  if ((await authService().adminOverview(state.userId)) === null) notFound();
  return state.userId;
}

export async function adminCreateBetaAction(_: FormState, form: FormData): Promise<FormState> {
  const userId = await adminUser();
  const seats = text(form, 'seats') === '2' ? 2 : 1;
  const r = await authService().adminCreateBeta(
    await requestHeaders(),
    userId,
    text(form, 'email'),
    seats,
  );
  if (r.kind === 'not_found') notFound();
  switch (r.kind) {
    case 'sent':
      revalidatePath('/pengelola');
      return {
        kind: 'done',
        message: `Undangan terkirim ke ${r.email}. Berlaku 7 hari, sekali pakai.`,
      };
    case 'invalid_email':
      return {
        kind: 'error',
        field: 'email',
        message: 'Email belum lengkap, contoh: nama@email.com.',
      };
    case 'email_registered':
      return { kind: 'error', field: 'email', message: 'Email ini sudah punya akun.' };
    case 'user_limit':
      return {
        kind: 'error',
        message:
          'Tempat tidak cukup untuk pilihan ini. Naikkan batas akun atau cabut undangan lain.',
      };
    case 'rate_limited':
      return { kind: 'error', message: SEND_LIMITED };
  }
}

export async function adminRevokeBetaAction(form: FormData): Promise<void> {
  const userId = await adminUser();
  await authService().adminRevokeBeta(userId, text(form, 'id'));
  revalidatePath('/pengelola');
}

export async function adminResendBetaAction(_: FormState, form: FormData): Promise<FormState> {
  const userId = await adminUser();
  const r = await authService().adminResendBeta(userId, text(form, 'id'));
  if (r.kind === 'sent') {
    revalidatePath('/pengelola');
    return {
      kind: 'done',
      message: `Undangan baru terkirim ke ${r.email}. Tautan lama tidak berlaku lagi.`,
    };
  }
  if (r.kind === 'rate_limited') return { kind: 'error', message: SEND_LIMITED };
  if (r.kind === 'user_limit')
    return { kind: 'error', message: 'Tempat tidak cukup untuk mengirim ulang.' };
  return { kind: 'error', message: 'Undangan ini sudah tidak menunggu. Muat ulang halaman.' };
}

export async function adminSetModeAction(form: FormData): Promise<void> {
  const userId = await adminUser();
  const mode = text(form, 'mode') === 'undangan' ? 'undangan' : 'tutup';
  await authService().adminSetMode(userId, mode);
  revalidatePath('/pengelola');
}

export async function adminSetCapAction(_: FormState, form: FormData): Promise<FormState> {
  const userId = await adminUser();
  const raw = text(form, 'cap').trim();
  const cap = /^\d{1,5}$/.test(raw) ? Number(raw) : 0;
  if (cap < 1) return { kind: 'error', field: 'cap', message: 'Isi angka antara 1 dan 10000.' };
  const r = await authService().adminSetCap(userId, cap);
  if (r === 'cap_below_usage')
    return {
      kind: 'error',
      field: 'cap',
      message: 'Batas di bawah akun yang ada ditambah tempat yang sudah dipesan.',
    };
  if (r !== 'ok') notFound();
  revalidatePath('/pengelola');
  return { kind: 'done', message: `Batas akun jadi ${String(cap)}.` };
}

/** Hasil kirim undangan dari daftar tunggu: per orang, tanpa membatalkan yang lain. */
export type WaitlistSendState =
  | { kind: 'idle' }
  | { kind: 'error'; message: string }
  | { kind: 'done'; results: WaitlistResult[] };

/**
 * Kirim undangan ke orang-orang yang dipilih di `/pengelola/pendaftar`. Yang dibaca dari form hanya
 * alamat email; jumlah tempat dihitung DB dari daftar tunggu, bukan dari form.
 */
export async function adminInviteWaitlistAction(
  _: WaitlistSendState,
  form: FormData,
): Promise<WaitlistSendState> {
  const userId = await adminUser();
  const emails = form.getAll('email').filter((v): v is string => typeof v === 'string');
  if (emails.length === 0) return { kind: 'error', message: 'Pilih minimal satu orang.' };
  if (emails.length > WAITLIST_MAX_PER_SEND) {
    return {
      kind: 'error',
      message: `Paling banyak ${String(WAITLIST_MAX_PER_SEND)} orang sekali kirim.`,
    };
  }
  const results = await authService().adminInviteWaitlist(userId, emails);
  if (results === null) notFound();
  revalidatePath('/pengelola');
  revalidatePath('/pengelola/pendaftar');
  return { kind: 'done', results };
}
