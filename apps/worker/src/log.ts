/**
 * Log baris JSON ke stdout. Field sengaja tertutup: hanya nama job, kode galat (SQLSTATE,
 * `timeout`, `unknown`, `abandoned`, `provider_*`), id cek DQ + severity + jumlah pelanggaran, jumlah
 * baris yatim, dan jumlah harga (S14). Tidak pernah `err.message`, nominal, deskripsi, id entri,
 * email, URL, kunci penyedia, atau kode saham.
 */
export interface LogFields {
  job?: string;
  code?: string;
  status?: 'ok' | 'failed';
  check?: 'dq' | 'jobs';
  ping?: 'start' | 'ok' | 'fail';
  /** Baris `DQxx severity n` untuk cek dengan pelanggaran > 0. */
  dq?: string[];
  count?: number;
  /** Nama variabel env yang tidak valid (bukan nilainya). */
  fields?: string[];
  /** Job harga dilewati: tanpa penyedia, bursa tutup/di luar jam, harga hari ini sudah ada, atau tanpa target. */
  reason?:
    | 'no_provider'
    | 'market_closed'
    | 'done_today'
    | 'before_close'
    | 'outside_hours'
    | 'no_targets'
    | `poll_failed_${string}`;
  /** Jumlah kode yang dipegang (tanpa kodenya) dan hasil jobs.price_ingest. */
  targets?: number;
  prices?: { ok: number; held: number; rejected: number; skipped: number };
}

export type LogFn = (event: string, fields?: LogFields) => void;

export const log: LogFn = (event, fields) => {
  process.stdout.write(`${JSON.stringify({ t: new Date().toISOString(), event, ...fields })}\n`);
};
