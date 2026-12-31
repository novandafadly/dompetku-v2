import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { createClaudeProvider } from './claude';
import { createGeminiProvider, receiptConfig } from './gemini';
import { getConfiguredProviders } from './config';
import { parseReceiptOutput } from './provider';
import { DEFAULT_RECEIPT_TIMEOUT_MS, LlmProviderError } from './provider';

const REQ = {
  image: { mime: 'image/jpeg' as const, base64: 'QUJD' },
  today: '2026-12-27' as const,
  categories: [{ name: 'Belanja', type: 'expense' as const }],
};
const OUT = JSON.stringify({
  type: 'expense',
  amount: 50000,
  description: 'Toko',
  walletName: null,
  categoryName: 'Belanja',
  occurredOn: '2026-12-26',
});

function okFetch(body: unknown) {
  return vi.fn(() => Promise.resolve(new Response(JSON.stringify(body), { status: 200 })));
}

describe('readReceipt: Gemini', () => {
  it('mengirim inlineData (MIME + base64) lalu teks, kunci di header, dan memvalidasi keluaran', async () => {
    const f = okFetch({ candidates: [{ content: { parts: [{ text: OUT }] } }] });
    const p = createGeminiProvider({ apiKey: 'K', fetchImpl: f });
    const out = await p.readReceipt?.(REQ);
    expect(out).toMatchObject({ amount: 50000, categoryName: 'Belanja' });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).not.toContain('K');
    expect((init.headers as Record<string, string>)['x-goog-api-key']).toBe('K');
    const body = JSON.parse(init.body as string) as {
      contents: { parts: Record<string, unknown>[] }[];
      systemInstruction: { parts: { text: string }[] };
    };
    expect(body.contents[0]?.parts[0]).toEqual({
      inlineData: { mimeType: 'image/jpeg', data: 'QUJD' },
    });
    expect(Object.keys(body.contents[0]?.parts[1] ?? {})).toEqual(['text']);
    expect(body.systemInstruction.parts[0]?.text).toMatch(/TOTAL AKHIR YANG DIBAYAR/);
  });

  it('{"error":...} = null; keluaran rusak atau berkunci asing = invalid_response', async () => {
    const mk = (text: string) =>
      createGeminiProvider({
        apiKey: 'K',
        fetchImpl: okFetch({
          candidates: [{ content: { parts: [{ text }] } }],
        }),
      });
    expect(await mk('{"error":"not_receipt"}').readReceipt?.(REQ)).toBeNull();
    await expect(mk('bukan json').readReceipt?.(REQ)).rejects.toMatchObject({
      code: 'invalid_response',
    });
    await expect(
      mk(JSON.stringify({ ...JSON.parse(OUT), aksi: 'transfer' })).readReceipt?.(REQ),
    ).rejects.toBeInstanceOf(LlmProviderError);
  });

  it('batas waktu baca struk 20 detik (teks tetap 8 detik) dan berakhir sebagai timeout', async () => {
    expect(DEFAULT_RECEIPT_TIMEOUT_MS).toBe(20_000);
    const hang = vi.fn((_u: string, init: RequestInit) => {
      return new Promise<Response>((_res, rej) => {
        init.signal?.addEventListener('abort', () => {
          rej(Object.assign(new Error('abort'), { name: 'AbortError' }));
        });
      });
    });
    const p = createGeminiProvider({
      apiKey: 'K',
      fetchImpl: hang as unknown as typeof fetch,
      receiptTimeoutMs: 20,
      timeoutMs: 5_000,
    });
    await expect(p.readReceipt?.(REQ)).rejects.toMatchObject({ code: 'timeout' });
  });
});

describe('readReceipt: Claude', () => {
  it('mengirim blok image base64 lalu teks', async () => {
    const f = okFetch({ content: [{ type: 'text', text: OUT }] });
    const p = createClaudeProvider({ apiKey: 'K', fetchImpl: f });
    const out = await p.readReceipt?.(REQ);
    expect(out).toMatchObject({ amount: 50000 });
    const [, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>)['x-api-key']).toBe('K');
    const body = JSON.parse(init.body as string) as {
      messages: { content: { type: string; source?: unknown; text?: string }[] }[];
    };
    const content = body.messages[0]?.content ?? [];
    expect(content[0]).toEqual({
      type: 'image',
      source: { type: 'base64', media_type: 'image/jpeg', data: 'QUJD' },
    });
    expect(content[1]?.type).toBe('text');
  });

  it('teks biasa tetap string (parseEntry tidak berubah)', async () => {
    const f = okFetch({ content: [{ type: 'text', text: OUT }] });
    const p = createClaudeProvider({ apiKey: 'K', fetchImpl: f });
    await p.parseEntry({ text: 'kopi 20rb', today: '2026-12-27', wallets: [], categories: [] });
    const [, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(init.body as string) as { messages: { content: unknown }[] };
    expect(typeof body.messages[0]?.content).toBe('string');
  });

  it('galat HTTP = LlmProviderError http', async () => {
    const f = vi.fn(() => Promise.resolve(new Response('x', { status: 529 })));
    const p = createClaudeProvider({ apiKey: 'K', fetchImpl: f });
    await expect(p.readReceipt?.(REQ)).rejects.toMatchObject({ code: 'http', status: 529 });
  });
});

// ---- Baca nota Gemini: model, setelan per model, cadangan ----

interface Call {
  url: string;
  gen: Record<string, unknown>;
}
const textOf = (text: string) => ({ candidates: [{ content: { parts: [{ text }] } }] });
const NOTA = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    amount: 50000,
    description: 'Toko',
    categoryName: 'Belanja',
    occurredOn: '2026-12-26',
    confidence: 'high',
    ...over,
  });

/** fetch tiruan berurutan: tiap panggilan mengambil satu langkah; mencatat URL dan generationConfig. */
function seq(steps: (() => Response | Promise<Response>)[]) {
  const calls: Call[] = [];
  const f = vi.fn((url: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string) as { generationConfig: Record<string, unknown> };
    calls.push({ url, gen: body.generationConfig });
    const step = steps[calls.length - 1];
    if (step === undefined) throw new Error('panggilan tak terduga');
    return Promise.resolve(step());
  });
  return { f: f as unknown as typeof fetch, calls };
}
const ok = (text: string) => () => new Response(JSON.stringify(textOf(text)), { status: 200 });
const http = (status: number) => () => new Response('x', { status });

describe('readReceipt Gemini: model dan setelan', () => {
  it('model utama gemini-2.5-flash: suhu 0,1, thinkingBudget terbatas, batas keluaran longgar', async () => {
    const { f, calls } = seq([ok(NOTA())]);
    const p = createGeminiProvider({ apiKey: 'K', fetchImpl: f });
    expect(await p.readReceipt?.(REQ)).toMatchObject({ amount: 50000, confidence: 'high' });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toContain('/models/gemini-2.5-flash:generateContent');
    expect(calls[0]?.gen).toMatchObject({
      temperature: 0.1,
      maxOutputTokens: 4096,
      responseMimeType: 'application/json',
      thinkingConfig: { thinkingBudget: 1024 },
    });
  });

  it('GEMINI_MODEL tidak mempengaruhi baca nota; teks tetap tanpa thinking dan 512 token', async () => {
    const { f, calls } = seq([ok(NOTA()), ok(OUT)]);
    const p = createGeminiProvider({ apiKey: 'K', model: 'gemini-3.5-flash-lite', fetchImpl: f });
    await p.readReceipt?.(REQ);
    await p.parseEntry({ text: 'kopi 20rb', today: '2026-12-27', wallets: [], categories: [] });
    expect(calls[0]?.url).toContain('/models/gemini-2.5-flash:');
    expect(calls[1]?.url).toContain('/models/gemini-3.5-flash-lite:');
    expect(calls[1]?.gen).toMatchObject({ temperature: 0, maxOutputTokens: 512 });
  });

  it('receiptConfig: model 2.x pakai thinkingBudget; Helium pakai thinkingLevel low tanpa suhu', () => {
    const h = receiptConfig('gemini-helium');
    expect(h).toMatchObject({ thinkingConfig: { thinkingLevel: 'low' }, maxOutputTokens: 4096 });
    expect('temperature' in h).toBe(false);
    expect(JSON.stringify(h)).not.toContain('thinkingBudget');
    expect(JSON.stringify(receiptConfig('gemini-2.5-flash'))).not.toContain('thinkingLevel');
  });

  it('2.5 dijawab 404: SEKALI coba Helium dengan setelan Helium, hasilnya dipakai', async () => {
    const { f, calls } = seq([http(404), ok(NOTA({ amount: 12000 }))]);
    const p = createGeminiProvider({ apiKey: 'K', fetchImpl: f });
    expect(await p.readReceipt?.(REQ)).toMatchObject({ amount: 12000 });
    expect(calls).toHaveLength(2);
    expect(calls[1]?.url).toContain('/models/gemini-helium:generateContent');
    expect(calls[1]?.gen).toMatchObject({ thinkingConfig: { thinkingLevel: 'low' } });
    expect('temperature' in (calls[1]?.gen ?? {})).toBe(false);
  });

  it.each([
    ['429', http(429)],
    ['5xx', http(503)],
    ['JSON terpotong', ok('{"amount": 5000, "descr')],
  ])('galat %s di utama: coba cadangan sekali', async (_n, step) => {
    const { f, calls } = seq([step, ok(NOTA())]);
    const p = createGeminiProvider({ apiKey: 'K', fetchImpl: f });
    expect(await p.readReceipt?.(REQ)).toMatchObject({ amount: 50000 });
    expect(calls).toHaveLength(2);
  });

  it('total tidak terbaca di utama (amount null): cadangan dicoba, total cadangan dipakai', async () => {
    const { f, calls } = seq([ok(NOTA({ amount: null, confidence: 'low' })), ok(NOTA())]);
    const p = createGeminiProvider({ apiKey: 'K', fetchImpl: f });
    expect(await p.readReceipt?.(REQ)).toMatchObject({ amount: 50000 });
    expect(calls).toHaveLength(2);
  });

  it('total tak terbaca di kedua model: bacaan parsial (toko, tanggal) dikembalikan, nominal null', async () => {
    const { f, calls } = seq([
      ok(NOTA({ amount: null, confidence: 'low' })),
      ok(NOTA({ amount: null, confidence: 'low', description: '' })),
    ]);
    const p = createGeminiProvider({ apiKey: 'K', fetchImpl: f });
    expect(await p.readReceipt?.(REQ)).toMatchObject({ amount: null, description: 'Toko' });
    expect(calls).toHaveLength(2);
  });

  it('utama tanpa total lalu cadangan gagal: bacaan parsial utama dipakai, bukan galat', async () => {
    const { f } = seq([ok(NOTA({ amount: null, confidence: 'low' })), http(500)]);
    const p = createGeminiProvider({ apiKey: 'K', fetchImpl: f });
    expect(await p.readReceipt?.(REQ)).toMatchObject({ amount: null, description: 'Toko' });
  });

  it('utama membaca sebagian (total null) lalu Helium menjawab bukan nota: bacaan parsial dipertahankan', async () => {
    const { f, calls } = seq([
      ok(NOTA({ amount: null, confidence: 'low' })),
      ok('{"error":"not_receipt"}'),
    ]);
    const p = createGeminiProvider({ apiKey: 'K', fetchImpl: f });
    expect(await p.readReceipt?.(REQ)).toMatchObject({ amount: null, description: 'Toko' });
    expect(calls).toHaveLength(2);
  });

  it('total terbaca (walau keyakinan rendah) tidak memanggil cadangan', async () => {
    const { f, calls } = seq([ok(NOTA({ confidence: 'low' }))]);
    const p = createGeminiProvider({ apiKey: 'K', fetchImpl: f });
    expect(await p.readReceipt?.(REQ)).toMatchObject({ amount: 50000, confidence: 'low' });
    expect(calls).toHaveLength(1);
  });

  it('jelas bukan nota ({"error":"not_receipt"}): null tanpa memanggil cadangan', async () => {
    const { f, calls } = seq([ok('{"error":"not_receipt"}')]);
    const p = createGeminiProvider({ apiKey: 'K', fetchImpl: f });
    expect(await p.readReceipt?.(REQ)).toBeNull();
    expect(calls).toHaveLength(1);
  });

  it('keduanya gagal: galat terakhir dilempar, tepat dua panggilan (tidak berulang)', async () => {
    const { f, calls } = seq([http(404), http(500)]);
    const p = createGeminiProvider({ apiKey: 'K', fetchImpl: f });
    await expect(p.readReceipt?.(REQ)).rejects.toMatchObject({ code: 'http', status: 500 });
    expect(calls).toHaveLength(2);
  });

  it('cadangan dimatikan (none): hanya model utama', async () => {
    const { f, calls } = seq([http(404)]);
    const p = createGeminiProvider({ apiKey: 'K', fetchImpl: f, receiptFallbackModel: 'none' });
    await expect(p.readReceipt?.(REQ)).rejects.toMatchObject({ status: 404 });
    expect(calls).toHaveLength(1);
  });

  it('sisa waktu kurang dari 3 detik: cadangan dilewati', async () => {
    const { f, calls } = seq([http(500)]);
    const p = createGeminiProvider({ apiKey: 'K', fetchImpl: f });
    await expect(p.readReceipt?.({ ...REQ, deadlineAt: Date.now() + 1_000 })).rejects.toMatchObject(
      { status: 500 },
    );
    expect(calls).toHaveLength(1);
  });

  it('model utama menggantung: berakhir timeout lalu cadangan memakai sisa waktu', async () => {
    let n = 0;
    const f = vi.fn((_u: string, init: RequestInit) => {
      n += 1;
      if (n === 1) {
        return new Promise<Response>((_res, rej) => {
          init.signal?.addEventListener('abort', () => {
            rej(Object.assign(new Error('abort'), { name: 'AbortError' }));
          });
        });
      }
      return Promise.resolve(new Response(JSON.stringify(textOf(NOTA())), { status: 200 }));
    });
    const p = createGeminiProvider({
      apiKey: 'K',
      fetchImpl: f as unknown as typeof fetch,
      receiptTimeoutMs: 20,
    });
    expect(await p.readReceipt?.({ ...REQ, deadlineAt: Date.now() + 30_000 })).toMatchObject({
      amount: 50000,
    });
    expect(n).toBe(2);
  });

  it('log hanya model, kode, dan status: tanpa isi nota atau kunci', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { f } = seq([http(404), ok(NOTA())]);
    await createGeminiProvider({ apiKey: 'RAHASIA', fetchImpl: f }).readReceipt?.(REQ);
    const logged = JSON.stringify(err.mock.calls);
    expect(logged).toContain('gemini-2.5-flash');
    expect(logged).toContain('404');
    expect(logged).not.toContain('RAHASIA');
    expect(logged).not.toContain('Toko');
    err.mockRestore();
  });

  it('env GEMINI_RECEIPT_MODEL dan GEMINI_RECEIPT_FALLBACK_MODEL dipakai oleh config', async () => {
    const { f, calls } = seq([http(404), ok(NOTA())]);
    const [p] = getConfiguredProviders(
      {
        GEMINI_API_KEY: 'K',
        GEMINI_RECEIPT_MODEL: 'gemini-2.5-pro',
        GEMINI_RECEIPT_FALLBACK_MODEL: 'gemini-x',
      },
      { fetchImpl: f },
    );
    await p?.readReceipt?.(REQ);
    expect(calls[0]?.url).toContain('/models/gemini-2.5-pro:');
    expect(calls[1]?.url).toContain('/models/gemini-x:');
  });
});

describe('parseReceiptOutput', () => {
  it('total null dan keyakinan rendah lolos; tanpa keyakinan dianggap sedang', () => {
    expect(
      parseReceiptOutput('gemini', '{"amount":null,"description":"X","confidence":"low"}'),
    ).toMatchObject({ amount: null, confidence: 'low', description: 'X' });
    expect(parseReceiptOutput('gemini', '{"amount":1000}')).toMatchObject({
      confidence: 'medium',
      description: '',
    });
  });

  it('nominal 0, negatif, atau pecahan ditolak; jenis pemasukan ditolak; kunci asing ditolak', () => {
    for (const bad of [
      '{"amount":0}',
      '{"amount":-5}',
      '{"amount":1.5}',
      '{"amount":1000,"type":"income"}',
      '{"amount":1000,"aksi":"transfer"}',
      '{"amount":1000,"confidence":"pasti"}',
    ]) {
      expect(() => parseReceiptOutput('gemini', bad)).toThrow(LlmProviderError);
    }
  });
});
