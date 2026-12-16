import pg from 'pg';

/**
 * Healthcheck container, deployer (`/opt/dompetku/bin/deploy`) dan UptimeRobot.
 * Memuat status dan SHA build (BUILD_SHA dari Dockerfile); tanpa rahasia. Bila `DATABASE_URL`
 * terpasang, ikut menjalankan `select 1` dengan batas waktu pendek; DB gagal = 503 tanpa detail
 * galat (kegagalan dicatat ke log server). Tanpa `DATABASE_URL` (mode prototipe) cek DB dilewati.
 */
export const dynamic = 'force-dynamic';

const SHA = /^[0-9a-f]{7,40}$/;
const DB_TIMEOUT_MS = 2_000;

let pool: pg.Pool | undefined;

function healthPool(url: string): pg.Pool {
  // Pool kecil sendiri agar cek kesehatan tidak berebut koneksi dengan pool aplikasi.
  pool ??= new pg.Pool({
    connectionString: url,
    max: 1,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: DB_TIMEOUT_MS,
    query_timeout: DB_TIMEOUT_MS,
    statement_timeout: DB_TIMEOUT_MS,
  });
  return pool;
}

async function dbOk(): Promise<boolean> {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) return true;
  try {
    await healthPool(url).query('select 1');
    return true;
  } catch (e) {
    console.error('health: cek database gagal', e instanceof Error ? e.name : 'error');
    return false;
  }
}

export async function GET(): Promise<Response> {
  const raw = process.env.BUILD_SHA ?? '';
  const sha = SHA.test(raw) ? raw : 'dev';
  const ok = await dbOk();
  return Response.json(
    { status: ok ? 'ok' : 'error', sha },
    { status: ok ? 200 : 503, headers: { 'Cache-Control': 'no-store' } },
  );
}
