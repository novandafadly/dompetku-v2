import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const h = vi.hoisted(() => ({
  prototype: false,
  order: [] as string[],
  redirected: null as string | null,
}));

vi.mock('@/server/env', () => ({ isPrototype: () => h.prototype }));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
  redirect: (to: string) => {
    h.redirected = to;
    throw new Error('NEXT_REDIRECT');
  },
}));
vi.mock('../../_real/context', () => ({
  ruangContext: () => {
    h.order.push('gerbang');
    return Promise.resolve({ ruang: 'pribadi', userId: 'u1', spaceId: 's1', kind: 'personal' });
  },
}));

import Page from './page';

const go = (searchParams: Record<string, string>) =>
  Page({
    params: Promise.resolve({ ruang: 'pribadi' }),
    searchParams: Promise.resolve(searchParams),
  });

beforeEach(() => {
  h.prototype = false;
  h.order.length = 0;
  h.redirected = null;
});

describe('page /[ruang]/rencana/kalender (dialihkan ke Rencana > Tagihan)', () => {
  it('prototipe = 404 tanpa memanggil gerbang', async () => {
    h.prototype = true;
    await expect(go({})).rejects.toThrow('NEXT_NOT_FOUND');
    expect(h.order).toEqual([]);
  });

  it('mode nyata: gerbang dulu, lalu alihkan ke ?bagian=tagihan', async () => {
    await expect(go({})).rejects.toThrow('NEXT_REDIRECT');
    expect(h.order).toEqual(['gerbang']);
    expect(h.redirected).toBe('/pribadi/rencana?bagian=tagihan');
  });

  it('rentang 60 dan 90 hari dan tema terbawa; nilai asing = 30 (tanpa ?hari)', async () => {
    await expect(go({ hari: '90', theme: 'light' })).rejects.toThrow();
    expect(h.redirected).toBe('/pribadi/rencana?theme=light&bagian=tagihan&hari=90');
    await expect(go({ hari: '60' })).rejects.toThrow();
    expect(h.redirected).toBe('/pribadi/rencana?bagian=tagihan&hari=60');
    await expect(go({ hari: '999' })).rejects.toThrow();
    expect(h.redirected).toBe('/pribadi/rencana?bagian=tagihan');
  });
});
