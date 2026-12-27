// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  isPrototype: vi.fn(),
  ruangContext: vi.fn(),
  readReceiptImage: vi.fn(),
  allow: vi.fn(),
}));

class NotFoundError extends Error {
  constructor() {
    super('NEXT_NOT_FOUND');
  }
}
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new NotFoundError();
  },
  unstable_rethrow: (e: unknown) => {
    if (e instanceof NotFoundError) throw e;
  },
}));
vi.mock('@/server/env', () => ({ isPrototype: m.isPrototype }));
vi.mock('../_real/context', () => ({ ruangContext: m.ruangContext }));
vi.mock('@/server/ai/parse-receipt', () => ({
  readReceiptImage: m.readReceiptImage,
  receiptReadLimiter: { allow: m.allow },
}));

import { POST } from './route';

const CTX = { pools: {}, userId: 'u1', spaceId: 's1', ruang: 'pribadi', kind: 'personal' };
const PARAMS = { params: Promise.resolve({ ruang: 'pribadi' }) };
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const req = (body: BodyInit | null, headers: Record<string, string> = {}) =>
  new Request('https://app.test/pribadi/baca-struk', { method: 'POST', body, headers });

beforeEach(() => {
  vi.clearAllMocks();
  m.isPrototype.mockReturnValue(false);
  m.ruangContext.mockResolvedValue(CTX);
  m.allow.mockReturnValue(true);
});

describe('POST /[ruang]/baca-struk', () => {
  it('prototipe = notFound', async () => {
    m.isPrototype.mockReturnValue(true);
    await expect(POST(req(JPEG), PARAMS)).rejects.toThrow(NotFoundError);
    expect(m.readReceiptImage).not.toHaveBeenCalled();
  });

  it('cross-site = 403 sebelum sesi dibaca', async () => {
    const res = await POST(req(JPEG, { 'sec-fetch-site': 'cross-site' }), PARAMS);
    expect(res.status).toBe(403);
    expect(m.ruangContext).not.toHaveBeenCalled();
    expect(m.readReceiptImage).not.toHaveBeenCalled();
  });

  it('batas laju = 429 dengan Retry-After', async () => {
    m.allow.mockReturnValue(false);
    const res = await POST(req(JPEG), PARAMS);
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBe('3600');
    expect(m.readReceiptImage).not.toHaveBeenCalled();
  });

  it('Content-Length melebihi batas = 413 tanpa membaca body', async () => {
    const res = await POST(req(JPEG, { 'content-length': String(3 * 1024 * 1024) }), PARAMS);
    expect(res.status).toBe(413);
    expect(m.readReceiptImage).not.toHaveBeenCalled();
  });

  it('body melebihi batas tanpa Content-Length jujur = 413', async () => {
    const big = new Uint8Array(2 * 1024 * 1024 + 10);
    const res = await POST(req(big), PARAMS);
    expect(res.status).toBe(413);
    expect(m.readReceiptImage).not.toHaveBeenCalled();
  });

  it('sukses: preview, no-store, nosniff, byte diteruskan utuh', async () => {
    m.readReceiptImage.mockResolvedValue({ ok: true, preview: { amount: 5000 } });
    const res = await POST(req(JPEG), PARAMS);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ preview: { amount: 5000 } });
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(m.readReceiptImage).toHaveBeenCalledWith(CTX, JPEG);
  });

  it.each([
    ['invalid_image', 400],
    ['not_configured', 503],
    ['quota_exceeded', 429],
    ['unreadable', 422],
    ['network', 502],
  ])('galat %s = status %i, no-store', async (code, status) => {
    m.readReceiptImage.mockResolvedValue({ ok: false, code });
    const res = await POST(req(JPEG), PARAMS);
    expect(res.status).toBe(status);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toMatchObject({ error: code });
  });

  it('galat tak terduga = 502 network, log hanya kode mesin', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    m.readReceiptImage.mockRejectedValue(new Error('rahasia 87500 AAAA'));
    const res = await POST(req(JPEG), PARAMS);
    expect(res.status).toBe(502);
    expect(JSON.stringify(spy.mock.calls)).not.toMatch(/rahasia|87500|AAAA/);
  });
});
