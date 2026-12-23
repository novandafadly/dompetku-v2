import pg from 'pg';
import { errorCode } from './run-job';

export type ProbeResult = { ok: true } | { ok: false; code: string };

export interface ProbeClient {
  connect(): Promise<unknown>;
  query(sql: string): Promise<unknown>;
  end(): Promise<void>;
}

/**
 * Kode galat untuk probe: SQLSTATE/timeout dari `errorCode`; galat non-SQL (TLS, berkas, jaringan) memakai
 * `code` Node-nya (ECONNREFUSED, ENOENT, UNABLE_TO_VERIFY_LEAF_SIGNATURE, ...) agar operator tahu
 * penyebabnya, bukan `unknown`. Hanya huruf besar/angka/garis bawah (maks. 64) yang lolos: tidak pernah pesan.
 */
function probeCode(err: unknown): string {
  const base = errorCode(err);
  if (base !== 'unknown') return base;
  const code =
    typeof err === 'object' && err !== null ? (err as { code?: unknown }).code : undefined;
  return typeof code === 'string' && /^[A-Z][A-Z0-9_]{1,63}$/.test(code) ? code : 'unknown';
}

/**
 * Satu koneksi pendek dengan DATABASE_URL worker lalu `select 1` (`--check-config --probe-db`): menangkap
 * password `worker.env` salah (SQLSTATE 28P01), peran/DB tidak ada, atau pg_hba menolak, sebelum
 * deployer mengganti web. Hanya kode galat yang dikembalikan, tidak pernah pesan (bisa memuat host).
 */
export async function probeDb(
  databaseUrl: string,
  makeClient: (url: string, timeoutMs: number) => ProbeClient = (connectionString, ms) =>
    new pg.Client({
      connectionString,
      connectionTimeoutMillis: ms,
      query_timeout: ms,
      application_name: 'dompetku-worker-probe',
    }),
  timeoutMs = 5000,
): Promise<ProbeResult> {
  // Klien dibuat di dalam try: URL/TLS tidak sah (mis. berkas CA tidak ada, sslrootcert salah) melempar
  // saat konstruksi atau connect, dan harus menjadi db_probe_failed dengan kode, bukan galat tak tertangkap.
  let client: ProbeClient | undefined;
  try {
    client = makeClient(databaseUrl, timeoutMs);
    // Galat koneksi tak tertangkap oleh connect() (mis. putus sesudahnya) tidak boleh menjatuhkan proses.
    (client as { on?: (e: string, f: () => void) => void }).on?.('error', () => undefined);
    await client.connect();
    await client.query('select 1');
    return { ok: true };
  } catch (err) {
    return { ok: false, code: probeCode(err) };
  } finally {
    await client?.end().catch(() => undefined);
  }
}
