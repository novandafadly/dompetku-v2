import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { createClaudeProvider } from './claude';
import { createGeminiProvider } from './gemini';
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
    expect(body.systemInstruction.parts[0]?.text).toMatch(/TOTAL YANG HARUS DIBAYAR/);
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
