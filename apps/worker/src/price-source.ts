import { z } from 'zod';

/**
 * Sumber harga penutupan saham IDX (S14, K1). Jalur utama tetap input manual di web; sumber ini
 * hanya dipakai job price_refresh bila PRICE_PROVIDER diisi. Kode = 4 huruf kapital BEI
 * (pemetaan ke simbol penyedia urusan adapter), `on` = tanggal WIB `YYYY-MM-DD`.
 */
export interface PriceQuote {
  ticker: string;
  close: number;
}

export interface PriceSource {
  /** Paling banyak MAX_TICKERS kode per panggilan; kode tanpa harga cukup tidak dikembalikan. */
  fetchClose(tickers: readonly string[], on: string): Promise<PriceQuote[]>;
}

export const MAX_TICKERS = 100;

/**
 * Galat penyedia untuk job_runs, log, dan alert: hanya kode singkat, tanpa URL, kunci, atau isi
 * respons (pesan galat fetch bisa memuat URL lengkap).
 */
export type ProviderCode =
  | 'provider_timeout'
  | 'provider_network'
  | 'provider_http_4xx'
  | 'provider_http_5xx'
  | 'provider_too_large'
  | 'provider_shape'
  | 'provider_partial';

export class ProviderError extends Error {
  /** Status HTTP untuk galat 4xx/5xx (adapter membedakan 404 "kode tidak dikenal" dari 429/5xx); bukan bagian pesan. */
  constructor(
    readonly code: ProviderCode,
    readonly status?: number,
  ) {
    super(code);
    this.name = 'ProviderError';
  }
}

/**
 * Adapter terdaftar menurut nilai PRICE_PROVIDER (K1: Yahoo best-effort, tidak resmi). Nilai lain
 * ditolak checkConfig. Diisi di bawah, sesudah httpJson terdefinisi.
 */
export const PROVIDERS: ReadonlyMap<string, () => PriceSource> = new Map([
  ['yahoo', () => yahooSource()],
]);

export interface HttpOptions {
  /** Origin tetap penyedia (https:). Path relatif tidak bisa keluar dari origin ini. */
  base: string;
  headers?: Record<string, string>;
  fetch?: typeof fetch;
  timeoutMs?: number;
  maxBytes?: number;
}

const MAX_BYTES = 256 * 1024;

/**
 * Pembungkus fetch untuk adapter: GET JSON ke origin tetap, `redirect: 'error'`, timeout 10 s,
 * badan maks 256 KiB (dibaca bertahap, dihentikan begitu lewat), bentuk divalidasi Zod. Semua
 * kegagalan menjadi ProviderError tanpa pesan asli.
 */
export function httpJson(opts: HttpOptions) {
  const base = new URL(opts.base);
  if (base.protocol !== 'https:') throw new Error('provider_base_not_https');
  const doFetch = opts.fetch ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 10_000;
  const maxBytes = opts.maxBytes ?? MAX_BYTES;

  return async function getJson<T>(path: string, schema: z.ZodType<T>): Promise<T> {
    const url = new URL(path, base);
    // `//host/…` atau URL absolut di path akan berpindah origin.
    if (url.origin !== base.origin) throw new Error('provider_path_invalid');

    let res: Response;
    try {
      res = await doFetch(url, {
        method: 'GET',
        headers: { accept: 'application/json', ...opts.headers },
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      throw new ProviderError(isTimeout(err) ? 'provider_timeout' : 'provider_network');
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new ProviderError(
        res.status < 500 ? 'provider_http_4xx' : 'provider_http_5xx',
        res.status,
      );
    }

    let text: string;
    try {
      text = await readLimited(res, maxBytes);
    } catch (err) {
      if (err instanceof ProviderError) throw err;
      throw new ProviderError(isTimeout(err) ? 'provider_timeout' : 'provider_network');
    }
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new ProviderError('provider_shape');
    }
    const parsed = schema.safeParse(json);
    if (!parsed.success) throw new ProviderError('provider_shape');
    return parsed.data;
  };
}

function isTimeout(err: unknown): boolean {
  return err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
}

async function readLimited(res: Response, maxBytes: number): Promise<string> {
  const declared = Number(res.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await res.body?.cancel().catch(() => undefined);
    throw new ProviderError('provider_too_large');
  }
  if (!res.body) return '';
  const reader = (res.body as ReadableStream<Uint8Array>).getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new ProviderError('provider_too_large');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** Sumber palsu untuk tes (tanpa jaringan): jawaban dari fungsi, setiap panggilan dicatat. */
export class StubPriceSource implements PriceSource {
  readonly calls: { tickers: string[]; on: string }[] = [];
  constructor(
    private readonly answer: (
      tickers: readonly string[],
      on: string,
    ) => PriceQuote[] | Promise<PriceQuote[]>,
  ) {}
  async fetchClose(tickers: readonly string[], on: string): Promise<PriceQuote[]> {
    this.calls.push({ tickers: [...tickers], on });
    return this.answer(tickers, on);
  }
}

const YAHOO_BASE = 'https://query1.finance.yahoo.com';
const YAHOO_PARALLEL = 5;

const YahooChart = z.object({
  chart: z.object({
    result: z
      .array(
        z.object({
          timestamp: z.array(z.number()).optional(),
          indicators: z.object({
            quote: z.array(z.object({ close: z.array(z.number().nullable()).optional() })).min(1),
          }),
        }),
      )
      .min(1)
      .nullable(),
  }),
});

/** Tanggal WIB (UTC+7, tanpa DST) dari stempel detik Unix, `YYYY-MM-DD`. */
const wibDate = (seconds: number): string =>
  new Date((seconds + 7 * 3600) * 1000).toISOString().slice(0, 10);

/**
 * Adapter Yahoo Finance (endpoint chart tidak resmi, tanpa kunci; K1 best-effort, bisa berubah atau
 * memblokir kapan saja, jadi harga manual tetap jalur utama). Satu GET per kode (`BBCA` → `BBCA.JK`,
 * 1d, 5 hari terakhir), paling banyak 5 sekaligus. Hanya penutupan tanggal `on` (WIB) yang diambil:
 * tanggal tanpa candle atau close kosong = kode tidak dikembalikan (run jadi parsial). 404 (kode tidak
 * dikenal) dilewati; 429, 5xx, timeout, jaringan, dan bentuk tak sesuai menggagalkan run dengan kode
 * singkat. Harga dibulatkan ke rupiah utuh.
 */
export function yahooSource(opts: { fetch?: typeof fetch; base?: string } = {}): PriceSource {
  const get = httpJson({
    base: opts.base ?? YAHOO_BASE,
    ...(opts.fetch ? { fetch: opts.fetch } : {}),
    // Yahoo menolak klien tanpa User-Agent; nilai generik, tanpa identitas.
    headers: { 'user-agent': 'Mozilla/5.0 (compatible; price-refresh)' },
  });

  async function one(ticker: string, on: string): Promise<PriceQuote | undefined> {
    let body: z.infer<typeof YahooChart>;
    try {
      body = await get(`/v8/finance/chart/${ticker}.JK?range=5d&interval=1d`, YahooChart);
    } catch (err) {
      if (err instanceof ProviderError && err.status === 404) return undefined;
      throw err;
    }
    const result = body.chart.result?.[0];
    const closes = result?.indicators.quote[0]?.close;
    const stamps = result?.timestamp;
    if (!stamps || !closes) return undefined;
    // Candle terakhir yang jatuh pada tanggal WIB `on` (Yahoo kadang menyertakan candle berjalan ganda).
    for (let i = stamps.length - 1; i >= 0; i--) {
      const at = stamps[i];
      if (at === undefined || wibDate(at) !== on) continue;
      const close = closes[i];
      return typeof close === 'number' && Number.isFinite(close) && close >= 1
        ? { ticker, close: Math.round(close) }
        : undefined;
    }
    return undefined;
  }

  return {
    async fetchClose(tickers, on) {
      const out: PriceQuote[] = [];
      for (let i = 0; i < tickers.length; i += YAHOO_PARALLEL) {
        const slice = tickers.slice(i, i + YAHOO_PARALLEL);
        for (const q of await Promise.all(
          slice.map(async (t) => (/^[A-Z]{4}$/.test(t) ? one(t, on) : undefined)),
        )) {
          if (q) out.push(q);
        }
      }
      return out;
    },
  };
}
