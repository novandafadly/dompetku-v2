'use server';

import type { AuthenticationResponseJSON, RegistrationResponseJSON } from '@simplewebauthn/browser';
import type { Route } from 'next';
import { redirect } from 'next/navigation';
import { encode } from 'uqr';
import { LOGIN_FAILED, TOTP_ALREADY } from '@/features/auth/login-copy';
import { getDisplayName } from '@/server/ledger/settings';
import { applySetCookie, authService, requestHeaders, requireUser } from './next';
import { waitText } from './wait-text';
import { SEND_LIMITED } from './send-limit';
import type { HouseholdChoice } from './service';

/**
 * Server Action auth (TRD §3.4: Server Action = endpoint publik). Setiap aksi memakai sesi dari
 * DB lewat AuthService; aksi yang butuh sesi memanggil requireUser lebih dulu. Hasil berupa objek
 * kecil yang ditampilkan form; galat tidak pernah membocorkan apakah email terdaftar.
 */

export type FormState =
  | { kind: 'idle' }
  | { kind: 'error'; message: string; field?: string }
  | { kind: 'done'; message: string };

function text(form: FormData, name: string): string {
  const v = form.get(name);
  return typeof v === 'string' ? v : '';
}

function throttled(seconds: number): FormState {
  return {
    kind: 'error',
    message: `Terlalu banyak percobaan. Coba lagi dalam ${waitText(seconds)}.`,
  };
}

const WEAK: Record<'too_short' | 'too_long' | 'compromised', string> = {
  too_short: 'Kata sandi minimal 12 karakter.',
  too_long: 'Kata sandi maksimal 128 karakter.',
  compromised: 'Kata sandi ini pernah bocor di situs lain. Pilih kata sandi lain.',
};

// ===== Masuk =====

export type SignInState = FormState | { kind: 'totp' };

export async function signInPasswordAction(_: SignInState, form: FormData): Promise<SignInState> {
  const email = text(form, 'email');
  const password = text(form, 'password');
  if (email.trim() === '' || password === '')
    return { kind: 'error', message: 'Isi email dan kata sandi.' };
  const { result, setCookie } = await authService().signInPassword(
    await requestHeaders(),
    email,
    password,
  );
  await applySetCookie(setCookie);
  if (result.kind === 'ok')
    redirect(result.next === 'amankan' ? '/amankan' : ('/pribadi/beranda' as Route));
  switch (result.kind) {
    case 'totp':
      return { kind: 'totp' };
    case 'throttled':
      return throttled(result.seconds);
    case 'invalid':
      return { kind: 'error', message: LOGIN_FAILED };
  }
}

export async function verifyTotpAction(_: FormState, form: FormData): Promise<FormState> {
  const code = text(form, 'code').replace(/\D/g, '');
  if (code.length !== 6) return { kind: 'error', message: 'Kode terdiri dari 6 angka.' };
  const { result, setCookie } = await authService().verifyTotpSignIn(await requestHeaders(), code);
  await applySetCookie(setCookie);
  if (result.kind === 'ok')
    redirect(result.next === 'amankan' ? '/amankan' : ('/pribadi/beranda' as Route));
  switch (result.kind) {
    case 'throttled':
      return throttled(result.seconds);
    case 'restart':
      return {
        kind: 'error',
        message: 'Waktu verifikasi habis. Masuk lagi dengan email dan kata sandi.',
      };
    case 'invalid':
      return {
        kind: 'error',
        message: 'Kode salah. Pakai kode terbaru di aplikasi autentikator.',
      };
  }
}

export async function recoverySignInAction(_: FormState, form: FormData): Promise<FormState> {
  const email = text(form, 'email');
  const code = text(form, 'code');
  if (email.trim() === '' || code.trim() === '')
    return { kind: 'error', message: 'Isi email dan satu kode pemulihan.' };
  const { result, setCookie } = await authService().recoverySignIn(
    await requestHeaders(),
    email,
    code,
  );
  await applySetCookie(setCookie);
  if (result.kind === 'ok') redirect('/amankan');
  if (result.kind === 'throttled') return throttled(result.seconds);
  if (result.kind === 'busy')
    return {
      kind: 'error',
      message: 'Server sedang sibuk memeriksa kode. Coba lagi dalam beberapa detik.',
    };
  return { kind: 'error', message: LOGIN_FAILED };
}

export async function passkeySignInOptionsAction(): Promise<
  { ok: true; options: unknown } | { ok: false }
> {
  const r = await authService().passkeyAuthenticationOptions(await requestHeaders());
  if (!r) return { ok: false };
  await applySetCookie(r.setCookie);
  return { ok: true, options: r.options };
}

export async function passkeySignInAction(
  response: AuthenticationResponseJSON,
): Promise<{ ok: boolean; throttledSeconds?: number }> {
  const { result, setCookie } = await authService().passkeySignIn(await requestHeaders(), response);
  await applySetCookie(setCookie);
  if (result.kind === 'ok')
    redirect(result.next === 'amankan' ? '/amankan' : ('/pribadi/beranda' as Route));
  if (result.kind === 'throttled') return { ok: false, throttledSeconds: result.seconds };
  return { ok: false };
}

export async function signOutAction(): Promise<void> {
  await applySetCookie(await authService().signOut(await requestHeaders()));
  redirect('/masuk?status=keluar');
}

// ===== Daftar dan undangan pra-login =====

export async function signUpAction(_: FormState, form: FormData): Promise<FormState> {
  const token = text(form, 'token');
  const name = text(form, 'name').trim();
  const password = text(form, 'password');
  if (name === '' || name.length > 40)
    return { kind: 'error', field: 'name', message: 'Isi nama panggilan, maksimal 40 karakter.' };
  if (password.length < 12) return { kind: 'error', field: 'password', message: WEAK.too_short };
  const service = authService();
  const headers = await requestHeaders();
  const beta = text(form, 'beta');
  if (beta !== '') {
    const { result, setCookie } = await service.signUpBeta(headers, beta, name, password);
    await applySetCookie(setCookie);
    if (result.kind === 'ok') redirect('/amankan');
    switch (result.kind) {
      case 'weak':
        return { kind: 'error', field: 'password', message: WEAK[result.reason] };
      case 'account_exists':
        return {
          kind: 'error',
          message:
            'Akun untuk email ini sudah dibuat. Masuk, lalu buka tautan undangan ini lagi untuk melanjutkan mengamankan akun.',
        };
      case 'closed':
        return { kind: 'error', message: BETA_CLOSED };
      case 'invite_invalid':
        return { kind: 'error', message: BETA_INVALID };
    }
  }
  if (token === '') {
    const email = text(form, 'email');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()))
      return {
        kind: 'error',
        field: 'email',
        message: 'Email belum lengkap, contoh: nama@email.com.',
      };
    const r = await service.signUpOwner(headers, name, email, password);
    if (r.kind === 'weak') return { kind: 'error', field: 'password', message: WEAK[r.reason] };
    if (r.kind === 'throttled') return throttled(r.seconds);
    return {
      kind: 'done',
      message: `Kalau ${email.trim()} boleh membuat akun di sini, tautan konfirmasi sudah dikirim ke email itu. Buka tautannya, lalu masuk.`,
    };
  }
  const { result, setCookie } = await service.signUpInvitee(headers, token, name, password);
  await applySetCookie(setCookie);
  if (result.kind === 'ok') redirect('/amankan');
  switch (result.kind) {
    case 'weak':
      return { kind: 'error', field: 'password', message: WEAK[result.reason] };
    case 'account_exists':
      return {
        kind: 'error',
        message:
          'Akun untuk email ini sudah dibuat. Masuk, lalu buka tautan undangan ini lagi untuk melanjutkan mengamankan akun.',
      };
    case 'invite_invalid':
      return {
        kind: 'error',
        message: 'Undangan ini tidak berlaku lagi. Minta pengundang mengirim undangan baru.',
      };
  }
}

const BETA_CLOSED =
  'Pendaftaran sedang ditutup. Undanganmu tetap tersimpan; coba lagi nanti dengan tautan yang sama.';
const BETA_INVALID = 'Undangan ini tidak berlaku lagi. Minta undangan baru.';

/** Seperti resumeInvitationAction untuk undangan beta. */
export async function resumeBetaAction(form: FormData): Promise<void> {
  const headers = await requestHeaders();
  const service = authService();
  if (!(await service.allowed('rl-undangan', headers, 20, 10 * 60)))
    redirect('/gabung?status=terlalu-sering');
  const r = await service.resumeBeta(headers, text(form, 't'));
  if (r === 'ok') redirect('/amankan');
  redirect((r === 'invite_invalid' ? '/gabung' : '/masuk') as Route);
}

/** JB-01: akun undangan yang setengah jadi mengikat diri ke tautan undangan terbaru. */
export async function resumeInvitationAction(form: FormData): Promise<void> {
  const headers = await requestHeaders();
  const service = authService();
  if (!(await service.allowed('rl-undangan', headers, 20, 10 * 60)))
    redirect('/terima-undangan?status=terlalu-sering');
  const token = text(form, 'token');
  const r = await service.resumeInvitation(headers, token);
  if (r === 'ok') redirect('/amankan');
  redirect((r === 'invite_invalid' ? '/terima-undangan' : '/masuk') as Route);
}

export async function declineInvitationAction(form: FormData): Promise<void> {
  const headers = await requestHeaders();
  const service = authService();
  if (!(await service.allowed('rl-undangan', headers, 20, 10 * 60)))
    redirect('/terima-undangan?status=terlalu-sering');
  const ok = await service.declineInvitation(headers, text(form, 'token'));
  redirect((ok ? '/terima-undangan?status=ditolak' : '/terima-undangan') as Route);
}

export async function verifyEmailAction(form: FormData): Promise<void> {
  const ok = await authService().verifyEmail(text(form, 'token'));
  redirect((ok ? '/masuk?status=terverifikasi' : '/verifikasi-email?status=gagal') as Route);
}

// ===== Lupa kata sandi =====

export async function requestResetAction(_: FormState, form: FormData): Promise<FormState> {
  const email = text(form, 'email').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    return {
      kind: 'error',
      field: 'email',
      message: 'Email belum lengkap, contoh: nama@email.com.',
    };
  const r = await authService().requestPasswordReset(await requestHeaders(), email);
  if (r.kind === 'throttled') return throttled(r.seconds);
  return {
    kind: 'done',
    message: `Kalau ${email} terdaftar, tautan untuk mengganti kata sandi sudah dikirim. Tautan berlaku 30 menit.`,
  };
}

export async function resetPasswordAction(_: FormState, form: FormData): Promise<FormState> {
  const password = text(form, 'password');
  if (password.length < 12) return { kind: 'error', field: 'password', message: WEAK.too_short };
  const r = await authService().resetPassword(text(form, 'token'), password);
  if (r.kind === 'ok') redirect('/masuk?status=sandi-diganti');
  if (r.kind === 'weak') return { kind: 'error', field: 'password', message: WEAK[r.reason] };
  return {
    kind: 'error',
    message: 'Tautan ini tidak berlaku lagi. Minta tautan baru dari halaman Lupa kata sandi.',
  };
}

/** Pengaturan: ganti kata sandi saat sudah masuk. Sesi lain dicabut; sesi ini tetap. */
export async function changePasswordAction(_: FormState, form: FormData): Promise<FormState> {
  await requireUser('full');
  const current = text(form, 'current');
  const next = text(form, 'password');
  if (current === '')
    return { kind: 'error', field: 'current', message: 'Isi kata sandi saat ini.' };
  if (next.length < 12) return { kind: 'error', field: 'password', message: WEAK.too_short };
  if (next === current)
    return {
      kind: 'error',
      field: 'password',
      message: 'Kata sandi baru harus berbeda dari yang sekarang.',
    };
  const r = await authService().changePassword(await requestHeaders(), current, next);
  if (r.kind === 'throttled') return throttled(r.seconds);
  if (r.kind === 'wrong_password')
    return { kind: 'error', field: 'current', message: 'Kata sandi saat ini salah.' };
  if (r.kind === 'weak') return { kind: 'error', field: 'password', message: WEAK[r.reason] };
  if (r.kind === 'denied') redirect('/masuk');
  return {
    kind: 'done',
    message: 'Kata sandi diganti. Perangkat lain keluar dan nomor WhatsApp perlu dihubungkan lagi.',
  };
}

// ===== Keamanan akun (Pengaturan, CY-01) =====

export type SecurityResult =
  | { kind: 'ok' | 'invalid' | 'reauth' | 'last_factor' | 'failed' | 'no_factor' }
  | { kind: 'throttled'; message: string };

function secResult(r: { kind: string; seconds?: number }): SecurityResult {
  if (r.kind === 'throttled')
    return {
      kind: 'throttled',
      message: `Terlalu banyak percobaan. Coba lagi dalam ${waitText(r.seconds ?? 60)}.`,
    };
  if (r.kind === 'denied') redirect('/masuk');
  if (r.kind === 'not_found') return { kind: 'failed' };
  if (
    r.kind === 'ok' ||
    r.kind === 'invalid' ||
    r.kind === 'reauth' ||
    r.kind === 'last_factor' ||
    r.kind === 'no_factor'
  )
    return { kind: r.kind };
  return { kind: 'failed' };
}

export async function reauthTotpAction(code: string): Promise<SecurityResult> {
  await requireUser('full');
  return secResult(await authService().reauthTotp(await requestHeaders(), code));
}

export async function reauthPasskeyAction(
  response: AuthenticationResponseJSON,
): Promise<SecurityResult> {
  await requireUser('full');
  return secResult(await authService().reauthPasskey(await requestHeaders(), response));
}

export async function removePasskeyAction(id: string): Promise<SecurityResult> {
  await requireUser('full');
  return secResult(await authService().removePasskey(await requestHeaders(), id));
}

export async function removeAuthenticatorAction(): Promise<SecurityResult> {
  await requireUser('full');
  return secResult(await authService().removeAuthenticator(await requestHeaders()));
}

export async function regenerateRecoveryCodesAction(): Promise<
  { kind: 'ok'; codes: string[] } | { kind: 'reauth' }
> {
  await requireUser('full');
  const r = await authService().regenerateRecoveryCodes(await requestHeaders());
  if (r.kind === 'ok') return r;
  if (r.kind === 'denied') redirect('/masuk');
  return { kind: 'reauth' };
}

export async function signOutOtherDevicesAction(): Promise<SecurityResult> {
  await requireUser('full');
  return secResult(await authService().signOutOtherDevices(await requestHeaders()));
}

export async function addPasskeyOptionsAction(): Promise<
  { kind: 'ok'; options: unknown } | { kind: 'reauth' }
> {
  await requireUser('full');
  const r = await authService().addPasskeyOptions(await requestHeaders());
  if (r.kind === 'ok') {
    await applySetCookie(r.setCookie);
    return { kind: 'ok', options: r.options };
  }
  if (r.kind === 'denied') redirect('/masuk');
  return { kind: 'reauth' };
}

export async function addPasskeyAction(
  response: RegistrationResponseJSON,
): Promise<SecurityResult> {
  await requireUser('full');
  return secResult(await authService().addPasskey(await requestHeaders(), response));
}

export type TotpSettingsBegin =
  | { kind: 'scan'; secret: string; qrPath: string; qrSize: number }
  | { kind: 'error'; field?: string; message: string }
  | { kind: 'reauth' };

/** Pengaturan: mulai memasang autentikator (kata sandi lagi, lalu QR). Butuh konfirmasi ulang < 10 menit. */
export async function totpBeginSettingsAction(password: string): Promise<TotpSettingsBegin> {
  await requireUser('full');
  if (password === '') return { kind: 'error', field: 'password', message: 'Isi kata sandi kamu.' };
  const r = await authService().totpBeginSettings(await requestHeaders(), password);
  if (r.kind === 'denied') redirect('/masuk');
  if (r.kind === 'reauth') return { kind: 'reauth' };
  if (r.kind === 'wrong_password')
    return { kind: 'error', field: 'password', message: 'Kata sandi salah.' };
  if (r.kind === 'throttled')
    return {
      kind: 'error',
      message: `Terlalu banyak percobaan. Coba lagi dalam ${waitText(r.seconds)}.`,
    };
  if (r.kind !== 'ok') return { kind: 'error', message: TOTP_ALREADY };
  const qr = qrPath(r.uri);
  return { kind: 'scan', secret: r.secret, qrPath: qr.path, qrSize: qr.size };
}

/** Pengaturan: kode 6 angka terakhir. Sesi tetap masuk (cookie sesi baru dipasang di sini). */
export async function totpConfirmSettingsAction(code: string): Promise<SecurityResult> {
  await requireUser('full');
  const digits = code.replace(/\D/g, '');
  if (digits.length !== 6) return { kind: 'invalid' };
  const { result, setCookie } = await authService().totpConfirmSettings(
    await requestHeaders(),
    digits,
  );
  await applySetCookie(setCookie);
  return secResult(result);
}

/** Sesudah pulih: hapus cara masuk lama yang dipilih (tidak ada yang dicentang sendiri). */
export async function removeOldFactorsAction(
  passkeyIds: string[],
  totp: boolean,
): Promise<SecurityResult> {
  await requireUser('securing');
  return secResult(await authService().removeOldFactors(await requestHeaders(), passkeyIds, totp));
}

/** Pengaturan: hapus akun. Kata sandi dan frasa HAPUS diminta; sesi dicabut dan akun masuk masa tenggang. */
export async function deleteAccountAction(_: FormState, form: FormData): Promise<FormState> {
  await requireUser('full');
  const password = text(form, 'password');
  if (password === '') return { kind: 'error', field: 'password', message: 'Isi kata sandi kamu.' };
  if (text(form, 'confirm').trim().toUpperCase() !== 'HAPUS')
    return { kind: 'error', field: 'confirm', message: 'Ketik HAPUS untuk melanjutkan.' };
  const r = await authService().requestAccountDeletion(await requestHeaders(), password);
  if (r.kind === 'throttled') return throttled(r.seconds);
  if (r.kind === 'wrong_password')
    return { kind: 'error', field: 'password', message: 'Kata sandi salah.' };
  if (r.kind === 'owner')
    return { kind: 'error', message: 'Akun pemilik tidak bisa dihapus dari aplikasi.' };
  if (r.kind !== 'ok') redirect('/masuk');
  await applySetCookie(r.setCookie);
  redirect('/masuk?status=keluar');
}

// ===== Amankan =====

export type TotpSetupState =
  FormState | { kind: 'scan'; secret: string; qrPath: string; qrSize: number };

/** Jalur SVG modul gelap QR (dirender sebagai satu <path>, tanpa HTML mentah). */
function qrPath(uri: string): { path: string; size: number } {
  const qr = encode(uri, { ecc: 'M', border: 2 });
  let path = '';
  qr.data.forEach((row, y) => {
    row.forEach((dark, x) => {
      if (dark) path += `M${String(x)} ${String(y)}h1v1h-1z`;
    });
  });
  return { path, size: qr.size };
}

export async function totpBeginAction(_: TotpSetupState, form: FormData): Promise<TotpSetupState> {
  await requireUser('securing');
  const r = await authService().totpBegin(await requestHeaders(), text(form, 'password'));
  if (r.kind === 'wrong_password')
    return { kind: 'error', field: 'password', message: 'Kata sandi salah.' };
  if (r.kind === 'throttled') return throttled(r.seconds);
  // Sisa selain 'ok' hanya 'already': akun sudah punya autentikator dan yang lama tidak diganti.
  if (r.kind !== 'ok') return { kind: 'error', message: TOTP_ALREADY };
  const qr = qrPath(r.uri);
  return { kind: 'scan', secret: r.secret, qrPath: qr.path, qrSize: qr.size };
}

export async function totpConfirmAction(_: FormState, form: FormData): Promise<FormState> {
  await requireUser('securing');
  const code = text(form, 'code').replace(/\D/g, '');
  if (code.length !== 6) return { kind: 'error', message: 'Kode terdiri dari 6 angka.' };
  const { result, setCookie } = await authService().totpConfirm(await requestHeaders(), code);
  await applySetCookie(setCookie);
  if (result.kind === 'ok') redirect('/amankan');
  if (result.kind === 'throttled') return throttled(result.seconds);
  return {
    kind: 'error',
    message: 'Kode salah. Pastikan jam HP tepat, lalu ketik kode terbaru.',
  };
}

export async function passkeyRegisterOptionsAction(): Promise<
  { kind: 'ok'; options: unknown } | { kind: 'stale' }
> {
  await requireUser('securing');
  const r = await authService().passkeyRegistrationOptions(await requestHeaders());
  if ('stale' in r) return { kind: 'stale' };
  await applySetCookie(r.setCookie);
  return { kind: 'ok', options: r.options };
}

export async function passkeyRegisterAction(response: RegistrationResponseJSON): Promise<boolean> {
  await requireUser('securing');
  return authService().passkeyRegister(await requestHeaders(), response);
}

export async function recoveryCodesAction(): Promise<string[]> {
  await requireUser('securing');
  return authService().createRecoveryCodes(await requestHeaders());
}

const FINISH_ERROR: Record<string, string> = {
  no_factor: 'Daftarkan passkey atau aplikasi autentikator dulu.',
  no_recovery_codes: 'Buat kode pemulihan dulu.',
  email_unverified: 'Konfirmasi email dulu lewat tautan yang kami kirim.',
  invite_invalid:
    'Undangan ini sudah dicabut atau lewat 72 jam. Minta pengundang mengirim undangan baru.',
  user_limit: 'Ruang Bersama sudah berisi dua orang.',
  seats_unavailable:
    'Tempat untuk pasangan belum tersedia. Pilih Sendiri; kamu bisa mengundang pasangan nanti.',
  signup_closed: BETA_CLOSED,
  not_allowed: 'Akun ini belum bisa diselesaikan. Masuk lagi lalu coba sekali lagi.',
};

export async function finishSecuringAction(_: FormState, form: FormData): Promise<FormState> {
  await requireUser('securing');
  if (text(form, 'saved') !== 'ya')
    return { kind: 'error', field: 'saved', message: 'Centang dulu setelah kode tersimpan.' };
  // Pilihan rumah tangga (hanya dikirim untuk undangan beta): tanggal gajian kosong = bulan kalender.
  const paydayRaw = text(form, 'payday');
  const payday = /^\d{1,2}$/.test(paydayRaw) ? Number(paydayRaw) : null;
  const seatsRaw = text(form, 'seats');
  const choice: HouseholdChoice | undefined =
    seatsRaw === '1' || seatsRaw === '2' ? { payday, seats: seatsRaw === '2' ? 2 : 1 } : undefined;
  const { result, setCookie } = await authService().finishSecuring(await requestHeaders(), choice);
  await applySetCookie(setCookie);
  if (result.kind === 'ok') redirect('/pribadi/beranda' as Route);
  return {
    kind: 'error',
    message: FINISH_ERROR[result.kind] ?? FINISH_ERROR.not_allowed ?? '',
  };
}

export async function resendVerificationAction(): Promise<FormState> {
  const state = await requireUser('securing');
  const service = authService();
  if (!(await service.allowed('rl-verifikasi', await requestHeaders(), 5, 60 * 60, state.userId)))
    return { kind: 'error', message: 'Tautan sudah dikirim beberapa kali. Coba lagi nanti.' };
  await service.auth.api
    .sendVerificationEmail({ body: { email: state.email } })
    .catch(() => undefined);
  return { kind: 'done', message: `Tautan baru dikirim ke ${state.email}.` };
}

// ===== Undangan (pemilik) =====

/**
 * Nama pengundang di email: nama panggilan di profil (bisa diganti pemilik), bukan `user.name`
 * Better Auth yang tersimpan saat mendaftar dan tidak ikut berubah. Profil kosong = nama pendaftaran.
 */
async function inviterName(userId: string, signupName: string): Promise<string> {
  const display = await getDisplayName({ pools: authService().pools, userId });
  return display ?? signupName;
}

export async function createInvitationAction(_: FormState, form: FormData): Promise<FormState> {
  const state = await requireUser('full');
  const r = await authService().createInvitation(
    await requestHeaders(),
    state.userId,
    await inviterName(state.userId, state.name),
    text(form, 'email'),
  );
  switch (r.kind) {
    case 'sent':
      return {
        kind: 'done',
        message: `Undangan terkirim ke ${r.email}. Berlaku 72 jam, sekali pakai.`,
      };
    case 'invalid_email':
      return {
        kind: 'error',
        field: 'email',
        message: 'Email belum lengkap, contoh: nama@email.com.',
      };
    case 'open_exists':
      return {
        kind: 'error',
        message: 'Masih ada undangan yang menunggu. Cabut atau kirim ulang.',
      };
    case 'user_limit':
      return { kind: 'error', message: 'Ruang Bersama sudah berisi dua orang.' };
    case 'rate_limited':
      return { kind: 'error', message: SEND_LIMITED };
    case 'not_owner':
      return { kind: 'error', message: 'Hanya pemilik ruang Bersama yang bisa mengundang.' };
  }
}

export async function revokeInvitationAction(form: FormData): Promise<void> {
  const state = await requireUser('full');
  await authService().revokeInvitation(await requestHeaders(), state.userId, text(form, 'id'));
  redirect('/undang?status=dicabut');
}

export async function resendInvitationAction(_: FormState, form: FormData): Promise<FormState> {
  const state = await requireUser('full');
  const r = await authService().resendInvitation(
    await requestHeaders(),
    state.userId,
    await inviterName(state.userId, state.name),
    text(form, 'id'),
    text(form, 'email'),
  );
  if (r.kind === 'sent')
    return {
      kind: 'done',
      message: `Undangan baru terkirim ke ${r.email}. Tautan lama tidak berlaku lagi.`,
    };
  if (r.kind === 'invalid_email')
    return {
      kind: 'error',
      field: 'email',
      message: 'Email belum lengkap, contoh: nama@email.com.',
    };
  if (r.kind === 'rate_limited') return { kind: 'error', message: SEND_LIMITED };
  return { kind: 'error', message: 'Undangan ini sudah tidak menunggu. Muat ulang halaman.' };
}
