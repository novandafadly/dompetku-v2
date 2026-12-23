import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createDbRateLimiter } from '../../ratelimit-db';
import { createLedgerHarness, resetLedger, seedPersonas, type Persona } from './harness';

/**
 * BUG-06 (0162): batas laju di DB lewat `createDbRateLimiter`. Hitungan bertahan lewat "restart"
 * (limiter baru + pool baru, state hanya di DB), terpisah per user dan bucket, dan `release`
 * mengembalikan satu jatah. Aturan SQL-nya diuji pgTAP 59.
 */

const h = createLedgerHarness();
let n: Persona;
let f: Persona;

afterAll(async () => {
  await h.close();
});

beforeEach(async () => {
  await resetLedger(h);
  const p = await seedPersonas(h);
  n = p.n;
  if (p.f === null) throw new Error('persona F tidak ada');
  f = p.f;
});

describe('batas laju DB', () => {
  it('bertahan lewat restart: limiter baru melihat hit limiter lama', async () => {
    const a = createDbRateLimiter('export', () => h.pools);
    for (let i = 0; i < 10; i++) expect(await a.allow(n.id)).toBe(true);
    const restarted = createDbRateLimiter('export', () => h.pools);
    expect(await restarted.allow(n.id)).toBe(false);
    expect(await restarted.allow(f.id)).toBe(true);
  });

  it('release mengembalikan satu jatah; bucket terpisah', async () => {
    const e = createDbRateLimiter('export', () => h.pools);
    for (let i = 0; i < 10; i++) await e.allow(n.id);
    expect(await e.allow(n.id)).toBe(false);
    await e.release(n.id);
    expect(await e.allow(n.id)).toBe(true);
    expect(await e.allow(n.id)).toBe(false);
    expect(await createDbRateLimiter('receipt_upload', () => h.pools).allow(n.id)).toBe(true);
  });

  it('paralel tidak melewati batas', async () => {
    const e = createDbRateLimiter('export', () => h.pools);
    const r = await Promise.all(Array.from({ length: 25 }, () => e.allow(n.id)));
    expect(r.filter(Boolean)).toHaveLength(10);
  });
});
