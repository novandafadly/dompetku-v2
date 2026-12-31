import { createHmac, timingSafeEqual } from 'node:crypto';
import type pg from 'pg';

/**
 * Pengelolaan faktor masuk (CY-01): hapus passkey/autentikator tanpa pernah menyisakan akun
 * tanpa faktor kuat, dan cek kode TOTP untuk konfirmasi ulang. Modul tanpa Next dan tanpa Better
 * Auth, jadi balapan dua penghapusan diuji langsung di DB.
 */

const PERIOD_S = 30;
const DIGITS = 6;

function hotp(key: Buffer, counter: number): string {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const mac = createHmac('sha1', key).update(buf).digest();
  const offset = (mac.at(-1) ?? 0) & 0xf;
  const n = (mac.readUInt32BE(offset) & 0x7fffffff) % 10 ** DIGITS;
  return n.toString().padStart(DIGITS, '0');
}

/**
 * Cocokkan kode TOTP (RFC 6238, SHA-1, 6 angka, 30 detik) dengan toleransi satu langkah, sama
 * dengan plugin Better Auth. `secret` = rahasia hasil dekripsi (dipakai sebagai kunci byte).
 */
export function verifyTotpCode(
  secret: string,
  code: string,
  now = Date.now(),
  window = 1,
): boolean {
  if (!/^\d{6}$/.test(code)) return false;
  const key = Buffer.from(secret, 'utf8');
  const step = Math.floor(now / 1000 / PERIOD_S);
  let ok = false;
  for (let i = -window; i <= window; i++) {
    const a = Buffer.from(hotp(key, step + i));
    // Semua langkah selalu diperiksa; tidak berhenti di kecocokan pertama.
    if (timingSafeEqual(a, Buffer.from(code))) ok = true;
  }
  return ok;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: string): boolean => UUID.test(v);

export interface FactorRequest {
  passkeyIds: string[];
  totp: boolean;
  /**
   * Pembersihan sesudah pulih: hanya faktor lama ini yang boleh dihapus, dan harus ada faktor
   * baru (di luar daftar ini) yang masih hidup.
   */
  onlyOld?: { passkeyIds: ReadonlySet<string>; totp: boolean };
}

export type FactorRemoval =
  { kind: 'ok'; passkeys: number; totp: boolean } | { kind: 'last_factor' } | { kind: 'not_found' };

/**
 * Hapus faktor secara atomik. Baris user dikunci (FOR UPDATE), jadi dua permintaan bersamaan
 * untuk user yang sama berjalan berurutan dan yang kedua melihat hasil yang pertama: faktor kuat
 * terakhir tidak pernah terhapus. Tanpa faktor, kata sandi saja cukup untuk mendaftarkan faktor
 * baru (policy.sessionAccess), jadi ini penegakan di server, bukan di layar.
 */
export async function removeFactors(
  pool: pg.Pool,
  userId: string,
  req: FactorRequest,
): Promise<FactorRemoval> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const locked = await client.query('select 1 from auth."user" where id = $1 for update', [
      userId,
    ]);
    if (locked.rowCount !== 1) {
      await client.query('rollback');
      return { kind: 'not_found' };
    }
    const keys = await client.query<{ id: string }>(
      'select id::text as id from auth.passkey where "userId" = $1',
      [userId],
    );
    const have = new Set(keys.rows.map((r) => r.id));
    const totp = await client.query<{ active: boolean }>(
      `select exists (select 1 from auth."twoFactor" where "userId" = $1 and verified is not false)
              and coalesce((select "twoFactorEnabled" from auth."user" where id = $1), false) as active`,
      [userId],
    );
    const hasTotp = totp.rows[0]?.active === true;

    const ids = [...new Set(req.passkeyIds.map((id) => id.toLowerCase()))];
    const missing = ids.some((id) => !isUuid(id) || !have.has(id));
    const old = req.onlyOld;
    const notAllowed =
      old !== undefined && (ids.some((id) => !old.passkeyIds.has(id)) || (req.totp && !old.totp));
    if (missing || (req.totp && !hasTotp) || notAllowed || (ids.length === 0 && !req.totp)) {
      await client.query('rollback');
      return { kind: 'not_found' };
    }
    const remaining = have.size - ids.length + (hasTotp && !req.totp ? 1 : 0);
    const newOnes =
      old === undefined
        ? 1
        : [...have].filter((id) => !old.passkeyIds.has(id)).length + (hasTotp && !old.totp ? 1 : 0);
    if (remaining < 1 || newOnes < 1) {
      await client.query('rollback');
      return { kind: 'last_factor' };
    }
    if (ids.length > 0)
      await client.query('delete from auth.passkey where "userId" = $1 and id = any($2::uuid[])', [
        userId,
        ids,
      ]);
    if (req.totp) {
      await client.query('delete from auth."twoFactor" where "userId" = $1', [userId]);
      await client.query('update auth."user" set "twoFactorEnabled" = false where id = $1', [
        userId,
      ]);
    }
    await client.query('commit');
    return { kind: 'ok', passkeys: ids.length, totp: req.totp };
  } catch (e) {
    await client.query('rollback').catch(() => undefined);
    throw e;
  } finally {
    client.release();
  }
}
