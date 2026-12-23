import pg from 'pg';
import { errorCode } from './run-job';

export type ProbeResult = { ok: true } | { ok: false; code: string };

export interface ProbeClient {
  connect(): Promise<unknown>;
  query(sql: string): Promise<unknown>;
  end(): Promise<void>;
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
  const client = makeClient(databaseUrl, timeoutMs);
  // Galat koneksi tak tertangkap oleh connect() (mis. putus sesudahnya) tidak boleh menjatuhkan proses.
  (client as { on?: (e: string, f: () => void) => void }).on?.('error', () => undefined);
  try {
    await client.connect();
    await client.query('select 1');
    return { ok: true };
  } catch (err) {
    return { ok: false, code: errorCode(err) };
  } finally {
    await client.end().catch(() => undefined);
  }
}
