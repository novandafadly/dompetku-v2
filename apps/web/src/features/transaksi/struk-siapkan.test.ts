import { describe, expect, it } from 'vitest';
import {
  MAX_PIXELS,
  RECEIPT_TARGET_BYTES,
  planSize,
  siapkanStruk,
  type DecodedImage,
  type SiapkanEnv,
} from './struk-siapkan';

function file(type: string, size = 100): File {
  return new File([new Uint8Array(size)], 'x', { type });
}

function env(opts: {
  w?: number;
  h?: number;
  decodeNull?: boolean;
  bytes?: (w: number, h: number, q: number) => number;
  type?: string;
}): { env: SiapkanEnv; calls: [number, number, number][]; closed: () => boolean } {
  const calls: [number, number, number][] = [];
  let closed = false;
  const img: DecodedImage = {
    width: opts.w ?? 4000,
    height: opts.h ?? 3000,
    close: () => {
      closed = true;
    },
  };
  return {
    calls,
    closed: () => closed,
    env: {
      decode: () => Promise.resolve(opts.decodeNull === true ? null : img),
      encode: (_i, w, h, q) => {
        calls.push([w, h, q]);
        const n = opts.bytes ? opts.bytes(w, h, q) : 500_000;
        return Promise.resolve(new Blob([new Uint8Array(n)], { type: opts.type ?? 'image/jpeg' }));
      },
    },
  };
}

describe('planSize', () => {
  it('foto 4000x3000: sisi terpendek 1600, luas aman', () => {
    expect(planSize(4000, 3000)).toEqual({ width: 2133, height: 1600 });
  });
  it('struk panjang 1080x6000 tidak diperkecil (lebar terjaga)', () => {
    expect(planSize(1080, 6000)).toEqual({ width: 1080, height: 6000 });
  });
  it('struk sangat panjang dibatasi 6000 px tanpa mengecilkan lebar berlebihan', () => {
    expect(planSize(1200, 12000)).toEqual({ width: 600, height: 6000 });
  });
  it('tidak pernah membesarkan', () => {
    expect(planSize(300, 200)).toEqual({ width: 300, height: 200 });
  });
  it('luas dibatasi', () => {
    const { width, height } = planSize(1600, 6000);
    expect(width * height).toBeLessThanOrEqual(MAX_PIXELS);
  });
});

describe('siapkanStruk', () => {
  it('menolak tipe selain JPEG/PNG/WebP tanpa membuka berkas', async () => {
    const e = env({});
    expect(await siapkanStruk(file('image/heic'), e.env)).toEqual({ ok: false, error: 'type' });
    expect(e.calls).toHaveLength(0);
  });
  it('berkas kosong dan decode gagal = unreadable, tidak ada fallback ke foto asli', async () => {
    expect(await siapkanStruk(file('image/jpeg', 0), env({}).env)).toEqual({
      ok: false,
      error: 'unreadable',
    });
    const e = env({ decodeNull: true });
    expect(await siapkanStruk(file('image/jpeg'), e.env)).toEqual({
      ok: false,
      error: 'unreadable',
    });
  });
  it('foto kecil tetap digambar ulang (selalu satu kali encode)', async () => {
    const e = env({ w: 800, h: 600 });
    const r = await siapkanStruk(file('image/jpeg', 50_000), e.env);
    expect(r.ok).toBe(true);
    expect(e.calls).toEqual([[800, 600, 0.85]]);
    expect(e.closed()).toBe(true);
  });
  it('terlalu besar: turun kualitas dulu, lalu diperkecil, lalu lolos', async () => {
    const e = env({
      bytes: (w, _h, q) => (w > 1800 ? 3_000_000 : q > 0.7 ? 2_000_000 : 1_000_000),
    });
    const r = await siapkanStruk(file('image/png', 5_000_000), e.env);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.blob.size).toBeLessThanOrEqual(RECEIPT_TARGET_BYTES);
    expect(e.calls[0]?.[2]).toBe(0.85);
    expect(e.calls.some(([w]) => w < 2133)).toBe(true);
  });
  it('tidak muat walau sudah diperkecil sampai batas bawah = too_large', async () => {
    const e = env({ bytes: () => 9_000_000 });
    expect(await siapkanStruk(file('image/jpeg', 5_000_000), e.env)).toEqual({
      ok: false,
      error: 'too_large',
    });
    expect(e.closed()).toBe(true);
  });
  it('kanvas yang tidak menghasilkan JPEG = unreadable', async () => {
    const e = env({ type: 'image/png' });
    expect(await siapkanStruk(file('image/jpeg'), e.env)).toEqual({
      ok: false,
      error: 'unreadable',
    });
  });
  it('galat tak terduga = unreadable', async () => {
    const e: SiapkanEnv = {
      decode: () => Promise.reject(new Error('boom')),
      encode: () => Promise.resolve(null),
    };
    expect(await siapkanStruk(file('image/jpeg'), e)).toEqual({ ok: false, error: 'unreadable' });
  });
});
