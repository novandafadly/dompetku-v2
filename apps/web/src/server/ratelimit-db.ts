import 'server-only';
import { authService } from '@/server/auth/next';
import { withUser, type Pools } from '@/server/db';

/** Bucket yang dikenal `api.rate_limit_consume` (batas dan jendela tetap di SQL, `0162`). */
export type RateBucket =
  'export' | 'receipt_upload' | 'receipt_view' | 'receipt_delete' | 'wa_link_code';

export interface DbRateLimiter {
  /** true = diizinkan dan dihitung; false = ditolak (penolakan tidak dihitung). */
  allow(userId: string): Promise<boolean>;
  /** Mengembalikan hit terbaru user di jendela (request gagal karena server); kegagalan DB ditelan. */
  release(userId: string): Promise<void>;
}

/**
 * Batas laju per pengguna yang disimpan di DB (BUG-06): bertahan lewat restart dan dibagi semua
 * proses web. Satu transaksi pendek per panggilan lewat `withUser` (RLS milik sendiri). Bila DB
 * tidak bisa dijangkau, `allow` melempar: rute gagal tertutup (500) alih-alih melewatkan batas.
 */
export function createDbRateLimiter(
  bucket: RateBucket,
  getPools: () => Pools = () => authService().pools,
): DbRateLimiter {
  return {
    async allow(userId) {
      return withUser(getPools().app, userId, async (c) => {
        const r = await c.query<{ ok: boolean }>('select api.rate_limit_consume($1::text) as ok', [
          bucket,
        ]);
        return r.rows[0]?.ok === true;
      });
    },
    async release(userId) {
      try {
        await withUser(getPools().app, userId, async (c) => {
          await c.query('select api.rate_limit_release($1::text)', [bucket]);
        });
      } catch {
        // Pengembalian jatah bersifat best-effort; jangan menutupi galat asli request.
      }
    },
  };
}
