import { createHash, randomBytes } from 'node:crypto';
import { isIP } from 'node:net';
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from '@simplewebauthn/browser';
import { isAPIError } from 'better-auth/api';
import { hashPassword, symmetricDecrypt } from 'better-auth/crypto';
import { isPasswordCompromised } from 'better-auth/plugins';
import { domainError, withAnon, withUser, type Pools } from '../db';
import type { ServerEnv } from '../env';
import { createAuth, inviteSignup, type Auth } from './config';
import { mails, type Mailer } from './mailer';
import { FRESH_AGE_S, sessionAccess, isAmr, type Access, type Amr } from './policy';
import { removeFactors, verifyTotpCode } from './factors';
import {
  RECOVERY_CODE_COUNT,
  DUMMY_RECOVERY_HASH,
  padRecoveryHashes,
  generateRecoveryCodes,
  hashRecoveryCode,
  normalizeRecoveryCode,
  verifyRecoveryCode,
} from './recovery-codes';
import {
  beginAttempt,
  blockedSeconds,
  clearFailures,
  delaySeconds,
  pruneThrottle,
  rateHit,
  refundAttempt,
  throttleKey,
  type ThrottleKind,
} from './throttle';
import { fullDateLabel, todayWIB } from '@dompetku/domain';
import { background } from './background';
import { QueueBusyError, recoveryQueue } from './hash-queue';
import { WAITLIST_SENDS_PER_HOUR } from './waitlist-limits';

/**
 * Lapisan auth di atas Better Auth (BSD §5, §9.3; AFD §1, §2, §6). Tidak bergantung pada Next:
 * menerima header request dan mengembalikan header `Set-Cookie` yang dipasang pemanggil, sehingga
 * dipakai Server Action dan tes integrasi yang sama.
 */

export type SetCookie = Headers | null;

export interface SessionState {
  sessionId: string;
  /** Token baris sesi (bukan nilai cookie bertanda tangan); hanya dipakai di server. */
  sessionToken: string;
  /** Faktor kuat didaftarkan oleh sesi ini sendiri (passkey di /amankan). */
  factorFromThisSession: boolean;
  sessionCreatedAt: Date;
  amr: Amr | null;
  userId: string;
  email: string;
  name: string;
  emailVerified: boolean;
  hasPasskey: boolean;
  hasTotp: boolean;
  provisioned: boolean;
  /** Masuk dengan kode pemulihan dan belum membuat kode pemulihan baru (CY-01). */
  recoveryPending: boolean;
  access: Access;
}

type Weak = 'too_short' | 'too_long' | 'compromised';

export interface SecurityOverview {
  passkeys: { id: string; name: string; createdAt: Date | null }[];
  hasTotp: boolean;
  recoveryRemaining: number;
  /** Sesi ini baru saja dikonfirmasi dengan faktor kuat (kurang dari 10 menit). */
  fresh: boolean;
}

export type ReauthResult =
  { kind: 'ok' | 'invalid' | 'denied' | 'no_factor' } | { kind: 'throttled'; seconds: number };

export interface FactorChange {
  kind: 'ok' | 'denied' | 'reauth' | 'last_factor' | 'not_found';
}

export type SignInResult =
  | { kind: 'ok'; next: 'beranda' | 'amankan' }
  | { kind: 'totp' }
  | { kind: 'invalid' }
  | { kind: 'throttled'; seconds: number };

export type TotpResult =
  | { kind: 'ok'; next: 'beranda' | 'amankan' }
  | { kind: 'invalid' }
  | { kind: 'restart' }
  | { kind: 'throttled'; seconds: number };

export type FinishResult =
  | { kind: 'ok' }
  | {
      kind:
        | 'no_factor'
        | 'no_recovery_codes'
        | 'email_unverified'
        | 'invite_invalid'
        | 'user_limit'
        | 'seats_unavailable'
        | 'signup_closed'
        | 'not_allowed';
    };

/** Isi undangan beta dari `api.beta_invite_peek` (email dan pilihan; tanpa data lain). */
export interface BetaInvite {
  email: string;
  seats: 1 | 2;
  expiresAt: string;
  signupOpen: boolean;
  pairPossible: boolean;
}

/** Pilihan rumah tangga di langkah terakhir /amankan (undangan beta). */
export interface HouseholdChoice {
  payday: number | null;
  seats: 1 | 2;
}

export interface SignupOverview {
  mode: 'tutup' | 'undangan';
  maxAccounts: number;
  used: number;
  reserved: number;
  available: number;
}

export interface BetaInviteRow {
  id: string;
  email: string;
  seats: 1 | 2;
  source: string;
  status: 'open' | 'used' | 'revoked' | 'expired';
  createdAt: Date;
  expiresAt: Date;
  usedAt: Date | null;
}

export interface WaitlistRow {
  email: string;
  seats: 1 | 2;
  confirmedAt: Date;
  status: 'ready' | 'registered' | 'invited';
}

export interface WaitlistView {
  rows: WaitlistRow[];
  total: number;
  free: number;
  mode: 'tutup' | 'undangan';
}

/** Hasil kirim undangan untuk satu orang dari daftar tunggu; tiap orang berdiri sendiri. */
export type WaitlistOutcome =
  | 'sent'
  | 'email_failed'
  | 'rate_limited'
  | 'user_limit'
  | 'invite_open'
  | 'email_registered'
  | 'not_on_waitlist'
  | 'invalid_email'
  | 'not_found';

export interface WaitlistResult {
  email: string;
  outcome: WaitlistOutcome;
  /** Ada bila undangan sudah dibuat di DB (terkirim atau email gagal): dipakai "Kirim ulang". */
  inviteId?: string;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest();

/** Token baris sesi dari Set-Cookie `*.session_token` (nilai bertanda tangan `token.tanda`). */
export function sessionTokenFromSetCookie(headers: Headers | null): string | null {
  for (const line of headers?.getSetCookie() ?? []) {
    const m = /^[^=]*\.session_token=([^;]+)/.exec(line);
    const value = m?.[1] ? decodeURIComponent(m[1]) : '';
    const token = value.split('.')[0] ?? '';
    if (token !== '') return token;
  }
  return null;
}

/** Penanda di auth.verification: sesi ini sendiri yang mendaftarkan passkey. */
export function factorKey(sessionId: string): string {
  return `faktor-sesi:${sessionId}`;
}

/**
 * Penanda di auth.verification: akun ini masuk dengan kode pemulihan dan wajib membuat kode baru
 * sebelum sesi mana pun (juga yang ber-faktor kuat baru) boleh membuka data. Nilainya foto faktor
 * lama saat pemulihan, supaya hanya yang lama yang boleh ditawarkan untuk dihapus.
 */
export function recoveryKey(userId: string): string {
  return `pulih:${userId}`;
}

export function inviteTokenHash(token: string): Buffer {
  return sha256(token.trim());
}

export function newInviteToken(): string {
  return randomBytes(32).toString('base64url');
}

/**
 * IP klien dari X-Forwarded-For (TRD §3.4): edge menimpa header dengan IP koneksi, jadi nilai
 * pertama = IP edge. Hop berikutnya (gw, server Next) diabaikan. Bukan IP valid = null.
 */
export function clientIp(headers: Headers): string | null {
  const raw = headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? '';
  return isIP(raw) === 0 ? null : raw;
}

function apiCode(e: unknown): string | null {
  if (!isAPIError(e)) return null;
  const body = e.body as { code?: unknown } | undefined;
  return typeof body?.code === 'string' ? body.code : null;
}

function weakPassword(e: unknown): Weak | null {
  const code = apiCode(e);
  if (code === 'PASSWORD_TOO_SHORT') return 'too_short';
  if (code === 'PASSWORD_TOO_LONG') return 'too_long';
  if (code === 'PASSWORD_COMPROMISED') return 'compromised';
  return null;
}

export class AuthService {
  readonly auth: Auth;

  constructor(
    readonly env: ServerEnv,
    readonly pools: Pools,
    readonly mailer: Mailer,
  ) {
    this.auth = createAuth({
      env,
      pools,
      mailer,
      onPasswordReset: async (userId) => {
        // Putus dulu: audit yang gagal tidak boleh melewatkan pemutusan. Audit tetap dicatat
        // walau pemutusan gagal (galat pemutusan tetap dilempar).
        try {
          await this.unlinkWhatsApp(userId, 'password_reset');
        } finally {
          await this.audit(userId, 'password_reset_done');
        }
      },
    });
  }

  /**
   * Semua sesi dicabut (reset kata sandi, masuk dengan kode pemulihan): tautan WhatsApp ikut
   * diputus, karena sesi curian bisa saja sudah menghubungkan nomor penyerang. `api.wa_unlink`
   * hanya mengenai baris user ini dan mencatat `wa_unlinked` dengan `via` bila ada nomor.
   */
  private async unlinkWhatsApp(
    userId: string,
    via: 'password_reset' | 'session_revoked',
  ): Promise<void> {
    await withUser(this.pools.app, userId, (c) => c.query('select api.wa_unlink($1)', [via]));
  }

  /**
   * Pemutusan di jalur masuk dengan kode pemulihan: gagal tidak boleh menggagalkan masuk (kode
   * sudah hangus, galat berarti kode terbuang tanpa sesi). Log hanya kode mesin.
   */
  private async unlinkWhatsAppBestEffort(userId: string): Promise<void> {
    try {
      await this.unlinkWhatsApp(userId, 'session_revoked');
    } catch {
      console.error('[wa] unlink_failed');
    }
  }

  // ===== Audit =====

  /** audit.log: user_id dari konteks (tidak bisa dipalsukan), meta daftar tertutup (BSD §10). */
  async audit(
    userId: string | null,
    event: string,
    headers?: Headers,
    meta: Record<string, string | number> = {},
  ): Promise<void> {
    const args = [
      event,
      headers ? clientIp(headers) : null,
      headers?.get('user-agent')?.slice(0, 200) ?? null,
      JSON.stringify(meta),
    ];
    const sql = 'select audit.log($1, $2::inet, $3, null, $4::jsonb)';
    if (userId === null) await withAnon(this.pools.app, (c) => c.query(sql, args));
    else await withUser(this.pools.app, userId, (c) => c.query(sql, args));
  }

  // ===== Sesi =====

  async session(headers: Headers): Promise<{ state: SessionState | null; setCookie: SetCookie }> {
    const { headers: setCookie, response } = await this.auth.api.getSession({
      headers,
      query: { disableCookieCache: true },
      returnHeaders: true,
    });
    if (!response) return { state: null, setCookie };
    const { session, user } = response;
    const facts = await this.userFacts(user.id);
    const amr = isAmr(session.amr) ? session.amr : null;
    const { rows } = await this.pools.auth.query<{ ok: boolean }>(
      `select exists (select 1 from auth.verification
                       where identifier = $1 and "expiresAt" > now()) as ok`,
      [factorKey(session.id)],
    );
    const factorFromThisSession = rows[0]?.ok === true;
    const access = sessionAccess({
      amr,
      createdAt: new Date(session.createdAt),
      now: new Date(),
      hasStrongFactor: facts.hasPasskey || facts.hasTotp,
      factorFromThisSession,
      provisioned: facts.provisioned,
      recoveryPending: facts.recoveryPending,
    });
    if (access.kind === 'denied' && access.reason === 'expired') {
      await this.pools.auth.query('delete from auth.session where id = $1', [session.id]);
      return { state: null, setCookie };
    }
    return {
      setCookie,
      state: {
        sessionId: session.id,
        sessionToken: session.token,
        factorFromThisSession,
        sessionCreatedAt: new Date(session.createdAt),
        amr,
        userId: user.id,
        email: user.email,
        name: user.name,
        emailVerified: user.emailVerified,
        ...facts,
        access,
      },
    };
  }

  private async userFacts(userId: string): Promise<{
    hasPasskey: boolean;
    hasTotp: boolean;
    provisioned: boolean;
    recoveryPending: boolean;
  }> {
    const { rows } = await this.pools.auth.query<{ passkey: boolean; totp: boolean }>(
      `select exists (select 1 from auth.passkey where "userId" = $1) as passkey,
              exists (select 1 from auth."twoFactor" where "userId" = $1 and verified is not false)
                and coalesce((select "twoFactorEnabled" from auth."user" where id = $1), false) as totp`,
      [userId],
    );
    const provisioned = await withUser(this.pools.app, userId, async (c) => {
      const r = await c.query<{ ok: boolean }>(
        'select exists (select 1 from app.profiles where user_id = $1) as ok',
        [userId],
      );
      return r.rows[0]?.ok === true;
    });
    const pending = await this.pools.auth.query<{ ok: boolean }>(
      `select exists (select 1 from auth.verification
                       where identifier = $1 and "expiresAt" > now()) as ok`,
      [recoveryKey(userId)],
    );
    return {
      hasPasskey: rows[0]?.passkey === true,
      hasTotp: rows[0]?.totp === true,
      provisioned,
      recoveryPending: pending.rows[0]?.ok === true,
    };
  }

  async signOut(headers: Headers): Promise<SetCookie> {
    const state = (await this.session(headers)).state;
    const { headers: setCookie } = await this.auth.api.signOut({ headers, returnHeaders: true });
    if (state) await this.audit(state.userId, 'logout', headers);
    return setCookie;
  }

  // ===== Jeda gagal =====

  private keys(kind: ThrottleKind, headers: Headers, account: string | null): Buffer[] {
    const keys: Buffer[] = [];
    const ip = clientIp(headers);
    if (ip) keys.push(throttleKey(kind, 'ip', ip));
    if (account) keys.push(throttleKey(kind, 'akun', account));
    return keys;
  }

  /** Hasil gagal untuk percobaan yang sudah dicatat beginAttempt: jeda bila ambang tercapai. */
  private failed(failures: number): { kind: 'invalid' } | { kind: 'throttled'; seconds: number } {
    const delay = delaySeconds(failures);
    return delay > 0 ? { kind: 'throttled', seconds: delay } : { kind: 'invalid' };
  }

  private async succeeded(keys: Buffer[]): Promise<void> {
    await clearFailures(this.pools.auth, keys);
    if (Math.random() < 0.05) await pruneThrottle(this.pools.auth);
  }

  /** Batas laju per IP untuk aksi tanpa kredensial. Tanpa IP (bukan lewat edge) = tidak dibatasi. */
  async allowed(
    kind: 'rl-undangan' | 'rl-passkey' | 'rl-verifikasi',
    headers: Headers,
    limit: number,
    windowSeconds: number,
    account?: string,
  ): Promise<boolean> {
    for (const key of this.keys(kind, headers, account ?? null))
      if (!(await rateHit(this.pools.auth, key, limit, windowSeconds))) return false;
    return true;
  }

  private async userIdByEmail(email: string): Promise<{ id: string; email: string } | null> {
    const { rows } = await this.pools.auth.query<{ id: string; email: string }>(
      'select id, email from auth."user" where email = $1',
      [email.trim().toLowerCase()],
    );
    return rows[0] ?? null;
  }

  // ===== Masuk =====

  async signInPassword(
    headers: Headers,
    email: string,
    password: string,
  ): Promise<{ result: SignInResult; setCookie: SetCookie }> {
    const normalized = email.trim().toLowerCase();
    const keys = this.keys('password', headers, normalized);
    const attempt = await beginAttempt(this.pools.auth, keys);
    if (attempt.kind === 'blocked')
      return { result: { kind: 'throttled', seconds: attempt.seconds }, setCookie: null };
    const fail = async () => {
      await this.audit(null, 'login_failed', headers, { method: 'password' });
      // Email pemberitahuan saat jeda 1 jam pertama (TRD §3.4), hanya ke akun yang ada.
      if (attempt.failures === 20) {
        const user = await this.userIdByEmail(normalized);
        if (user) background(this.mailer.send(mails.passwordPaused(user.email)));
      }
      return { result: this.failed(attempt.failures), setCookie: null };
    };
    let res;
    try {
      res = await this.auth.api.signInEmail({
        body: { email: normalized, password, rememberMe: true },
        headers,
        returnHeaders: true,
      });
    } catch (e) {
      if (!isAPIError(e)) throw e;
      return fail();
    }
    if ('twoFactorRedirect' in res.response) {
      // Baru langkah pertama: hanya hitungan akun yang dihapus. Hitungan IP tetap sampai masuk
      // penuh (verifyTotpSignIn), agar satu akun ber-TOTP yang kata sandinya diketahui tidak
      // bisa dipakai untuk mereset jeda IP saat menebak kata sandi akun lain.
      await this.succeeded([throttleKey('password', 'akun', normalized)]);
      return { result: { kind: 'totp' }, setCookie: res.headers };
    }
    const userId = res.response.user.id;
    const facts = await this.userFacts(userId);
    if (facts.hasPasskey || facts.hasTotp) {
      // Akun berpasskey: kata sandi saja tidak membuka apa pun. Sesi dibuang dan responsnya sama
      // dengan kata sandi salah (tidak mengonfirmasi kata sandi); layar Masuk selalu menunjuk
      // passkey untuk akun berpasskey. Hitungan percobaan tidak dihapus.
      await this.pools.auth.query('delete from auth.session where token = $1', [
        res.response.token,
      ]);
      return fail();
    }
    await this.succeeded(keys);
    await this.audit(userId, 'login_success', headers, { amr: 'password' });
    return { result: { kind: 'ok', next: 'amankan' }, setCookie: res.headers };
  }

  /** Langkah kedua masuk: kode TOTP (cookie tantangan dari signInPassword). */
  async verifyTotpSignIn(
    headers: Headers,
    code: string,
  ): Promise<{ result: TotpResult; setCookie: SetCookie }> {
    const keys = this.keys('totp', headers, null);
    const attempt = await beginAttempt(this.pools.auth, keys);
    if (attempt.kind === 'blocked')
      return { result: { kind: 'throttled', seconds: attempt.seconds }, setCookie: null };
    try {
      const res = await this.auth.api.verifyTOTP({
        body: { code: code.replace(/\D/g, ''), trustDevice: false },
        headers,
        returnHeaders: true,
      });
      const userId = res.response.user.id;
      // Masuk penuh: hitungan IP kata sandi yang ditahan di signInPassword ikut dihapus.
      await this.succeeded([...keys, ...this.keys('password', headers, null)]);
      await this.audit(userId, 'login_success', headers, { amr: 'password+totp' });
      const facts = await this.userFacts(userId);
      return {
        result: {
          kind: 'ok',
          next: facts.provisioned && !facts.recoveryPending ? 'beranda' : 'amankan',
        },
        setCookie: res.headers,
      };
    } catch (e) {
      const code = apiCode(e);
      if (code === 'INVALID_CODE') {
        await this.audit(null, 'login_failed', headers, { method: 'totp' });
        return { result: this.failed(attempt.failures), setCookie: null };
      }
      if (code === 'ACCOUNT_TEMPORARILY_LOCKED')
        return { result: { kind: 'throttled', seconds: 15 * 60 }, setCookie: null };
      if (isAPIError(e)) return { result: { kind: 'restart' }, setCookie: null };
      throw e;
    }
  }

  async passkeyAuthenticationOptions(
    headers: Headers,
  ): Promise<{ options: unknown; setCookie: SetCookie } | null> {
    if (!(await this.allowed('rl-passkey', headers, 30, 10 * 60))) return null;
    const res = await this.auth.api.generatePasskeyAuthenticationOptions({
      headers,
      returnHeaders: true,
    });
    return { options: res.response, setCookie: res.headers };
  }

  async passkeySignIn(
    headers: Headers,
    response: AuthenticationResponseJSON,
  ): Promise<{
    result:
      | { kind: 'ok'; next: 'beranda' | 'amankan' }
      | { kind: 'failed' }
      | { kind: 'throttled'; seconds: number };
    setCookie: SetCookie;
  }> {
    // Hanya yang GAGAL dihitung, per IP (kredensial yang salah tidak punya akun yang bisa
    // dikunci): banyak pengguna seluler berbagi satu IP, jadi masuk yang berhasil tidak memakan
    // jatah. Permintaan yang ditolak jeda tidak diperiksa dan tidak menulis audit.
    const keys = this.keys('passkey-gagal', headers, null);
    const wait = await blockedSeconds(this.pools.auth, keys);
    if (wait > 0) return { result: { kind: 'throttled', seconds: wait }, setCookie: null };
    try {
      const res = await this.auth.api.verifyPasskeyAuthentication({
        body: { response },
        headers,
        returnHeaders: true,
      });
      const userId = res.response.user.id;
      await this.audit(userId, 'login_success', headers, { amr: 'passkey' });
      const facts = await this.userFacts(userId);
      return {
        result: {
          kind: 'ok',
          next: facts.provisioned && !facts.recoveryPending ? 'beranda' : 'amankan',
        },
        setCookie: res.headers,
      };
    } catch (e) {
      if (!isAPIError(e)) throw e;
      const attempt = await beginAttempt(this.pools.auth, keys);
      await this.audit(null, 'login_failed', headers, { method: 'passkey' });
      if (attempt.kind === 'blocked')
        return { result: { kind: 'throttled', seconds: attempt.seconds }, setCookie: null };
      const next = this.failed(attempt.failures);
      return { result: next.kind === 'throttled' ? next : { kind: 'failed' }, setCookie: null };
    }
  }

  /**
   * Masuk dengan kode pemulihan (BSD §5): kode hangus, semua sesi lain dicabut, sesi `recovery`
   * hanya membuka /amankan, audit `recovery_code_used`, email pemberitahuan.
   * Selalu tepat RECOVERY_CODE_COUNT verifikasi argon2 (sisa diisi hash pengganti), tanpa berhenti
   * di kecocokan pertama: waktu respons tidak membedakan email terdaftar atau sisa kode.
   */
  async recoverySignIn(
    headers: Headers,
    email: string,
    code: string,
  ): Promise<{
    result:
      | { kind: 'ok' }
      | { kind: 'invalid' }
      | { kind: 'busy' }
      | { kind: 'throttled'; seconds: number };
    setCookie: SetCookie;
  }> {
    const normalized = email.trim().toLowerCase();
    const keys = this.keys('recovery', headers, normalized);
    const attempt = await beginAttempt(this.pools.auth, keys);
    if (attempt.kind === 'blocked')
      return { result: { kind: 'throttled', seconds: attempt.seconds }, setCookie: null };
    const user = await this.userIdByEmail(normalized);
    const { rows } = user
      ? await this.pools.auth.query<{ code_hash: string }>(
          `select code_hash from auth.recovery_codes where user_id = $1 and used_at is null
            limit ${String(RECOVERY_CODE_COUNT)}`,
          [user.id],
        )
      : { rows: [] };
    const hashes = padRecoveryHashes(rows.map((r) => r.code_hash));
    const candidate = normalizeRecoveryCode(code) ?? '0000000000';
    const hits: string[] = [];
    try {
      // Sepuluh argon2 per percobaan: lewat antrean pendek dengan batas tunggu, supaya banjir
      // percobaan tidak menghabiskan CPU, dan tidak menutup jalur ini untuk orang lain.
      await recoveryQueue.run(async () => {
        for (const hash of hashes) {
          const ok = await verifyRecoveryCode(candidate, hash);
          if (ok && hits.length === 0 && hash !== DUMMY_RECOVERY_HASH) hits.push(hash);
        }
      });
    } catch (e) {
      if (!(e instanceof QueueBusyError)) throw e;
      // Tidak pernah diperiksa: bukan kegagalan pemakai, hitungannya dikembalikan dan tanpa audit.
      await refundAttempt(this.pools.auth, keys);
      return { result: { kind: 'busy' }, setCookie: null };
    }
    const matched = hits[0];
    if (!user || matched === undefined || normalizeRecoveryCode(code) === null) {
      await this.audit(null, 'login_failed', headers, { method: 'recovery' });
      return { result: this.failed(attempt.failures), setCookie: null };
    }
    const consumed = await this.pools.auth.query(
      `update auth.recovery_codes set used_at = now()
        where user_id = $1 and code_hash = $2 and used_at is null`,
      [user.id, matched],
    );
    if (consumed.rowCount !== 1) return { result: { kind: 'invalid' }, setCookie: null };
    // Putus WhatsApp sebelum sesi dibuat, lalu sekali lagi sesudah recoverySignIn menghapus sesi
    // lama: sesi curian yang masih hidup di antara keduanya bisa membuat kode hubung baru.
    await this.unlinkWhatsAppBestEffort(user.id);
    await this.succeeded(keys);
    const res = await this.auth.api.recoverySignIn({
      body: { userId: user.id },
      headers,
      returnHeaders: true,
    });
    await this.unlinkWhatsAppBestEffort(user.id);
    await this.markRecoveryPending(user.id);
    await this.audit(user.id, 'recovery_code_used', headers);
    await this.audit(user.id, 'session_revoked', headers, { reason: 'recovery' });
    background(this.mailer.send(mails.recoveryCodeUsed(user.email)));
    return { result: { kind: 'ok' }, setCookie: res.headers };
  }

  // ===== Daftar =====

  /**
   * Akun pertama (keputusan pemilik #5): hanya email `app.settings.owner_email`, dan hanya
   * sebelum rumah tangga ada (trigger user_admission). Respons selalu "periksa email", apa pun
   * hasilnya; tidak ada sesi yang dibuat. Sesi pertama lahir di /masuk setelah email dikonfirmasi.
   * Email lain menjalankan cek yang sama (panjang, HIBP bila aktif, hash kata sandi) dan email
   * dikirim di latar, agar isi dan waktu respons tidak membocorkan owner_email.
   */
  async signUpOwner(
    headers: Headers,
    name: string,
    email: string,
    password: string,
  ): Promise<
    | { kind: 'check_email' }
    | { kind: 'weak'; reason: Weak }
    | { kind: 'throttled'; seconds: number }
  > {
    const normalized = email.trim().toLowerCase();
    const keys = this.keys('signup', headers, null);
    const attempt = await beginAttempt(this.pools.auth, keys);
    if (attempt.kind === 'blocked') return { kind: 'throttled', seconds: attempt.seconds };
    const owner = await withAnon(this.pools.app, async (c) => {
      const r = await c.query<{ value: string }>(
        "select lower(btrim(value)) as value from app.settings where key = 'owner_email'",
      );
      return r.rows[0]?.value ?? null;
    });
    if (owner === null || owner !== normalized) {
      // Meniru signUpEmail jalur pemilik: batas panjang, cek HIBP (bila aktif), lalu hash.
      // Respons dan waktunya sama, jadi tidak membocorkan owner_email. Hash langsung dari
      // better-auth/crypto: hash di $context dibungkus plugin HIBP yang butuh konteks endpoint.
      if (password.length < 12) return { kind: 'weak', reason: 'too_short' };
      if (password.length > 128) return { kind: 'weak', reason: 'too_long' };
      if (this.env.checkPwnedPasswords) {
        try {
          if (await isPasswordCompromised(password)) return { kind: 'weak', reason: 'compromised' };
        } catch (e) {
          // Sama dengan jalur pemilik saat HIBP gagal: signUpEmail gagal, respons seragam.
          if (!isAPIError(e)) throw e;
          return { kind: 'check_email' };
        }
      }
      await hashPassword(password);
      return { kind: 'check_email' };
    }
    try {
      const res = await this.auth.api.signUpEmail({
        body: { name: name.trim(), email: normalized, password, rememberMe: true },
        headers,
      });
      await this.pools.auth.query('delete from auth.session where "userId" = $1', [res.user.id]);
      await this.auth.api.sendVerificationEmail({ body: { email: normalized } });
    } catch (e) {
      const weak = weakPassword(e);
      if (weak) return { kind: 'weak', reason: weak };
      if (!isAPIError(e)) throw e;
      // Sudah terdaftar atau ditolak trigger: tetap respons seragam. Belum terverifikasi = kirim ulang.
      const existing = await this.userIdByEmail(normalized);
      if (existing)
        await this.auth.api
          .sendVerificationEmail({ body: { email: normalized } })
          .catch(() => undefined);
    }
    return { kind: 'check_email' };
  }

  async verifyEmail(token: string): Promise<boolean> {
    try {
      await this.auth.api.verifyEmail({ query: { token } });
      return true;
    } catch (e) {
      if (isAPIError(e)) return false;
      throw e;
    }
  }

  async peekInvitation(token: string): Promise<{ email: string; expiresAt: string } | null> {
    if (token.trim() === '') return null;
    try {
      return await withAnon(this.pools.app, async (c) => {
        const r = await c.query<{ peek: { email: string; expires_at: string } }>(
          'select api.invitation_peek($1) as peek',
          [inviteTokenHash(token)],
        );
        const peek = r.rows[0]?.peek;
        return peek ? { email: peek.email, expiresAt: peek.expires_at } : null;
      });
    } catch (e) {
      if (domainError(e)) return null;
      throw e;
    }
  }

  /**
   * Akun undangan yang belum selesai diamankan (JB-01): pengundang mengirim ulang undangan, jadi
   * tautan pertama yang tersimpan di `undangan:<user>` sudah hangus. Pemilik akun itu sendiri
   * (sesi masuk, email sama dengan undangan baru, belum punya ruang) mengikat akunnya ke tautan
   * baru. Satu transaksi: hapus baris lama lalu isi baru (`identifier` tidak unik). Tidak
   * membuat akun, tidak mengubah kata sandi, tidak menyentuh faktor yang sudah terdaftar.
   */
  async resumeInvitation(
    headers: Headers,
    token: string,
  ): Promise<'ok' | 'invite_invalid' | 'not_allowed'> {
    const invite = await this.peekInvitation(token);
    if (!invite) return 'invite_invalid';
    const { state } = await this.session(headers);
    if (!state || state.provisioned || !state.emailVerified) return 'not_allowed';
    if (state.email.trim().toLowerCase() !== invite.email.trim().toLowerCase())
      return 'not_allowed';
    const client = await this.pools.auth.connect();
    try {
      await client.query('begin');
      await client.query('delete from auth.verification where identifier = $1', [
        `undangan:${state.userId}`,
      ]);
      await client.query(
        `insert into auth.verification (identifier, value, "expiresAt") values ($1, $2, $3)`,
        [`undangan:${state.userId}`, inviteTokenHash(token).toString('hex'), invite.expiresAt],
      );
      await client.query('commit');
    } catch (e) {
      await client.query('rollback');
      throw e;
    } finally {
      client.release();
    }
    return 'ok';
  }

  async declineInvitation(headers: Headers, token: string): Promise<boolean> {
    try {
      await withAnon(this.pools.app, (c) =>
        c.query('select api.decline_invitation($1)', [inviteTokenHash(token)]),
      );
      await this.audit(null, 'invitation_declined', headers);
      return true;
    } catch (e) {
      if (domainError(e)) return false;
      throw e;
    }
  }

  /**
   * Daftar dari tautan undangan (AFD §1): email dari token, `emailVerified` = true (tautan
   * membuktikan kotak masuk), sesi `password` (enrolling). Undangan baru dipakai di finishSecuring.
   */
  async signUpInvitee(
    headers: Headers,
    token: string,
    name: string,
    password: string,
  ): Promise<{
    result:
      | { kind: 'ok' }
      | { kind: 'invite_invalid' }
      | { kind: 'account_exists' }
      | { kind: 'weak'; reason: Weak };
    setCookie: SetCookie;
  }> {
    const invite = await this.peekInvitation(token);
    if (!invite) return { result: { kind: 'invite_invalid' }, setCookie: null };
    if (await this.userIdByEmail(invite.email))
      return { result: { kind: 'account_exists' }, setCookie: null };
    try {
      const res = await inviteSignup.run({ email: invite.email }, () =>
        this.auth.api.signUpEmail({
          body: { name: name.trim(), email: invite.email, password, rememberMe: true },
          headers,
          returnHeaders: true,
        }),
      );
      const userId = res.response.user.id;
      await this.pools.auth.query(
        `insert into auth.verification (identifier, value, "expiresAt")
         values ($1, $2, $3)`,
        [`undangan:${userId}`, inviteTokenHash(token).toString('hex'), invite.expiresAt],
      );
      return { result: { kind: 'ok' }, setCookie: res.headers };
    } catch (e) {
      const weak = weakPassword(e);
      if (weak) return { result: { kind: 'weak', reason: weak }, setCookie: null };
      if (isAPIError(e)) return { result: { kind: 'invite_invalid' }, setCookie: null };
      throw e;
    }
  }

  // ===== Undangan beta (pendaftaran terbatas, PR 4 #131) =====

  async peekBeta(token: string): Promise<BetaInvite | null> {
    if (token.trim() === '') return null;
    try {
      return await withAnon(this.pools.app, async (c) => {
        const r = await c.query<{
          peek: {
            email: string;
            seats: 1 | 2;
            expires_at: string;
            signup_open: boolean;
            pair_possible: boolean;
          };
        }>('select api.beta_invite_peek($1) as peek', [inviteTokenHash(token)]);
        const peek = r.rows[0]?.peek;
        return peek
          ? {
              email: peek.email,
              seats: peek.seats,
              expiresAt: peek.expires_at,
              signupOpen: peek.signup_open,
              pairPossible: peek.pair_possible,
            }
          : null;
      });
    } catch (e) {
      if (domainError(e)) return null;
      throw e;
    }
  }

  /**
   * Daftar dari tautan undangan beta: email dari token (tautan membuktikan kotak masuk, sama seperti
   * undangan pasangan), sesi `password` (enrolling). Rumah tangga baru dibuat di finishSecuring.
   * Pendaftaran tutup = tidak membuat akun dan tidak menghabiskan token.
   */
  async signUpBeta(
    headers: Headers,
    token: string,
    name: string,
    password: string,
  ): Promise<{
    result:
      | { kind: 'ok' }
      | { kind: 'invite_invalid' }
      | { kind: 'closed' }
      | { kind: 'account_exists' }
      | { kind: 'weak'; reason: Weak };
    setCookie: SetCookie;
  }> {
    const invite = await this.peekBeta(token);
    if (!invite) return { result: { kind: 'invite_invalid' }, setCookie: null };
    if (!invite.signupOpen) return { result: { kind: 'closed' }, setCookie: null };
    if (await this.userIdByEmail(invite.email))
      return { result: { kind: 'account_exists' }, setCookie: null };
    try {
      const res = await inviteSignup.run({ email: invite.email }, () =>
        this.auth.api.signUpEmail({
          body: { name: name.trim(), email: invite.email, password, rememberMe: true },
          headers,
          returnHeaders: true,
        }),
      );
      const userId = res.response.user.id;
      await this.pools.auth.query(
        `insert into auth.verification (identifier, value, "expiresAt") values ($1, $2, $3)`,
        [`gabung:${userId}`, inviteTokenHash(token).toString('hex'), invite.expiresAt],
      );
      return { result: { kind: 'ok' }, setCookie: res.headers };
    } catch (e) {
      const weak = weakPassword(e);
      if (weak) return { result: { kind: 'weak', reason: weak }, setCookie: null };
      if (isAPIError(e)) return { result: { kind: 'invite_invalid' }, setCookie: null };
      throw e;
    }
  }

  /** Undangan beta yang menunggu akun ini (langkah terakhir /amankan), atau null. */
  async pendingBeta(userId: string): Promise<BetaInvite | null> {
    const { rows } = await this.pools.auth.query<{ value: string }>(
      `select value from auth.verification where identifier = $1 and "expiresAt" > now()`,
      [`gabung:${userId}`],
    );
    const pending = rows[0]?.value ?? null;
    if (pending === null) return null;
    try {
      return await withAnon(this.pools.app, async (c) => {
        const r = await c.query<{
          peek: {
            email: string;
            seats: 1 | 2;
            expires_at: string;
            signup_open: boolean;
            pair_possible: boolean;
          };
        }>('select api.beta_invite_peek($1) as peek', [Buffer.from(pending, 'hex')]);
        const peek = r.rows[0]?.peek;
        return peek
          ? {
              email: peek.email,
              seats: peek.seats,
              expiresAt: peek.expires_at,
              signupOpen: peek.signup_open,
              pairPossible: peek.pair_possible,
            }
          : null;
      });
    } catch (e) {
      if (domainError(e)) return null;
      throw e;
    }
  }

  /** Seperti resumeInvitation: akun beta setengah jadi mengikat diri ke tautan undangan terbaru. */
  async resumeBeta(
    headers: Headers,
    token: string,
  ): Promise<'ok' | 'invite_invalid' | 'not_allowed'> {
    const invite = await this.peekBeta(token);
    if (!invite) return 'invite_invalid';
    const { state } = await this.session(headers);
    if (!state || state.provisioned || !state.emailVerified) return 'not_allowed';
    if (state.email.trim().toLowerCase() !== invite.email.trim().toLowerCase())
      return 'not_allowed';
    const client = await this.pools.auth.connect();
    try {
      await client.query('begin');
      await client.query('delete from auth.verification where identifier = $1', [
        `gabung:${state.userId}`,
      ]);
      await client.query(
        `insert into auth.verification (identifier, value, "expiresAt") values ($1, $2, $3)`,
        [`gabung:${state.userId}`, inviteTokenHash(token).toString('hex'), invite.expiresAt],
      );
      await client.query('commit');
    } catch (e) {
      await client.query('rollback');
      throw e;
    } finally {
      client.release();
    }
    return 'ok';
  }

  /**
   * Batas kirim email undangan (audit CY-08): per pengirim 10 per jam, per penerima 3 per 24 jam.
   * Berlaku untuk undangan pasangan dan undangan beta, termasuk kirim ulang. true = boleh.
   */
  async sendAllowed(
    senderId: string,
    recipient: string,
    via: 'umum' | 'daftar_tunggu' = 'umum',
  ): Promise<boolean> {
    // Jalur daftar tunggu pengelola punya hitungan sendiri (WAITLIST_SENDS_PER_HOUR per jam): tidak
    // memakan jatah 10 per jam undangan lain, dan sebaliknya.
    const bySender = await rateHit(
      this.pools.auth,
      throttleKey(
        'rl-kirim',
        'akun',
        `${via === 'umum' ? 'pengirim' : 'pengirim-tunggu'}:${senderId}`,
      ),
      via === 'umum' ? 10 : WAITLIST_SENDS_PER_HOUR,
      60 * 60,
    );
    const byRecipient = await rateHit(
      this.pools.auth,
      throttleKey('rl-kirim', 'akun', `penerima:${recipient}`),
      3,
      24 * 60 * 60,
    );
    return bySender && byRecipient;
  }

  // ===== Pengelola layanan (hanya app.service_admins; selain itu null/false = "tidak ditemukan") =====

  async adminOverview(userId: string): Promise<SignupOverview | null> {
    try {
      return await withUser(this.pools.app, userId, async (c) => {
        const r = await c.query<{
          o: {
            mode: 'tutup' | 'undangan';
            max_accounts: number;
            used: number;
            reserved: number;
            available: number;
          };
        }>('select api.admin_signup_overview() as o');
        const o = r.rows[0]?.o;
        return o
          ? {
              mode: o.mode,
              maxAccounts: o.max_accounts,
              used: o.used,
              reserved: o.reserved,
              available: o.available,
            }
          : null;
      });
    } catch (e) {
      if (domainError(e)) return null;
      throw e;
    }
  }

  /** Bukan pengelola = daftar kosong (layar dan aksi sudah memberi 404 lewat `adminOverview`). */
  async adminListInvites(userId: string): Promise<BetaInviteRow[]> {
    try {
      return await this.listInvitesRaw(userId);
    } catch (e) {
      if (domainError(e)) return [];
      throw e;
    }
  }

  private listInvitesRaw(userId: string): Promise<BetaInviteRow[]> {
    return withUser(this.pools.app, userId, async (c) => {
      const r = await c.query<{
        id: string;
        email: string;
        seats: 1 | 2;
        source: string;
        status: BetaInviteRow['status'];
        created_at: Date;
        expires_at: Date;
        used_at: Date | null;
      }>('select * from api.admin_list_signup_invites()');
      return r.rows.map((x) => ({
        id: x.id,
        email: x.email,
        seats: x.seats,
        source: x.source,
        status: x.status,
        createdAt: x.created_at,
        expiresAt: x.expires_at,
        usedAt: x.used_at,
      }));
    });
  }

  private async sendBeta(email: string, token: string, seats: 1 | 2): Promise<void> {
    const url = `${this.env.baseURL}/gabung?t=${encodeURIComponent(token)}`;
    await this.mailer.send(mails.betaInvitation(email, url, seats));
  }

  async adminCreateBeta(
    headers: Headers,
    userId: string,
    email: string,
    seats: 1 | 2,
  ): Promise<
    | { kind: 'sent'; email: string }
    | { kind: 'invalid_email' | 'email_registered' | 'user_limit' | 'rate_limited' | 'not_found' }
  > {
    const normalized = email.trim().toLowerCase();
    if (!EMAIL_RE.test(normalized) || normalized.length > 254) return { kind: 'invalid_email' };
    if (!(await this.sendAllowed(userId, normalized))) return { kind: 'rate_limited' };
    const token = newInviteToken();
    try {
      await withUser(this.pools.app, userId, (c) =>
        c.query('select api.create_beta_invite($1, $2, $3::smallint)', [
          normalized,
          inviteTokenHash(token),
          seats,
        ]),
      );
    } catch (e) {
      const d = domainError(e);
      if (!d) throw e;
      if (d.message === 'email_registered') return { kind: 'email_registered' };
      if (d.message === 'user_limit') return { kind: 'user_limit' };
      if (d.message === 'invalid_argument') return { kind: 'invalid_email' };
      return { kind: 'not_found' };
    }
    await this.sendBeta(normalized, token, seats);
    return { kind: 'sent', email: normalized };
  }

  async adminRevokeBeta(userId: string, id: string): Promise<boolean> {
    try {
      await withUser(this.pools.app, userId, (c) =>
        c.query('select api.revoke_beta_invite($1)', [id]),
      );
      return true;
    } catch (e) {
      if (domainError(e)) return false;
      throw e;
    }
  }

  async adminResendBeta(
    userId: string,
    id: string,
  ): Promise<
    { kind: 'sent'; email: string } | { kind: 'not_found' | 'user_limit' | 'rate_limited' }
  > {
    const token = newInviteToken();
    try {
      const current = (await this.adminListInvites(userId)).find(
        (x) => x.id === id && x.status === 'open',
      );
      if (!current) return { kind: 'not_found' };
      if (!(await this.sendAllowed(userId, current.email))) return { kind: 'rate_limited' };
      await withUser(this.pools.app, userId, (c) =>
        c.query('select api.resend_beta_invite($1, $2)', [id, inviteTokenHash(token)]),
      );
      await this.sendBeta(current.email, token, current.seats);
      return { kind: 'sent', email: current.email };
    } catch (e) {
      const d = domainError(e);
      if (!d) throw e;
      return { kind: d.message === 'user_limit' ? 'user_limit' : 'not_found' };
    }
  }

  /** Daftar tunggu beta untuk layar "Pilih pendaftar". Bukan pengelola = null (404). */
  async adminWaitlist(userId: string): Promise<WaitlistView | null> {
    try {
      return await withUser(this.pools.app, userId, async (c) => {
        const r = await c.query<{
          w: {
            rows: {
              email: string;
              seats: 1 | 2;
              confirmed_at: string;
              status: WaitlistRow['status'];
            }[];
            total: number;
            free: number;
            mode: 'tutup' | 'undangan';
          };
        }>('select api.admin_waitlist() as w');
        const w = r.rows[0]?.w;
        if (!w) return null;
        return {
          rows: w.rows.map((x) => ({
            email: x.email,
            seats: x.seats,
            confirmedAt: new Date(x.confirmed_at),
            status: x.status,
          })),
          total: w.total,
          free: w.free,
          mode: w.mode,
        };
      });
    } catch (e) {
      if (domainError(e)) return null;
      throw e;
    }
  }

  /**
   * Kirim undangan ke beberapa orang di daftar tunggu. Jumlah tempat dibaca DB dari daftar tunggu
   * (tidak ada argumen jumlah). Satu orang = satu transaksi: kegagalan satu orang (tempat habis, email
   * gagal, batas kirim) tidak membatalkan yang lain, dan hasilnya dikembalikan per orang.
   * Bukan pengelola: `null`.
   */
  async adminInviteWaitlist(userId: string, emails: string[]): Promise<WaitlistResult[] | null> {
    if ((await this.adminOverview(userId)) === null) return null;
    const out: WaitlistResult[] = [];
    const seen = new Set<string>();
    for (const raw of emails) {
      const email = raw.trim().toLowerCase();
      if (seen.has(email)) continue;
      seen.add(email);
      if (!EMAIL_RE.test(email) || email.length > 254) {
        out.push({ email, outcome: 'invalid_email' });
        continue;
      }
      if (!(await this.sendAllowed(userId, email, 'daftar_tunggu'))) {
        out.push({ email, outcome: 'rate_limited' });
        continue;
      }
      const token = newInviteToken();
      let created: { invite_id: string; seats: 1 | 2 };
      try {
        created = await withUser(this.pools.app, userId, async (c) => {
          const r = await c.query<{ r: { invite_id: string; seats: 1 | 2 } }>(
            'select api.create_waitlist_invite($1, $2) as r',
            [email, inviteTokenHash(token)],
          );
          const row = r.rows[0];
          if (!row) throw new Error('create_waitlist_invite tanpa hasil');
          return row.r;
        });
      } catch (e) {
        const d = domainError(e);
        if (!d) throw e;
        const known: Record<string, WaitlistOutcome> = {
          user_limit: 'user_limit',
          invite_open: 'invite_open',
          email_registered: 'email_registered',
          not_on_waitlist: 'not_on_waitlist',
        };
        out.push({ email, outcome: known[d.message] ?? 'not_found' });
        continue;
      }
      try {
        await this.sendBeta(email, token, created.seats);
        out.push({ email, outcome: 'sent', inviteId: created.invite_id });
      } catch {
        // Undangan sudah ada di DB (tempat terpesan); hanya emailnya yang gagal: bisa dikirim ulang.
        out.push({ email, outcome: 'email_failed', inviteId: created.invite_id });
      }
    }
    return out;
  }

  async adminSetMode(userId: string, mode: 'tutup' | 'undangan'): Promise<boolean> {
    try {
      await withUser(this.pools.app, userId, (c) =>
        c.query('select api.admin_set_signup_mode($1)', [mode]),
      );
      return true;
    } catch (e) {
      if (domainError(e)) return false;
      throw e;
    }
  }

  async adminSetCap(userId: string, cap: number): Promise<'ok' | 'cap_below_usage' | 'not_found'> {
    try {
      await withUser(this.pools.app, userId, (c) =>
        c.query('select api.admin_set_max_accounts($1::int)', [cap]),
      );
      return 'ok';
    } catch (e) {
      const d = domainError(e);
      if (!d) throw e;
      return d.message === 'cap_below_usage' ? 'cap_below_usage' : 'not_found';
    }
  }

  // ===== Lupa kata sandi =====

  async requestPasswordReset(
    headers: Headers,
    email: string,
  ): Promise<{ kind: 'sent' } | { kind: 'throttled'; seconds: number }> {
    const keys = this.keys('reset', headers, email.trim().toLowerCase());
    // Setiap permintaan dihitung (tidak pernah dihapus) agar kotak masuk tidak bisa dibanjiri.
    const attempt = await beginAttempt(this.pools.auth, keys);
    if (attempt.kind === 'blocked') return { kind: 'throttled', seconds: attempt.seconds };
    try {
      // Email dikirim di latar (config.ts): waktu respons sama untuk email terdaftar atau tidak.
      await this.auth.api.requestPasswordReset({ body: { email: email.trim().toLowerCase() } });
      const user = await this.userIdByEmail(email);
      if (user) await this.audit(user.id, 'password_reset_requested', headers);
    } catch (e) {
      if (!isAPIError(e)) throw e;
    }
    return { kind: 'sent' };
  }

  async resetPassword(
    token: string,
    password: string,
  ): Promise<{ kind: 'ok' } | { kind: 'invalid' } | { kind: 'weak'; reason: Weak }> {
    try {
      await this.auth.api.resetPassword({ body: { token, newPassword: password } });
      return { kind: 'ok' };
    } catch (e) {
      const weak = weakPassword(e);
      if (weak) return { kind: 'weak', reason: weak };
      if (isAPIError(e)) return { kind: 'invalid' };
      throw e;
    }
  }

  /**
   * Ganti kata sandi oleh user yang sedang masuk (Pengaturan). Sesi ini tetap hidup (Better Auth
   * tidak diminta mencabut sesi, supaya klaim faktor sesi tidak hilang); sesi lain dicabut di
   * sini dan tautan WhatsApp diputus, sama seperti reset kata sandi.
   */
  async changePassword(
    headers: Headers,
    current: string,
    next: string,
  ): Promise<
    | { kind: 'ok' }
    | { kind: 'wrong_password' | 'denied' }
    | { kind: 'weak'; reason: Weak }
    | { kind: 'throttled'; seconds: number }
  > {
    const { state } = await this.session(headers);
    if (state?.access.kind !== 'full') return { kind: 'denied' };
    const keys = [throttleKey('password', 'akun', state.email)];
    const attempt = await beginAttempt(this.pools.auth, keys);
    if (attempt.kind === 'blocked') return { kind: 'throttled', seconds: attempt.seconds };
    try {
      await this.auth.api.changePassword({
        body: { currentPassword: current, newPassword: next, revokeOtherSessions: false },
        headers,
      });
    } catch (e) {
      if (apiCode(e) === 'INVALID_PASSWORD') {
        const r = this.failed(attempt.failures);
        return r.kind === 'throttled' ? r : { kind: 'wrong_password' };
      }
      const weak = weakPassword(e);
      if (weak) return { kind: 'weak', reason: weak };
      throw e;
    }
    await this.succeeded(keys);
    await this.revokeOtherSessions(state.userId, state.sessionToken);
    try {
      await this.unlinkWhatsApp(state.userId, 'session_revoked');
    } finally {
      await this.audit(state.userId, 'session_revoked', headers, { reason: 'password_changed' });
    }
    return { kind: 'ok' };
  }

  /**
   * Hapus akun (0155): kata sandi diverifikasi ulang, lalu `api.request_account_deletion` memulai
   * masa tenggang 30 hari (WhatsApp diputus di SQL). Semua sesi dicabut, termasuk sesi ini; cookie
   * dihapus lewat signOut. Pemilik (owner_email) ditolak SQL.
   */
  async requestAccountDeletion(
    headers: Headers,
    password: string,
  ): Promise<
    | { kind: 'ok'; setCookie: SetCookie }
    | { kind: 'wrong_password' | 'denied' | 'owner' }
    | { kind: 'throttled'; seconds: number }
  > {
    const { state } = await this.session(headers);
    if (state?.access.kind !== 'full') return { kind: 'denied' };
    const keys = [throttleKey('password', 'akun', state.email)];
    const attempt = await beginAttempt(this.pools.auth, keys);
    if (attempt.kind === 'blocked') return { kind: 'throttled', seconds: attempt.seconds };
    try {
      await this.auth.api.verifyPassword({ body: { password }, headers });
    } catch (e) {
      if (apiCode(e) === 'INVALID_PASSWORD') {
        const r = this.failed(attempt.failures);
        return r.kind === 'throttled' ? r : { kind: 'wrong_password' };
      }
      throw e;
    }
    await this.succeeded(keys);
    let closure: unknown;
    try {
      closure = await withUser(this.pools.app, state.userId, async (c) => {
        const { rows } = await c.query<{ r: unknown }>(
          'select api.request_account_deletion() as r',
        );
        return rows[0]?.r;
      });
    } catch (e) {
      if (domainError(e)?.message === 'owner_cannot_delete') return { kind: 'owner' };
      throw e;
    }
    // 0175: berpasangan = Bersama dibekukan pada hari permintaan; pasangan diberi tahu (di latar, gagal kirim
    // tidak membatalkan apa pun).
    const notice = (
      closure as { notice?: { email?: string; by_name?: string; closed_at?: string } } | null
    )?.notice;
    if (notice?.email && notice.by_name && notice.closed_at) {
      const when = fullDateLabel(todayWIB(new Date(notice.closed_at)));
      background(this.sendSeparationNotice(notice.email, notice.by_name, when));
    }
    await this.audit(state.userId, 'session_revoked', headers, { reason: 'account_deletion' });
    const setCookie = await this.signOut(headers);
    await this.pools.auth.query('delete from auth.session where "userId" = $1', [state.userId]);
    return { kind: 'ok', setCookie };
  }

  // ===== Amankan =====

  /** Faktor baru boleh didaftarkan hanya oleh sesi `securing` (policy) yang masih segar. */
  private assertSecuring(state: SessionState | null): asserts state is SessionState {
    if (state?.access.kind !== 'securing') throw new Error('sesi tidak boleh mendaftar faktor');
  }

  /**
   * Cabut semua sesi lain user ini. Dipanggil setiap kali sesi ini menambah faktor atau kode
   * pemulihan: sesi kata sandi kedua (mis. penyerang yang tahu kata sandi) tidak ikut naik.
   */
  private async revokeOtherSessions(userId: string, keepToken: string): Promise<void> {
    await this.pools.auth.query('delete from auth.session where "userId" = $1 and token <> $2', [
      userId,
      keepToken,
    ]);
  }

  /** Mulai TOTP: kata sandi diminta ulang (step-up Better Auth untuk akun berkata sandi). */
  async totpBegin(
    headers: Headers,
    password: string,
  ): Promise<
    | { kind: 'ok'; uri: string; secret: string }
    | { kind: 'wrong_password' | 'already' }
    | { kind: 'throttled'; seconds: number }
  > {
    const { state } = await this.session(headers);
    this.assertSecuring(state);
    if (state.hasTotp) return { kind: 'already' };
    const keys = [throttleKey('password', 'akun', state.email)];
    const attempt = await beginAttempt(this.pools.auth, keys);
    if (attempt.kind === 'blocked') return { kind: 'throttled', seconds: attempt.seconds };
    try {
      const res = await this.auth.api.enableTwoFactor({ body: { password }, headers });
      await this.succeeded(keys);
      if (!('totpURI' in res) || typeof res.totpURI !== 'string') return { kind: 'already' };
      const secret = new URL(res.totpURI).searchParams.get('secret') ?? '';
      return { kind: 'ok', uri: res.totpURI, secret };
    } catch (e) {
      if (apiCode(e) === 'INVALID_PASSWORD') {
        const r = this.failed(attempt.failures);
        return r.kind === 'throttled' ? r : { kind: 'wrong_password' };
      }
      throw e;
    }
  }

  async totpConfirm(
    headers: Headers,
    code: string,
  ): Promise<{
    result: { kind: 'ok' } | { kind: 'invalid' } | { kind: 'throttled'; seconds: number };
    setCookie: SetCookie;
  }> {
    const { state } = await this.session(headers);
    this.assertSecuring(state);
    const keys = [throttleKey('totp', 'akun', state.userId)];
    const attempt = await beginAttempt(this.pools.auth, keys);
    if (attempt.kind === 'blocked')
      return { result: { kind: 'throttled', seconds: attempt.seconds }, setCookie: null };
    try {
      // Better Auth mengganti sesi ini dengan sesi baru (amr password+totp) dan menghapus yang lama.
      const res = await this.auth.api.verifyTOTP({
        body: { code: code.replace(/\D/g, '') },
        headers,
        returnHeaders: true,
      });
      await this.succeeded(keys);
      // Token sesi baru hanya ada di Set-Cookie (respons verifyTOTP membawa token lama).
      const fresh = sessionTokenFromSetCookie(res.headers);
      if (!fresh) {
        // Sesi baru tidak bisa dikenali: tutup gagal. Semua sesi user dicabut (termasuk yang
        // baru) agar sesi kata sandi lain tidak tetap hidup; user masuk lagi dengan TOTP.
        await this.pools.auth.query('delete from auth.session where "userId" = $1', [state.userId]);
        await this.audit(state.userId, 'session_revoked', headers, { reason: 'totp_no_token' });
        throw new Error('token sesi baru tidak ada di Set-Cookie verifyTOTP');
      }
      await this.revokeOtherSessions(state.userId, fresh);
      await this.audit(state.userId, 'factor_added', headers, { method: 'totp' });
      return { result: { kind: 'ok' }, setCookie: res.headers };
    } catch (e) {
      if (apiCode(e) === 'INVALID_CODE')
        return { result: this.failed(attempt.failures), setCookie: null };
      throw e;
    }
  }

  async passkeyRegistrationOptions(
    headers: Headers,
  ): Promise<{ options: unknown; setCookie: SetCookie } | { stale: true }> {
    const { state } = await this.session(headers);
    this.assertSecuring(state);
    try {
      const res = await this.auth.api.generatePasskeyRegistrationOptions({
        headers,
        query: { name: 'Passkey' },
        returnHeaders: true,
      });
      return { options: res.response, setCookie: res.headers };
    } catch (e) {
      if (apiCode(e) === 'SESSION_NOT_FRESH') return { stale: true };
      throw e;
    }
  }

  /**
   * Passkey terdaftar: diikat ke sesi pembuatnya (baris verification `faktor-sesi:<id>`), hanya
   * sesi itu yang boleh menyelesaikan /amankan, dan sesi lain user dicabut.
   */
  async passkeyRegister(headers: Headers, response: RegistrationResponseJSON): Promise<boolean> {
    const { state } = await this.session(headers);
    this.assertSecuring(state);
    try {
      await this.auth.api.verifyPasskeyRegistration({ body: { response }, headers });
    } catch (e) {
      if (isAPIError(e)) return false;
      throw e;
    }
    await this.recordPasskeyEnrollment(state, headers);
    return true;
  }

  /** Langkah sesudah Better Auth menyimpan passkey (terpisah agar bisa diuji tanpa WebAuthn). */
  async recordPasskeyEnrollment(state: SessionState, headers: Headers): Promise<void> {
    await this.pools.auth.query(
      `insert into auth.verification (identifier, value, "expiresAt")
       values ($1, 'passkey', now() + interval '30 days')`,
      [factorKey(state.sessionId)],
    );
    await this.revokeOtherSessions(state.userId, state.sessionToken);
    await this.audit(state.userId, 'factor_added', headers, { method: 'passkey' });
  }

  /** Sesi ini sudah membuktikan faktor kuat: masuk dengan faktor kuat, atau mendaftarkannya sendiri. */
  private strongInSession(state: SessionState): 'passkey' | 'password+totp' | null {
    if (state.amr === 'passkey' || state.amr === 'password+totp') return state.amr;
    return state.factorFromThisSession ? 'passkey' : null;
  }

  securingStep(state: SessionState): Promise<'verifikasi-email' | 'faktor' | 'pemulihan'> {
    if (!state.emailVerified) return Promise.resolve('verifikasi-email');
    return Promise.resolve(this.strongInSession(state) === null ? 'faktor' : 'pemulihan');
  }

  /** Ganti semua kode pemulihan user (yang lama, terpakai atau belum, dihapus) dalam satu transaksi. */
  private async replaceRecoveryCodes(userId: string): Promise<string[]> {
    const codes = generateRecoveryCodes();
    const hashes = await Promise.all(codes.map(hashRecoveryCode));
    const client = await this.pools.auth.connect();
    try {
      await client.query('begin');
      await client.query('delete from auth.recovery_codes where user_id = $1', [userId]);
      await client.query(
        'insert into auth.recovery_codes (user_id, code_hash) select $1, unnest($2::text[])',
        [userId, hashes],
      );
      await client.query('commit');
    } catch (e) {
      await client.query('rollback');
      throw e;
    } finally {
      client.release();
    }
    return codes;
  }

  /** Buat ulang 10 kode pemulihan (yang lama hangus). Ditampilkan sekali. */
  async createRecoveryCodes(headers: Headers): Promise<string[]> {
    const { state } = await this.session(headers);
    this.assertSecuring(state);
    if (this.strongInSession(state) === null) throw new Error('faktor kuat belum ada');
    const codes = await this.replaceRecoveryCodes(state.userId);
    await this.revokeOtherSessions(state.userId, state.sessionToken);
    await this.audit(state.userId, 'recovery_codes_regenerated', headers, { count: codes.length });
    return codes;
  }

  /**
   * Langkah terakhir /amankan: akun pertama dibuat atau undangan diterima (fungsi undangan di
   * transaksi sendiri), lalu sesi diganti sesi baru (token baru) dengan `amr` faktor kuat yang
   * dibuktikan; sesi lain user dicabut.
   */
  async finishSecuring(
    headers: Headers,
    choice?: HouseholdChoice,
  ): Promise<{ result: FinishResult; setCookie: SetCookie }> {
    const no = (kind: Exclude<FinishResult['kind'], 'ok'>) => ({
      result: { kind } as FinishResult,
      setCookie: null,
    });
    const { state } = await this.session(headers);
    if (!state || (state.access.kind !== 'securing' && state.access.kind !== 'full'))
      return no('not_allowed');
    if (!state.emailVerified) return no('email_unverified');
    const amr = this.strongInSession(state);
    if (amr === null) return no('no_factor');
    const { rows: codes } = await this.pools.auth.query(
      `select 1 from auth.recovery_codes where user_id = $1 and used_at is null and created_at >= $2`,
      [state.userId, state.sessionCreatedAt],
    );
    if (codes.length === 0) return no('no_recovery_codes');

    if (!state.provisioned) {
      const { rows } = await this.pools.auth.query<{ value: string }>(
        `select value from auth.verification where identifier = $1 and "expiresAt" > now()`,
        [`undangan:${state.userId}`],
      );
      const pending = rows[0]?.value ?? null;
      const { rows: betaRows } = await this.pools.auth.query<{ value: string }>(
        `select value from auth.verification where identifier = $1 and "expiresAt" > now()`,
        [`gabung:${state.userId}`],
      );
      const beta = betaRows[0]?.value ?? null;
      try {
        if (beta !== null && pending === null) {
          const invite = await this.pendingBeta(state.userId);
          if (!invite) return no('invite_invalid');
          // Pilihan datang dari formulir langkah terakhir; tanpa pilihan, pakai isi undangan.
          const payday =
            choice?.payday != null && choice.payday >= 1 && choice.payday <= 31
              ? choice.payday
              : null;
          const seats = choice?.seats ?? invite.seats;
          await withUser(this.pools.app, state.userId, (c) =>
            c.query('select api.redeem_beta_invite($1, $2, $3::smallint, $4::smallint)', [
              Buffer.from(beta, 'hex'),
              state.name,
              payday,
              seats,
            ]),
          );
          await this.audit(state.userId, 'invitation_accepted', headers);
        } else if (pending !== null) {
          await withUser(this.pools.app, state.userId, (c) =>
            c.query('select api.accept_invitation($1, $2)', [
              Buffer.from(pending, 'hex'),
              state.name,
            ]),
          );
          await this.audit(state.userId, 'invitation_accepted', headers);
        } else {
          await withUser(this.pools.app, state.userId, (c) =>
            c.query('select api.bootstrap_owner($1)', [state.name]),
          );
        }
      } catch (e) {
        const d = domainError(e);
        if (!d) throw e;
        if (d.message === 'user_limit') return no('user_limit');
        if (d.message === 'seats_unavailable') return no('seats_unavailable');
        if (d.message === 'signup_closed') return no('signup_closed');
        if (d.message === 'email_unverified') return no('email_unverified');
        if (d.message === 'not_secured') return no('no_recovery_codes');
        if (d.message.startsWith('invitation_')) return no('invite_invalid');
        return no('not_allowed');
      }
      await this.pools.auth.query('delete from auth.verification where identifier = any($1)', [
        [`undangan:${state.userId}`, `gabung:${state.userId}`],
      ]);
    }
    await this.pools.auth.query('delete from auth.verification where identifier = any($1)', [
      [factorKey(state.sessionId), recoveryKey(state.userId)],
    ]);
    const res = await this.auth.api.promoteSession({
      body: { userId: state.userId, token: state.sessionToken, amr },
      headers,
      returnHeaders: true,
    });
    await this.revokeOtherSessions(state.userId, res.response.token);
    return { result: { kind: 'ok' }, setCookie: res.headers };
  }

  // ===== Keamanan akun (Pengaturan, CY-01) =====

  /** Catat bahwa akun ini baru pulih dengan kode, beserta foto faktor lamanya. */
  private async markRecoveryPending(userId: string): Promise<void> {
    const keys = await this.pools.auth.query<{ id: string }>(
      'select id::text as id from auth.passkey where "userId" = $1',
      [userId],
    );
    const facts = await this.userFacts(userId);
    const value = JSON.stringify({
      at: new Date().toISOString(),
      passkeys: keys.rows.map((r) => r.id),
      totp: facts.hasTotp,
    });
    const id = recoveryKey(userId);
    await this.pools.auth.query('delete from auth.verification where identifier = $1', [id]);
    await this.pools.auth.query(
      `insert into auth.verification (identifier, value, "expiresAt")
       values ($1, $2, now() + interval '365 days')`,
      [id, value],
    );
  }

  private async recoverySnapshot(
    userId: string,
  ): Promise<{ passkeys: Set<string>; totp: boolean } | null> {
    const { rows } = await this.pools.auth.query<{ value: string }>(
      `select value from auth.verification where identifier = $1 and "expiresAt" > now()`,
      [recoveryKey(userId)],
    );
    const raw = rows[0]?.value;
    if (raw === undefined) return null;
    try {
      const v = JSON.parse(raw) as { passkeys?: unknown; totp?: unknown };
      const list = Array.isArray(v.passkeys)
        ? v.passkeys.filter((x): x is string => typeof x === 'string')
        : [];
      return { passkeys: new Set(list.map((x) => x.toLowerCase())), totp: v.totp === true };
    } catch {
      return { passkeys: new Set(), totp: false };
    }
  }

  private isFresh(state: SessionState): boolean {
    return Date.now() - state.sessionCreatedAt.getTime() < FRESH_AGE_S * 1000;
  }

  /** Sesi penuh (faktor kuat, bukan sedang mengamankan); selain itu null. */
  private async fullState(headers: Headers): Promise<SessionState | null> {
    const { state } = await this.session(headers);
    return state?.access.kind === 'full' ? state : null;
  }

  async listPasskeys(
    userId: string,
  ): Promise<{ id: string; name: string; createdAt: Date | null }[]> {
    const { rows } = await this.pools.auth.query<{
      id: string;
      name: string | null;
      created: Date | null;
    }>(
      `select id::text as id, name, "createdAt" as created from auth.passkey
        where "userId" = $1 order by "createdAt" nulls first, id`,
      [userId],
    );
    return rows.map((r) => ({ id: r.id, name: r.name ?? 'Passkey', createdAt: r.created }));
  }

  /** Ringkasan cara masuk untuk layar Keamanan akun. Null bila sesi bukan sesi penuh. */
  async securityOverview(headers: Headers): Promise<SecurityOverview | null> {
    const state = await this.fullState(headers);
    if (!state) return null;
    const { rows } = await this.pools.auth.query<{ n: string }>(
      'select count(*)::text as n from auth.recovery_codes where user_id = $1 and used_at is null',
      [state.userId],
    );
    return {
      passkeys: await this.listPasskeys(state.userId),
      hasTotp: state.hasTotp,
      recoveryRemaining: Number(rows[0]?.n ?? 0),
      fresh: this.isFresh(state),
    };
  }

  /** Konfirmasi ulang berhasil: sesi ini dianggap baru saja masuk dengan faktor kuat (10 menit). */
  private async touchFresh(state: SessionState): Promise<void> {
    await this.pools.auth.query(
      'update auth.session set "createdAt" = now(), "updatedAt" = now() where id = $1',
      [state.sessionId],
    );
  }

  /** Konfirmasi ulang dengan kode aplikasi autentikator. */
  async reauthTotp(headers: Headers, code: string): Promise<ReauthResult> {
    const state = await this.fullState(headers);
    if (!state) return { kind: 'denied' };
    if (!state.hasTotp) return { kind: 'no_factor' };
    const keys = [throttleKey('totp', 'akun', state.userId)];
    const attempt = await beginAttempt(this.pools.auth, keys);
    if (attempt.kind === 'blocked') return { kind: 'throttled', seconds: attempt.seconds };
    const { rows } = await this.pools.auth.query<{ secret: string }>(
      'select secret from auth."twoFactor" where "userId" = $1',
      [state.userId],
    );
    const stored = rows[0]?.secret;
    const plain =
      stored === undefined
        ? null
        : await symmetricDecrypt({ key: this.env.authSecret, data: stored });
    if (plain === null || !verifyTotpCode(plain, code.replace(/\D/g, ''))) {
      await this.audit(state.userId, 'login_failed', headers, { method: 'totp' });
      const r = this.failed(attempt.failures);
      return r.kind === 'throttled' ? r : { kind: 'invalid' };
    }
    await this.succeeded(keys);
    await this.touchFresh(state);
    return { kind: 'ok' };
  }

  /** Konfirmasi ulang dengan passkey (hasil upacara WebAuthn dari opsi masuk). */
  async reauthPasskey(
    headers: Headers,
    response: AuthenticationResponseJSON,
  ): Promise<ReauthResult> {
    const state = await this.fullState(headers);
    if (!state) return { kind: 'denied' };
    if (!state.hasPasskey) return { kind: 'no_factor' };
    const keys = this.keys('passkey-gagal', headers, null);
    const wait = await blockedSeconds(this.pools.auth, keys);
    if (wait > 0) return { kind: 'throttled', seconds: wait };
    let ok = false;
    try {
      const res = await this.auth.api.verifyPasskeyAuthentication({
        body: { response },
        headers,
        returnHeaders: true,
      });
      // Better Auth membuat sesi baru untuk upacara ini; yang dipakai hanya hasil verifikasinya.
      await this.pools.auth.query('delete from auth.session where token = $1', [
        res.response.session.token,
      ]);
      ok = res.response.user.id === state.userId;
    } catch (e) {
      if (!isAPIError(e)) throw e;
    }
    if (!ok) {
      const attempt = await beginAttempt(this.pools.auth, keys);
      await this.audit(state.userId, 'login_failed', headers, { method: 'passkey' });
      if (attempt.kind === 'blocked') return { kind: 'throttled', seconds: attempt.seconds };
      const r = this.failed(attempt.failures);
      return r.kind === 'throttled' ? r : { kind: 'invalid' };
    }
    await this.touchFresh(state);
    return { kind: 'ok' };
  }

  /**
   * Pasang aplikasi autentikator dari Pengaturan: sesi penuh dengan faktor kuat dan konfirmasi
   * ulang < 10 menit (jalur /amankan tidak berubah). Pemasangan yang ditinggal di tengah jalan
   * hanya meninggalkan baris `twoFactor` belum terverifikasi: tidak dihitung sebagai faktor
   * (userFacts, removeFactors) dan diganti saat dimulai lagi.
   */
  async totpBeginSettings(
    headers: Headers,
    password: string,
  ): Promise<
    | { kind: 'ok'; uri: string; secret: string }
    | { kind: 'wrong_password' | 'already' | 'denied' | 'reauth' }
    | { kind: 'throttled'; seconds: number }
  > {
    const state = await this.fullState(headers);
    if (!state) return { kind: 'denied' };
    if (!this.isFresh(state)) return { kind: 'reauth' };
    if (state.hasTotp) return { kind: 'already' };
    const keys = [throttleKey('password', 'akun', state.email)];
    const attempt = await beginAttempt(this.pools.auth, keys);
    if (attempt.kind === 'blocked') return { kind: 'throttled', seconds: attempt.seconds };
    try {
      const res = await this.auth.api.enableTwoFactor({ body: { password }, headers });
      await this.succeeded(keys);
      if (!('totpURI' in res) || typeof res.totpURI !== 'string') return { kind: 'already' };
      const secret = new URL(res.totpURI).searchParams.get('secret') ?? '';
      return { kind: 'ok', uri: res.totpURI, secret };
    } catch (e) {
      if (apiCode(e) === 'INVALID_PASSWORD') {
        const r = this.failed(attempt.failures);
        return r.kind === 'throttled' ? r : { kind: 'wrong_password' };
      }
      throw e;
    }
  }

  /**
   * Verifikasi kode pemasangan. Better Auth mengganti sesi ini (amr `password+totp`); sesi lain
   * TIDAK dicabut, sama dengan tambah passkey: orang ini sudah masuk dengan faktor kuat, dan
   * "Keluar dari perangkat lain" tersedia terpisah.
   */
  async totpConfirmSettings(
    headers: Headers,
    code: string,
  ): Promise<{
    result:
      { kind: 'ok' | 'invalid' | 'denied' | 'reauth' } | { kind: 'throttled'; seconds: number };
    setCookie: SetCookie;
  }> {
    const state = await this.fullState(headers);
    if (!state) return { result: { kind: 'denied' }, setCookie: null };
    if (!this.isFresh(state)) return { result: { kind: 'reauth' }, setCookie: null };
    if (state.hasTotp) return { result: { kind: 'invalid' }, setCookie: null };
    const keys = [throttleKey('totp', 'akun', state.userId)];
    const attempt = await beginAttempt(this.pools.auth, keys);
    if (attempt.kind === 'blocked')
      return { result: { kind: 'throttled', seconds: attempt.seconds }, setCookie: null };
    try {
      const res = await this.auth.api.verifyTOTP({
        body: { code: code.replace(/\D/g, '') },
        headers,
        returnHeaders: true,
      });
      await this.succeeded(keys);
      if (!sessionTokenFromSetCookie(res.headers)) {
        await this.pools.auth.query('delete from auth.session where "userId" = $1', [state.userId]);
        await this.audit(state.userId, 'session_revoked', headers, { reason: 'totp_no_token' });
        throw new Error('token sesi baru tidak ada di Set-Cookie verifyTOTP');
      }
      await this.audit(state.userId, 'factor_added', headers, { method: 'totp' });
      background(this.mailer.send(mails.factorAdded(state.email, 'autentikator')));
      return { result: { kind: 'ok' }, setCookie: res.headers };
    } catch (e) {
      if (apiCode(e) === 'INVALID_CODE')
        return { result: this.failed(attempt.failures), setCookie: null };
      throw e;
    }
  }

  /** Hapus satu passkey. Faktor kuat terakhir tidak bisa dihapus (ditolak atomik di DB). */
  async removePasskey(headers: Headers, passkeyId: string): Promise<FactorChange> {
    const state = await this.fullState(headers);
    if (!state) return { kind: 'denied' };
    if (!this.isFresh(state)) return { kind: 'reauth' };
    const r = await removeFactors(this.pools.auth, state.userId, {
      passkeyIds: [passkeyId],
      totp: false,
    });
    if (r.kind !== 'ok') return r;
    await this.audit(state.userId, 'factor_removed', headers, { method: 'passkey' });
    background(this.mailer.send(mails.factorRemoved(state.email, 'passkey')));
    return { kind: 'ok' };
  }

  /** Hapus aplikasi autentikator. Sama: tidak boleh menyisakan akun tanpa faktor kuat. */
  async removeAuthenticator(headers: Headers): Promise<FactorChange> {
    const state = await this.fullState(headers);
    if (!state) return { kind: 'denied' };
    if (!this.isFresh(state)) return { kind: 'reauth' };
    const r = await removeFactors(this.pools.auth, state.userId, { passkeyIds: [], totp: true });
    if (r.kind !== 'ok') return r;
    await this.audit(state.userId, 'factor_removed', headers, { method: 'totp' });
    background(this.mailer.send(mails.factorRemoved(state.email, 'autentikator')));
    return { kind: 'ok' };
  }

  /** Buat ulang kode pemulihan dari Pengaturan: yang lama hangus, kode baru ditampilkan sekali. */
  async regenerateRecoveryCodes(
    headers: Headers,
  ): Promise<{ kind: 'ok'; codes: string[] } | { kind: 'denied' | 'reauth' }> {
    const state = await this.fullState(headers);
    if (!state) return { kind: 'denied' };
    if (!this.isFresh(state)) return { kind: 'reauth' };
    const codes = await this.replaceRecoveryCodes(state.userId);
    await this.audit(state.userId, 'recovery_codes_regenerated', headers, { count: codes.length });
    background(this.mailer.send(mails.recoveryCodesRegenerated(state.email)));
    return { kind: 'ok', codes };
  }

  /** Keluar dari semua perangkat lain; sesi ini tetap. Nomor WhatsApp diputus (seperti ganti kata sandi). */
  async signOutOtherDevices(
    headers: Headers,
  ): Promise<{ kind: 'ok' } | { kind: 'denied' | 'reauth' }> {
    const state = await this.fullState(headers);
    if (!state) return { kind: 'denied' };
    if (!this.isFresh(state)) return { kind: 'reauth' };
    await this.unlinkWhatsApp(state.userId, 'session_revoked');
    await this.revokeOtherSessions(state.userId, state.sessionToken);
    await this.audit(state.userId, 'session_revoked', headers, { reason: 'user_all' });
    background(this.mailer.send(mails.otherSessionsRevoked(state.email)));
    return { kind: 'ok' };
  }

  /** Opsi pendaftaran passkey tambahan dari Pengaturan (sesi harus baru saja dikonfirmasi). */
  async addPasskeyOptions(
    headers: Headers,
  ): Promise<
    { kind: 'ok'; options: unknown; setCookie: SetCookie } | { kind: 'denied' | 'reauth' }
  > {
    const state = await this.fullState(headers);
    if (!state) return { kind: 'denied' };
    if (!this.isFresh(state)) return { kind: 'reauth' };
    try {
      const res = await this.auth.api.generatePasskeyRegistrationOptions({
        headers,
        query: { name: 'Passkey' },
        returnHeaders: true,
      });
      return { kind: 'ok', options: res.response, setCookie: res.headers };
    } catch (e) {
      if (apiCode(e) === 'SESSION_NOT_FRESH') return { kind: 'reauth' };
      throw e;
    }
  }

  async addPasskey(
    headers: Headers,
    response: RegistrationResponseJSON,
  ): Promise<{ kind: 'ok' | 'failed' | 'denied' | 'reauth' }> {
    const state = await this.fullState(headers);
    if (!state) return { kind: 'denied' };
    if (!this.isFresh(state)) return { kind: 'reauth' };
    try {
      await this.auth.api.verifyPasskeyRegistration({ body: { response }, headers });
    } catch (e) {
      if (isAPIError(e)) return { kind: 'failed' };
      throw e;
    }
    await this.audit(state.userId, 'factor_added', headers, { method: 'passkey' });
    background(this.mailer.send(mails.factorAdded(state.email, 'passkey')));
    return { kind: 'ok' };
  }

  /**
   * Sesudah pulih dengan kode dan faktor baru tersimpan: cara masuk LAMA yang masih ada, untuk
   * ditawarkan agar dihapus. Null bila bukan alur pulih, belum ada faktor baru, atau tak ada
   * yang lama. Faktor yang baru tidak pernah masuk daftar.
   */
  async recoveryCleanupList(state: SessionState): Promise<{
    passkeys: { id: string; name: string; createdAt: Date | null }[];
    totp: boolean;
  } | null> {
    if (!state.recoveryPending || state.access.kind !== 'securing') return null;
    if (this.strongInSession(state) === null) return null;
    const snap = await this.recoverySnapshot(state.userId);
    if (!snap) return null;
    const all = await this.listPasskeys(state.userId);
    const hasNew = all.some((p) => !snap.passkeys.has(p.id)) || (state.hasTotp && !snap.totp);
    if (!hasNew) return null;
    const passkeys = all.filter((p) => snap.passkeys.has(p.id));
    const totp = state.hasTotp && snap.totp;
    return passkeys.length > 0 || totp ? { passkeys, totp } : null;
  }

  /** Hapus cara masuk lama yang dipilih orangnya. Hanya yang ada di foto pemulihan, dan faktor baru harus ada. */
  async removeOldFactors(
    headers: Headers,
    passkeyIds: string[],
    totp: boolean,
  ): Promise<FactorChange> {
    const { state } = await this.session(headers);
    if (state?.access.kind !== 'securing' || !state.recoveryPending) return { kind: 'denied' };
    if (this.strongInSession(state) === null) return { kind: 'denied' };
    const snap = await this.recoverySnapshot(state.userId);
    if (!snap) return { kind: 'denied' };
    const r = await removeFactors(this.pools.auth, state.userId, {
      passkeyIds,
      totp,
      onlyOld: { passkeyIds: snap.passkeys, totp: snap.totp },
    });
    if (r.kind !== 'ok') return r;
    for (let i = 0; i < r.passkeys; i++)
      await this.audit(state.userId, 'factor_removed', headers, { method: 'passkey' });
    if (r.totp) await this.audit(state.userId, 'factor_removed', headers, { method: 'totp' });
    if (r.passkeys > 0) background(this.mailer.send(mails.factorRemoved(state.email, 'passkey')));
    if (r.totp) background(this.mailer.send(mails.factorRemoved(state.email, 'autentikator')));
    return { kind: 'ok' };
  }

  // ===== Undangan (pemilik, sesi penuh) =====

  async household(userId: string): Promise<{ role: 'owner' | 'member'; members: number } | null> {
    return withUser(this.pools.app, userId, async (c) => {
      const r = await c.query<{ role: 'owner' | 'member'; members: number }>(
        `select m.role, (select count(*) from app.space_members x where x.space_id = s.id)::int as members
           from app.spaces s join app.space_members m on m.space_id = s.id
          where s.kind = 'shared' and s.closed_at is null and m.user_id = $1`,
        [userId],
      );
      return r.rows[0] ?? null;
    });
  }

  async listInvitations(
    userId: string,
  ): Promise<{ id: string; email: string; createdAt: Date; expiresAt: Date; status: string }[]> {
    return withUser(this.pools.app, userId, async (c) => {
      const r = await c.query<{
        id: string;
        email: string;
        created_at: Date;
        expires_at: Date;
        status: string;
      }>('select * from api.list_invitations()');
      return r.rows.map((x) => ({
        id: x.id,
        email: x.email,
        createdAt: x.created_at,
        expiresAt: x.expires_at,
        status: x.status,
      }));
    });
  }

  /** Email pemberitahuan pisah Bersama; gagal kirim tidak boleh membatalkan apa pun (dipanggil di latar). */
  async sendSeparationNotice(to: string, by: string, dateLabel: string): Promise<void> {
    await this.mailer.send(mails.separation(to, by, dateLabel));
  }

  private async sendInvitation(email: string, inviter: string, token: string): Promise<void> {
    const url = `${this.env.baseURL}/terima-undangan?t=${encodeURIComponent(token)}`;
    await this.mailer.send(mails.invitation(email, inviter, url));
  }

  async createInvitation(
    headers: Headers,
    userId: string,
    inviter: string,
    email: string,
  ): Promise<
    | { kind: 'sent'; email: string }
    | { kind: 'open_exists' | 'user_limit' | 'not_owner' | 'invalid_email' | 'rate_limited' }
  > {
    const normalized = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized) || normalized.length > 254)
      return { kind: 'invalid_email' };
    if (!(await this.sendAllowed(userId, normalized))) return { kind: 'rate_limited' };
    const token = newInviteToken();
    try {
      await withUser(this.pools.app, userId, (c) =>
        c.query('select api.create_invitation($1, $2)', [normalized, inviteTokenHash(token)]),
      );
    } catch (e) {
      const d = domainError(e);
      if (!d) throw e;
      if (d.code === '23505') return { kind: 'open_exists' };
      if (d.message === 'user_limit') return { kind: 'user_limit' };
      if (d.code === '23514') return { kind: 'invalid_email' };
      return { kind: 'not_owner' };
    }
    await this.sendInvitation(normalized, inviter, token);
    await this.audit(userId, 'invitation_created', headers);
    return { kind: 'sent', email: normalized };
  }

  async revokeInvitation(headers: Headers, userId: string, id: string): Promise<boolean> {
    try {
      await withUser(this.pools.app, userId, (c) =>
        c.query('select api.revoke_invitation($1)', [id]),
      );
      await this.audit(userId, 'invitation_revoked', headers);
      return true;
    } catch (e) {
      if (domainError(e)) return false;
      throw e;
    }
  }

  async resendInvitation(
    headers: Headers,
    userId: string,
    inviter: string,
    id: string,
    email: string | null,
  ): Promise<
    { kind: 'sent'; email: string } | { kind: 'not_found' | 'invalid_email' | 'rate_limited' }
  > {
    const token = newInviteToken();
    const trimmed = email?.trim().toLowerCase() ?? '';
    const corrected = trimmed === '' ? null : trimmed;
    if (corrected !== null && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(corrected))
      return { kind: 'invalid_email' };
    // Batas kirim (CY-08) dicek sebelum tautan lama dimatikan, atas email tujuan yang akan dipakai.
    const target =
      corrected ??
      (await this.listInvitations(userId).then((l) => l.find((x) => x.id === id)?.email ?? null));
    if (target !== null && !(await this.sendAllowed(userId, target)))
      return { kind: 'rate_limited' };
    try {
      const sentTo = await withUser(this.pools.app, userId, async (c) => {
        await c.query('select api.resend_invitation($1, $2, $3)', [
          id,
          corrected,
          inviteTokenHash(token),
        ]);
        const r = await c.query<{ email: string }>(
          'select email from api.list_invitations() where status = $1 limit 1',
          ['pending'],
        );
        return r.rows[0]?.email ?? null;
      });
      if (sentTo === null) return { kind: 'not_found' };
      await this.sendInvitation(sentTo, inviter, token);
      await this.audit(userId, 'invitation_revoked', headers, { reason: 'resent' });
      await this.audit(userId, 'invitation_created', headers);
      return { kind: 'sent', email: sentTo };
    } catch (e) {
      const d = domainError(e);
      if (!d) throw e;
      return { kind: d.code === '23514' ? 'invalid_email' : 'not_found' };
    }
  }
}
