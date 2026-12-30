import 'server-only';
import { isPrototype } from '../env';

export type Sumber = 'sakuvo' | 'berdua' | 'langsung';

export function sumberMinat(value: unknown): Sumber {
  return value === 'berdua' || value === 'sakuvo' ? value : 'langsung';
}

// Origin harus eksplisit. Jangan menyusun alamat email dari Host kiriman pengunjung.
// Mode pratinjau tidak boleh mengirim email atau menulis ke DB.
export function konfigurasiBeta(env: NodeJS.ProcessEnv = process.env) {
  if (isPrototype(env)) return null;
  const origin = env.SAKUVO_BETA_URL?.trim();
  if (!origin) return null;
  const lokal = /^http:\/\/(localhost|127\.0\.0\.1):[0-9]{1,5}$/.test(origin);
  if (!lokal && origin !== 'https://sakuvo.id' && origin !== 'https://www.sakuvo.id') return null;
  if (lokal) {
    if (
      env.BETTER_AUTH_URL !== origin ||
      !env.AUTH_EMAIL_FILE?.trim() ||
      env.RESEND_API_KEY?.trim()
    )
      return null;
  } else if (!env.RESEND_API_KEY?.trim()) return null;
  if (
    !env.DATABASE_URL?.trim() ||
    (env.BETTER_AUTH_SECRET?.trim().length ?? 0) < 32 ||
    !env.BETTER_AUTH_URL?.trim()
  )
    return null;
  return { origin, jeda: env.SAKUVO_BETA_PAUSED === '1' };
}
