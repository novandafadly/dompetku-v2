import { z } from 'zod';
import type { LogFn } from './log';
import { MAX_TICKERS, ProviderError, type PriceSource } from './price-source';
import type { Queryable } from './run-job';

/**
 * Hari ini (WIB, app.today) dan apakah job perlu jalan: bursa tutup (Sabtu/Minggu atau
 * app.holidays) atau run price_refresh hari ini sudah menulis harga (run 19:30 sesudah 16:30 sukses).
 * `early`: sebelum 16:15 WIB bursa belum tutup, jadi sumber hanya punya harga berjalan, bukan penutupan
 * (run jadwal yang terlewat dan baru jalan pagi hari, atau pemicu manual, tidak boleh menyimpannya sebagai
 * harga penutupan dan mengunci hari itu).
 */
const STATE_SQL = `select app.today()::text as on,
  extract(isodow from app.today()) > 5
    or exists (select 1 from app.holidays h where h.on_date = app.today()) as closed,
  exists (select 1 from jobs.job_runs r
           where r.job = 'price_refresh' and r.status = 'ok' and r.rows > 0
             and r.started_at >= app.today()::timestamp at time zone 'Asia/Jakarta') as done,
  (app.now() at time zone 'Asia/Jakarta')::time < time '16:15' as early,
  (app.now() at time zone 'Asia/Jakarta')::time >= time '09:00'
    and (app.now() at time zone 'Asia/Jakarta')::time < time '16:15' as open`;

const State = z.tuple([
  z.object({
    on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    closed: z.boolean(),
    done: z.boolean(),
    early: z.boolean(),
    open: z.boolean(),
  }),
]);
const Targets = z.array(z.object({ ticker: z.string().regex(/^[A-Z]{4}$/) })).max(10_000);
// Nilai (kode sah, harga bulat 1..10^9) divalidasi ulang jobs.price_ingest; di sini hanya bentuknya.
const Quotes = z.array(z.object({ ticker: z.string(), close: z.number() })).max(MAX_TICKERS);
const Counts = z.object({
  ok: z.number().int().min(0),
  held: z.number().int().min(0),
  rejected: z.number().int().min(0),
  skipped: z.number().int().min(0),
});
const Ingest = z.tuple([z.object({ r: Counts })]);

export class PriceShapeError extends Error {}

/**
 * `close`: run penutupan 16:30/19:30 (harga final, mengunci hari itu); `intraday`: 09:30/14:30, harga berjalan
 * bertanda sementara (ditimpa penutupan); `request`: tombol "Perbarui harga", hanya ruang yang meminta, sementara
 * bila bursa belum tutup.
 */
export type PriceMode = 'close' | 'intraday' | 'request';

const Pending = z.tuple([z.object({ n: z.boolean() })]);

/** Ada permintaan "Perbarui harga" tertunda? (poll tiap menit: tanpa job_runs dan tanpa ping bila tidak ada). */
export async function pricePending(pool: Queryable): Promise<boolean> {
  const res = Pending.safeParse(
    (await pool.query('select jobs.price_request_pending() as n')).rows,
  );
  if (!res.success) throw new PriceShapeError();
  return res.data[0].n;
}

interface Written {
  written: number;
  partial: boolean;
}

/** Sumber → price_ingest per 100 kode; mengembalikan jumlah tertulis dan apakah ada kode tanpa jawaban/ditolak. */
async function ingest(
  pool: Queryable,
  source: PriceSource,
  log: LogFn,
  on: string,
  tickers: string[],
  provisional: boolean,
  scope: 'all' | 'claimed',
): Promise<Written> {
  const total = { ok: 0, held: 0, rejected: 0, skipped: 0 };
  const answered = new Set<string>();
  for (let i = 0; i < tickers.length; i += MAX_TICKERS) {
    const chunk = tickers.slice(i, i + MAX_TICKERS);
    const quotes = Quotes.safeParse(await source.fetchClose(chunk, on));
    if (!quotes.success) throw new ProviderError('provider_shape');
    const wanted = new Set(chunk);
    const rows = quotes.data.filter((q) => wanted.has(q.ticker));
    if (rows.length === 0) continue;
    for (const q of rows) answered.add(q.ticker);
    const res = Ingest.safeParse(
      (
        await pool.query(
          'select jobs.price_ingest($1::date, $2::jsonb, $3::boolean, $4::text) as r',
          [on, JSON.stringify(rows), provisional, scope],
        )
      ).rows,
    );
    if (!res.success) throw new PriceShapeError();
    const [{ r: c }] = res.data;
    total.ok += c.ok;
    total.held += c.held;
    total.rejected += c.rejected;
    total.skipped += c.skipped;
  }
  log('price_ingested', { job: 'price_refresh', targets: tickers.length, prices: total });
  const written = total.ok + total.held;
  return {
    written,
    partial: written > 0 && (total.rejected > 0 || answered.size < tickers.length),
  };
}

/**
 * price_targets → sumber → price_ingest, per 100 kode. Mengembalikan jumlah harga tertulis (ok +
 * held) untuk job_runs.rows. Run parsial = ProviderError provider_partial. Galat penyedia dilempar sebagai ProviderError (run `failed` dengan
 * kodenya); batch yang sudah masuk tetap, harga lama tetap dipakai web.
 */
export async function refreshPrices(
  pool: Queryable,
  source: PriceSource,
  log: LogFn,
  mode: PriceMode = 'close',
): Promise<number> {
  const state = State.safeParse((await pool.query(STATE_SQL)).rows);
  if (!state.success) throw new PriceShapeError();
  const [{ on, closed, done, early, open }] = state.data;

  if (mode === 'request') return refreshRequested(pool, source, log, on, closed, early);

  if (closed || (mode === 'close' && (done || early)) || (mode === 'intraday' && !open)) {
    log('price_skipped', {
      job: mode === 'close' ? 'price_refresh' : 'price_intraday',
      reason: closed
        ? 'market_closed'
        : mode === 'intraday'
          ? 'outside_hours'
          : early
            ? 'before_close'
            : 'done_today',
    });
    return 0;
  }

  const targets = Targets.safeParse(
    (await pool.query('select ticker from jobs.price_targets()')).rows,
  );
  if (!targets.success) throw new PriceShapeError();
  const tickers = targets.data.map((t) => t.ticker);

  // Run parsial (ada kode tanpa jawaban sumber atau ditolak SQL) tidak boleh dihitung selesai: baris job_runs
  // `ok` dengan rows > 0 mengunci run 19:30. Gagal dengan kode singkat; harga yang sudah masuk tetap, dan run
  // berikutnya mengisi sisanya (harga hari itu ditimpa ulang, harga manual tidak).
  const r = await ingest(pool, source, log, on, tickers, mode === 'intraday', 'all');
  if (r.partial) throw new ProviderError('provider_partial');
  return r.written;
}

/**
 * Permintaan "Perbarui harga": klaim, ambil harga hari ini hanya untuk ruang yang meminta, lalu tutup klaim
 * apa pun hasilnya (galat penyedia tidak membuat permintaan menggantung; pengguna bisa meminta lagi sesudah
 * batas 15 menit). Hari bursa tutup: hanya menutup klaim. Sebelum 16:15 WIB harga bertanda sementara.
 */
async function refreshRequested(
  pool: Queryable,
  source: PriceSource,
  log: LogFn,
  on: string,
  closed: boolean,
  early: boolean,
): Promise<number> {
  const claimed = Targets.safeParse(
    (await pool.query('select ticker from jobs.price_request_claim()')).rows,
  );
  if (!claimed.success) throw new PriceShapeError();
  try {
    if (closed || claimed.data.length === 0) {
      log('price_skipped', {
        job: 'price_request',
        reason: closed ? 'market_closed' : 'no_targets',
      });
      return 0;
    }
    const r = await ingest(
      pool,
      source,
      log,
      on,
      claimed.data.map((t) => t.ticker),
      early,
      'claimed',
    );
    return r.written;
  } finally {
    await pool.query('select jobs.price_request_finish() as n');
  }
}
