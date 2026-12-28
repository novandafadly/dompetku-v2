// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import { beforeEach, describe, expect, it } from 'vitest';

type Handler = (event: Record<string, unknown>) => void;
interface FakeRes {
  status: number;
  type: string;
  redirected: boolean;
  url: string;
  headers: Headers;
}

const SRC = readFileSync(join(process.cwd(), 'public/sw.js'), 'utf8');
const ORIGIN = 'https://dompetku.test';

function html(path: string, extra: Partial<FakeRes> = {}): FakeRes {
  return {
    status: 200,
    type: 'basic',
    redirected: false,
    url: ORIGIN + path,
    headers: new Headers({ 'content-type': 'text/html; charset=utf-8' }),
    ...extra,
  };
}

function boot() {
  const handlers = new Map<string, Handler>();
  const store = new Map<string, Map<string, FakeRes>>();
  const fetches: { url: string; resolve: (r: FakeRes) => void; signal?: AbortSignal }[] = [];
  const cacheOf = (name: string) => {
    const m: Map<string, FakeRes> = store.get(name) ?? new Map<string, FakeRes>();
    store.set(name, m);
    const urlOf = (r: unknown) => (typeof r === 'string' ? r : (r as { url: string }).url);
    return {
      put: (r: unknown, res: FakeRes) => {
        m.set(urlOf(r), res);
        return Promise.resolve();
      },
      match: (r: unknown) => Promise.resolve(m.get(urlOf(r))),
      keys: () => Promise.resolve([...m.keys()].map((url) => ({ url }))),
      delete: (r: unknown) => Promise.resolve(m.delete(urlOf(r))),
    };
  };
  const ctx = {
    self: {
      location: { origin: ORIGIN },
      addEventListener: (t: string, h: Handler) => handlers.set(t, h),
      skipWaiting: () => Promise.resolve(),
      clients: { claim: () => Promise.resolve() },
    },
    caches: {
      open: (n: string) => Promise.resolve(cacheOf(n)),
      keys: () => Promise.resolve([...store.keys()]),
      delete: (n: string) => Promise.resolve(store.delete(n)),
    },
    fetch: (input: unknown, init?: { signal?: AbortSignal }) =>
      new Promise<FakeRes>((resolve, reject) => {
        const url = typeof input === 'string' ? input : (input as { url: string }).url;
        fetches.push({ url, resolve, ...(init?.signal ? { signal: init.signal } : {}) });
        init?.signal?.addEventListener('abort', () => {
          reject(new Error('abort'));
        });
      }),
    Request,
    Response,
    Headers,
    URL,
    AbortController,
    setTimeout,
    clearTimeout,
    Promise,
    Date,
    Number,
  };
  vm.runInNewContext(SRC, ctx);
  const waits: Promise<unknown>[] = [];
  const dispatch = (type: string, event: Record<string, unknown>) => {
    handlers.get(type)?.({ ...event, waitUntil: (p: Promise<unknown>) => waits.push(p) });
  };
  const done = new Set<unknown>();
  /** Selesaikan setiap fetch yang tertunda (juga yang muncul berikutnya) lewat `make`. */
  const settleAll = async (make: (url: string) => FakeRes, skip = 0) => {
    for (let round = 0; round < 6; round += 1) {
      for (const f of fetches.slice(skip)) {
        if (done.has(f)) continue;
        done.add(f);
        f.resolve(make(new URL(f.url, ORIGIN).pathname));
      }
      for (let i = 0; i < 5; i += 1) await new Promise((r) => setTimeout(r, 0));
    }
  };
  const flush = async () => {
    for (let i = 0; i < 5; i += 1) await new Promise((r) => setTimeout(r, 0));
  };
  return { store, fetches, dispatch, waits, flush, settleAll };
}

function actionPost(path: string) {
  let responded: Promise<unknown> = Promise.resolve();
  const event = {
    request: new Request(ORIGIN + path, { method: 'POST', headers: { 'Next-Action': 'abc' } }),
    respondWith: (p: Promise<unknown>) => {
      responded = p;
    },
  };
  return { event, responded: () => responded };
}

describe('sw.js: salinan halaman sesudah tulis', () => {
  let sw: ReturnType<typeof boot>;
  beforeEach(() => {
    sw = boot();
  });

  it('tulis berhasil: salinan ruang itu dibuang dan Beranda diambil ulang di latar', async () => {
    const c = new Map<string, FakeRes>();
    c.set(ORIGIN + '/pribadi/transaksi', html('/pribadi/transaksi'));
    c.set(ORIGIN + '/pribadi/beranda', html('/pribadi/beranda'));
    sw.store.set('dompetku-pages-v1', c);
    const { event, responded } = actionPost('/pribadi/beranda');
    sw.dispatch('fetch', event);
    await sw.flush();
    // Respons action itu sendiri.
    sw.fetches[0]?.resolve({ ...html('/pribadi/beranda'), ok: true } as FakeRes);
    await responded();
    await sw.flush();
    expect([...c.keys()]).not.toContain(ORIGIN + '/pribadi/transaksi');
    const refill = sw.fetches.filter((f) => f.url.endsWith('/beranda'));
    expect(refill.length).toBeGreaterThan(0);
  });

  it('Keluar saat pengambilan latar berjalan: hasilnya tidak ditulis ke cache', async () => {
    const c = new Map<string, FakeRes>();
    c.set(ORIGIN + '/pribadi/beranda', html('/pribadi/beranda'));
    sw.store.set('dompetku-pages-v1', c);
    const { event, responded } = actionPost('/pribadi/beranda');
    sw.dispatch('fetch', event);
    await sw.flush();
    sw.fetches[0]?.resolve({ ...html('/pribadi/beranda'), ok: true } as FakeRes);
    await responded();
    await sw.flush();
    expect(sw.fetches.length).toBeGreaterThan(1);
    // Pengguna keluar: pesan dari klien.
    let replied = false;
    sw.dispatch('message', {
      data: { type: 'CLEAR_USER_CACHES' },
      ports: [
        {
          postMessage: () => {
            replied = true;
          },
        },
      ],
    });
    await sw.flush();
    expect(replied).toBe(true);
    // Pengambilan yang tertunda selesai sesudah itu.
    await sw.settleAll((p) => html(p), 1);
    await Promise.allSettled(sw.waits);
    expect([...(sw.store.get('dompetku-pages-v1')?.keys() ?? [])]).toEqual([]);
  });

  it('pengambilan latar dialihkan ke /masuk (sesi habis): cache dikosongkan', async () => {
    const c = new Map<string, FakeRes>();
    c.set(ORIGIN + '/pribadi/transaksi', html('/pribadi/transaksi'));
    sw.store.set('dompetku-pages-v1', c);
    const { event, responded } = actionPost('/pribadi/beranda');
    sw.dispatch('fetch', event);
    await sw.flush();
    sw.fetches[0]?.resolve({ ...html('/pribadi/beranda'), ok: true } as FakeRes);
    await responded();
    await sw.flush();
    await sw.settleAll(() => html('/masuk', { redirected: true }), 1);
    await Promise.allSettled(sw.waits);
    expect(sw.store.has('dompetku-pages-v1')).toBe(false);
  });
});
