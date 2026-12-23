import { describe, expect, it, vi } from 'vitest';
import type { Alerter } from './alert';
import { jobDef } from './jobs';
import type { LogFn } from './log';
import { refreshPrices } from './price-refresh';
import { ProviderError, StubPriceSource } from './price-source';
import { runJob, type Queryable } from './run-job';

interface DbState {
  closed?: boolean;
  done?: boolean;
  early?: boolean;
  open?: boolean;
  targets?: string[];
  /** Permintaan "Perbarui harga" tertunda dan kodenya (price_request_*). */
  pending?: boolean;
  claimed?: string[];
}

/** Pool palsu: state hari ini, price_targets, price_ingest (mencatat larik yang dikirim). */
function fakeDb(st: DbState = {}) {
  const ingested: { on: unknown; rows: unknown; provisional?: unknown; scope?: unknown }[] = [];
  const query = vi.fn((sql: string, params?: unknown[]) => {
    if (sql.includes('app.today()::text as on')) {
      return Promise.resolve({
        rows: [
          {
            on: '2026-11-10',
            closed: st.closed ?? false,
            done: st.done ?? false,
            early: st.early ?? false,
            open: st.open ?? true,
          },
        ],
      });
    }
    if (sql.includes('jobs.price_targets()')) {
      return Promise.resolve({ rows: (st.targets ?? ['BBCA']).map((ticker) => ({ ticker })) });
    }
    if (sql.includes('jobs.price_request_pending()')) {
      return Promise.resolve({ rows: [{ n: st.pending ?? false }] });
    }
    if (sql.includes('jobs.price_request_claim()')) {
      return Promise.resolve({ rows: (st.claimed ?? ['BBCA']).map((ticker) => ({ ticker })) });
    }
    if (sql.includes('jobs.price_request_finish()')) return Promise.resolve({ rows: [{ n: 1 }] });
    if (sql.includes('jobs.price_ingest')) {
      const rows = JSON.parse(String(params?.[1])) as unknown[];
      ingested.push({ on: params?.[0], rows, provisional: params?.[2], scope: params?.[3] });
      return Promise.resolve({
        rows: [{ r: { ok: rows.length, held: 0, rejected: 0, skipped: 0 } }],
      });
    }
    if (sql.includes('insert into jobs.job_runs')) return Promise.resolve({ rows: [{ id: '9' }] });
    return Promise.resolve({ rows: [] });
  });
  const pool: Queryable = { query };
  return { pool, query, ingested };
}

function capture() {
  const lines: string[] = [];
  const log: LogFn = (event, fields) => lines.push(JSON.stringify({ event, ...fields }));
  return { lines, log };
}

const quiet: LogFn = () => undefined;
const echo = () => new StubPriceSource((t) => t.map((ticker) => ({ ticker, close: 9875 })));

describe('refreshPrices', () => {
  it('price_targets → sumber (tanggal WIB) → price_ingest; rows = ok + held', async () => {
    const { pool, ingested } = fakeDb({ targets: ['BBCA', 'TLKM'] });
    const src = echo();
    const { lines, log } = capture();
    expect(await refreshPrices(pool, src, log)).toBe(2);
    expect(src.calls).toEqual([{ tickers: ['BBCA', 'TLKM'], on: '2026-11-10' }]);
    expect(ingested).toEqual([
      {
        on: '2026-11-10',
        rows: [
          { ticker: 'BBCA', close: 9875 },
          { ticker: 'TLKM', close: 9875 },
        ],
        provisional: false,
        scope: 'all',
      },
    ]);
    expect(lines).toEqual([
      JSON.stringify({
        event: 'price_ingested',
        job: 'price_refresh',
        targets: 2,
        prices: { ok: 2, held: 0, rejected: 0, skipped: 0 },
      }),
    ]);
  });

  it('lebih dari 100 kode dipecah per 100', async () => {
    const targets = Array.from({ length: 205 }, (_, i) =>
      String.fromCharCode(65 + (Math.floor(i / 26) % 26), 65 + (i % 26), 65, 65),
    );
    const { pool, ingested } = fakeDb({ targets });
    const src = echo();
    expect(await refreshPrices(pool, src, quiet)).toBe(205);
    expect(src.calls.map((c) => c.tickers.length)).toEqual([100, 100, 5]);
    expect(ingested.map((i) => (i.rows as unknown[]).length)).toEqual([100, 100, 5]);
  });

  it('bursa tutup (akhir pekan / app.holidays), belum 16:15 WIB, atau harga hari ini sudah ada → tanpa sumber', async () => {
    for (const [st, reason] of [
      [{ closed: true }, 'market_closed'],
      [{ done: true }, 'done_today'],
      [{ early: true }, 'before_close'],
    ] as const) {
      const { pool, ingested } = fakeDb(st);
      const src = echo();
      const { lines, log } = capture();
      expect(await refreshPrices(pool, src, log)).toBe(0);
      expect(src.calls).toEqual([]);
      expect(ingested).toEqual([]);
      expect(lines).toEqual([
        JSON.stringify({ event: 'price_skipped', job: 'price_refresh', reason }),
      ]);
    }
  });

  it('tanpa kode dipegang → sumber tidak dipanggil', async () => {
    const { pool } = fakeDb({ targets: [] });
    const src = echo();
    expect(await refreshPrices(pool, src, quiet)).toBe(0);
    expect(src.calls).toEqual([]);
  });

  it('kode yang tidak diminta dibuang; jawaban kosong tidak memanggil price_ingest', async () => {
    const { pool, ingested } = fakeDb({ targets: ['BBCA'] });
    await refreshPrices(
      pool,
      new StubPriceSource(() => [
        { ticker: 'BBCA', close: 1 },
        { ticker: 'ZZZZ', close: 2 },
      ]),
      quiet,
    );
    expect(ingested[0]?.rows).toEqual([{ ticker: 'BBCA', close: 1 }]);
    const empty = fakeDb({ targets: ['BBCA'] });
    expect(await refreshPrices(empty.pool, new StubPriceSource(() => []), quiet)).toBe(0);
    expect(empty.ingested).toEqual([]);
  });

  it('run parsial (sebagian kode tanpa jawaban) → provider_partial; harga yang masuk tetap', async () => {
    const { pool, ingested } = fakeDb({ targets: ['BBCA', 'TLKM'] });
    const part = new StubPriceSource(() => [{ ticker: 'BBCA', close: 9875 }]);
    await expect(refreshPrices(pool, part, quiet)).rejects.toMatchObject({
      code: 'provider_partial',
    });
    expect(ingested).toHaveLength(1);
  });

  it('jawaban sumber berbentuk salah → provider_shape (nilai diserahkan ke validasi SQL)', async () => {
    const { pool, ingested } = fakeDb();
    const bad = new StubPriceSource(() => [{ ticker: 'BBCA', close: '9875' }] as never);
    await expect(refreshPrices(pool, bad, quiet)).rejects.toMatchObject({ code: 'provider_shape' });
    expect(ingested).toEqual([]);
  });

  it('tidak memanggil fetch global (sumber stub)', async () => {
    const spy = vi.spyOn(globalThis, 'fetch');
    await refreshPrices(fakeDb().pool, echo(), quiet);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});

describe('refreshPrices intraday dan request', () => {
  it('intraday saat bursa buka: harga sementara, semua ruang', async () => {
    const { pool, ingested } = fakeDb({ targets: ['BBCA'], open: true });
    expect(await refreshPrices(pool, echo(), quiet, 'intraday')).toBe(1);
    expect(ingested).toEqual([
      {
        on: '2026-11-10',
        rows: [{ ticker: 'BBCA', close: 9875 }],
        provisional: true,
        scope: 'all',
      },
    ]);
  });

  it('intraday: libur atau di luar 09:00–16:15 → dilewati tanpa sumber; tidak terkunci oleh done', async () => {
    for (const [st, reason] of [
      [{ closed: true }, 'market_closed'],
      [{ open: false }, 'outside_hours'],
    ] as const) {
      const { pool, ingested } = fakeDb(st);
      const src = echo();
      const { lines, log } = capture();
      expect(await refreshPrices(pool, src, log, 'intraday')).toBe(0);
      expect(src.calls).toEqual([]);
      expect(ingested).toEqual([]);
      expect(lines).toEqual([
        JSON.stringify({ event: 'price_skipped', job: 'price_intraday', reason }),
      ]);
    }
    const { pool } = fakeDb({ done: true, open: true, targets: ['BBCA'] });
    expect(await refreshPrices(pool, echo(), quiet, 'intraday')).toBe(1);
  });

  it('intraday parsial → provider_partial seperti penutupan', async () => {
    const { pool } = fakeDb({ targets: ['BBCA', 'TLKM'] });
    const part = new StubPriceSource(() => [{ ticker: 'BBCA', close: 1 }]);
    await expect(refreshPrices(pool, part, quiet, 'intraday')).rejects.toMatchObject({
      code: 'provider_partial',
    });
  });

  it('request sebelum 16:15: klaim → sumber → ingest cakupan claimed sementara → selesai', async () => {
    const { pool, ingested, query } = fakeDb({ early: true, claimed: ['BBCA', 'TLKM'] });
    const src = echo();
    expect(await refreshPrices(pool, src, quiet, 'request')).toBe(2);
    expect(src.calls).toEqual([{ tickers: ['BBCA', 'TLKM'], on: '2026-11-10' }]);
    expect(ingested).toEqual([
      {
        on: '2026-11-10',
        rows: [
          { ticker: 'BBCA', close: 9875 },
          { ticker: 'TLKM', close: 9875 },
        ],
        provisional: true,
        scope: 'claimed',
      },
    ]);
    expect(query).toHaveBeenLastCalledWith('select jobs.price_request_finish() as n');
  });

  it('request sesudah 16:15: bukan sementara', async () => {
    const { pool, ingested } = fakeDb({ early: false, claimed: ['BBCA'] });
    await refreshPrices(pool, echo(), quiet, 'request');
    expect(ingested[0]).toMatchObject({ provisional: false, scope: 'claimed' });
  });

  it('request: bursa tutup atau tanpa target → hanya menutup klaim', async () => {
    for (const st of [{ closed: true, claimed: ['BBCA'] }, { claimed: [] as string[] }]) {
      const { pool, query, ingested } = fakeDb(st);
      const src = echo();
      expect(await refreshPrices(pool, src, quiet, 'request')).toBe(0);
      expect(src.calls).toEqual([]);
      expect(ingested).toEqual([]);
      expect(query).toHaveBeenLastCalledWith('select jobs.price_request_finish() as n');
    }
  });

  it('request: galat penyedia tetap menutup klaim lalu melempar kode singkat', async () => {
    const { pool, query } = fakeDb({ claimed: ['BBCA'] });
    const src = new StubPriceSource(() => {
      throw new ProviderError('provider_timeout');
    });
    await expect(refreshPrices(pool, src, quiet, 'request')).rejects.toMatchObject({
      code: 'provider_timeout',
    });
    expect(query).toHaveBeenLastCalledWith('select jobs.price_request_finish() as n');
  });

  it('request: parsial bukan galat (bursa belum membuka candle hari ini)', async () => {
    const { pool } = fakeDb({ claimed: ['BBCA', 'TLKM'] });
    const part = new StubPriceSource(() => [{ ticker: 'BBCA', close: 1 }]);
    expect(await refreshPrices(pool, part, quiet, 'request')).toBe(1);
  });
});

function fakeAlert() {
  const pings: string[] = [];
  const alert: Alerter = {
    start: vi.fn(() => (pings.push('start'), Promise.resolve())),
    ok: vi.fn((b: string) => (pings.push(`ok:${b}`), Promise.resolve())),
    fail: vi.fn((b: string) => (pings.push(`fail:${b}`), Promise.resolve())),
  };
  return { alert, pings };
}

describe('runJob price_refresh', () => {
  const job = jobDef('price_refresh');

  it('tanpa sumber (PRICE_PROVIDER kosong) → skipped: tanpa SQL, tanpa ping', async () => {
    const { pool, query } = fakeDb();
    const { alert, pings } = fakeAlert();
    const { lines, log } = capture();
    expect(await runJob(pool, job, alert, { log })).toEqual({
      job: 'price_refresh',
      status: 'skipped',
      rows: null,
    });
    expect(query).not.toHaveBeenCalled();
    expect(pings).toEqual([]);
    expect(lines).toEqual([
      JSON.stringify({ event: 'job_skipped', job: 'price_refresh', reason: 'no_provider' }),
    ]);
  });

  it('sukses → job_runs ok dengan jumlah harga, ping ok', async () => {
    const { pool, query } = fakeDb({ targets: ['BBCA', 'TLKM'] });
    const { alert, pings } = fakeAlert();
    const res = await runJob(pool, job, alert, { log: quiet, priceSource: echo() });
    expect(res).toEqual({ job: 'price_refresh', status: 'ok', rows: 2 });
    expect(pings).toEqual(['start', 'ok:job=price_refresh']);
    expect(query).toHaveBeenCalledWith(
      "update jobs.job_runs set status = 'ok', finished_at = now(), rows = $2 where id = $1",
      ['9', 2],
    );
  });

  it('galat penyedia → failed dengan kode singkat; log, job_runs, dan ping tanpa URL/kunci', async () => {
    for (const c of ['provider_timeout', 'provider_http_4xx', 'provider_too_large'] as const) {
      const { pool, query, ingested } = fakeDb();
      const { alert, pings } = fakeAlert();
      const { lines, log } = capture();
      const src = new StubPriceSource(() => {
        throw Object.assign(new ProviderError(c), {
          cause: new Error('GET https://harga.test/v1?apikey=KUNCI-RAHASIA gagal'),
        });
      });
      const res = await runJob(pool, job, alert, { log, priceSource: src });
      expect(res).toEqual({ job: 'price_refresh', status: 'failed', code: c, rows: null });
      expect(ingested).toEqual([]);
      expect(pings).toEqual(['start', `fail:job=price_refresh code=${c}`]);
      expect(query).toHaveBeenCalledWith(
        "update jobs.job_runs set status = 'failed', finished_at = now(), error_code = $2 where id = $1",
        ['9', c],
      );
      const all = [...lines, ...pings].join('\n');
      expect(all).not.toMatch(/KUNCI|harga\.test|apikey|BBCA/);
    }
  });

  it('galat tak dikenal dari adapter → unknown, pesan tidak diteruskan', async () => {
    const { pool } = fakeDb();
    const { alert, pings } = fakeAlert();
    const { lines, log } = capture();
    const src = new StubPriceSource(() => {
      throw new Error('https://harga.test/?token=KUNCI-RAHASIA');
    });
    const res = await runJob(pool, job, alert, { log, priceSource: src });
    expect(res).toMatchObject({ status: 'failed', code: 'unknown' });
    expect([...lines, ...pings].join('\n')).not.toMatch(/KUNCI|harga\.test/);
  });
});

describe('runJob price_request', () => {
  const job = jobDef('price_request');

  it('tanpa permintaan tertunda: skipped tanpa job_runs, ping, atau log', async () => {
    const { pool, query } = fakeDb({ pending: false });
    const { alert, pings } = fakeAlert();
    const { lines, log } = capture();
    expect(await runJob(pool, job, alert, { log, priceSource: echo() })).toEqual({
      job: 'price_request',
      status: 'skipped',
      rows: null,
    });
    expect(pings).toEqual([]);
    expect(lines).toEqual([]);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('ada permintaan: job_runs ok dengan jumlah harga dan ping', async () => {
    const { pool } = fakeDb({ pending: true, early: true, claimed: ['BBCA'] });
    const { alert, pings } = fakeAlert();
    const res = await runJob(pool, job, alert, { log: quiet, priceSource: echo() });
    expect(res).toEqual({ job: 'price_request', status: 'ok', rows: 1 });
    expect(pings).toEqual(['start', 'ok:job=price_request']);
  });

  it('galat poll (DB mati): dilewati dengan satu log, tanpa ping', async () => {
    const pool: Queryable = {
      query: () => Promise.reject(Object.assign(new Error('x'), { code: '57P01' })),
    };
    const { alert, pings } = fakeAlert();
    const { lines, log } = capture();
    const res = await runJob(pool, job, alert, { log, priceSource: echo() });
    expect(res.status).toBe('skipped');
    expect(pings).toEqual([]);
    expect(lines).toEqual([
      JSON.stringify({ event: 'job_skipped', job: 'price_request', reason: 'poll_failed_57P01' }),
    ]);
  });

  it('tanpa sumber: dilewati tanpa poll', async () => {
    const { pool, query } = fakeDb({ pending: true });
    const { alert } = fakeAlert();
    expect((await runJob(pool, job, alert, { log: quiet })).status).toBe('skipped');
    expect(query).not.toHaveBeenCalled();
  });
});
