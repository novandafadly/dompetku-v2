import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pools } from '../db';

const m = vi.hoisted(() => ({
  withUser: vi.fn(),
  readWaEnv: vi.fn(),
  query: vi.fn(),
}));

vi.mock('../db', () => ({ withUser: m.withUser }));
// Batas laju kode tautan di DB (0162): di sini disimulasikan per user dengan jatah 10 per jam.
const hits = vi.hoisted(() => new Map<string, number>());
vi.mock('../ratelimit-db', () => ({
  createDbRateLimiter: () => ({
    allow: (uid: string) => {
      const n = (hits.get(uid) ?? 0) + 1;
      if (n > 10) return Promise.resolve(false);
      hits.set(uid, n);
      return Promise.resolve(true);
    },
    release: () => Promise.resolve(),
  }),
}));
vi.mock('./config', () => ({ readWaEnv: m.readWaEnv }));

import {
  createWaLinkCode,
  loadWaLink,
  maskPhone,
  unlinkWa,
  WaDisabledError,
  WaRateLimitedError,
  type WaCtx,
} from './link';

const POOLS = { auth: {}, app: { tag: 'app' } } as unknown as Pools;
const USER = '11111111-1111-4111-8111-111111111111';
const ctx: WaCtx = { pools: POOLS, userId: USER };
const ENV = { botNumber: '+62 811 0000 111' };
const BOT = '628110000111';

beforeEach(() => {
  vi.clearAllMocks();
  hits.clear();
  m.readWaEnv.mockReturnValue(ENV);
  m.withUser.mockImplementation((_pool: unknown, _uid: string, fn: (c: unknown) => unknown) =>
    fn({ query: m.query }),
  );
});

describe('maskPhone', () => {
  it('Indonesia: +62 812••••89', () => {
    expect(maskPhone('+6281234567889')).toBe('+62 812••••89');
    expect(maskPhone('+628111222333')).toBe('+62 811••••33');
  });
  it('kode negara lain: dua digit awal dan dua akhir', () => {
    expect(maskPhone('+14155550123')).toBe('+14 ••••23');
  });
  it('bukan E.164: tidak menampilkan apa pun dari nilainya', () => {
    expect(maskPhone('081234567889')).toBe('••••');
    expect(maskPhone('')).toBe('••••');
  });
  it('tidak pernah memuat sembilan digit tengah nomor', () => {
    const masked = maskPhone('+6281234567889');
    expect(masked).not.toContain('34567');
    expect(masked).not.toContain('6281234567889');
  });
});

/** Jawaban kueri `loadWaLink`: baris tautan, lalu tanda WhatsApp rumah tangga. */
function tautan(rows: { phone_e164: string }[], waEnabled = true): void {
  m.query.mockImplementation((sql: string) =>
    Promise.resolve(
      sql.includes('app.households') ? { rows: [{ wa_enabled: waEnabled }] } : { rows },
    ),
  );
}

describe('loadWaLink', () => {
  it('fitur mati (readWaEnv null): off, tanpa menyentuh DB', async () => {
    m.readWaEnv.mockReturnValue(null);
    expect(await loadWaLink(ctx)).toEqual({ state: 'off' });
    expect(m.withUser).not.toHaveBeenCalled();
  });

  it('konfigurasi setengah jadi (EnvError): dianggap mati, tidak melempar', async () => {
    m.readWaEnv.mockImplementation(() => {
      throw new Error('Variabel lingkungan X wajib diisi');
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(await loadWaLink(ctx)).toEqual({ state: 'off' });
    // Satu baris kode mesin; pesan galat (bisa menyebut nama/nilai env) tidak dicatat.
    expect(warn.mock.calls).toEqual([['[wa] config_error']]);
    warn.mockRestore();
  });

  it('fitur mati atau menyala normal: tanpa log', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    m.readWaEnv.mockReturnValueOnce(null);
    await loadWaLink(ctx);
    tautan([]);
    await loadWaLink(ctx);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('rumah tangga tanpa WhatsApp (0172): off walau server menyala dan nomor sudah ada', async () => {
    tautan([{ phone_e164: '+6281234567889' }], false);
    expect(await loadWaLink(ctx)).toEqual({ state: 'off' });
  });

  it('belum terhubung: unlinked + nomor bot', async () => {
    tautan([]);
    expect(await loadWaLink(ctx)).toEqual({ state: 'unlinked', botNumber: BOT });
  });

  it('nomor bot kosong atau tak sah, belum terhubung: nobot (tanpa Hubungkan)', async () => {
    tautan([]);
    m.readWaEnv.mockReturnValue({ botNumber: null });
    expect(await loadWaLink(ctx)).toEqual({ state: 'nobot' });
    m.readWaEnv.mockReturnValue({ botNumber: 'abc' });
    expect(await loadWaLink(ctx)).toEqual({ state: 'nobot' });
  });

  it('nomor bot kosong tapi sudah terhubung: tetap linked agar bisa diputus', async () => {
    tautan([{ phone_e164: '+6281234567889' }]);
    m.readWaEnv.mockReturnValue({ botNumber: null });
    expect(await loadWaLink(ctx)).toEqual({
      state: 'linked',
      masked: '+62 812••••89',
      botNumber: null,
    });
  });

  it('terhubung: hanya versi tersamar yang keluar, lewat withUser pool app', async () => {
    tautan([{ phone_e164: '+6281234567889' }]);
    const res = await loadWaLink(ctx);
    expect(res).toEqual({ state: 'linked', masked: '+62 812••••89', botNumber: BOT });
    expect(JSON.stringify(res)).not.toContain('6281234567889');
    expect(m.withUser).toHaveBeenCalledWith(POOLS.app, USER, expect.any(Function));
    // Kueri tanpa filter user: RLS baris sendiri yang membatasi, bukan parameter dari luar.
    expect(m.query.mock.calls[0]?.[0]).toMatch(/from app\.wa_links/);
    expect(m.query.mock.calls[0]).toHaveLength(1);
    // Tanda WhatsApp rumah tangga dibaca lewat ruang Pribadi sendiri (RLS), tanpa id dari luar.
    expect(m.query.mock.calls[1]?.[0]).toMatch(/from app\.spaces s join app\.households h/);
  });
});

describe('createWaLinkCode', () => {
  it('memanggil api.wa_create_link_code lewat withUser dan memvalidasi hasil', async () => {
    m.query.mockResolvedValue({
      rows: [{ r: { code: 'K7M2QX', expires_at: '2026-11-10T01:00:00+00:00' } }],
    });
    expect(await createWaLinkCode(ctx)).toEqual({
      code: 'K7M2QX',
      expiresAt: '2026-11-10T01:00:00.000Z',
    });
    expect(m.withUser).toHaveBeenCalledWith(POOLS.app, USER, expect.any(Function));
    expect(m.query).toHaveBeenCalledWith('select api.wa_create_link_code() as r');
  });

  it('fitur mati: WaDisabledError, DB tidak disentuh', async () => {
    m.readWaEnv.mockReturnValue(null);
    await expect(createWaLinkCode(ctx)).rejects.toBeInstanceOf(WaDisabledError);
    expect(m.withUser).not.toHaveBeenCalled();
  });

  it('nomor bot belum diatur: ditolak seperti mati', async () => {
    m.readWaEnv.mockReturnValue({ botNumber: null });
    await expect(createWaLinkCode(ctx)).rejects.toBeInstanceOf(WaDisabledError);
    expect(m.withUser).not.toHaveBeenCalled();
  });

  it('10 kode per jam per user; user lain tidak terpengaruh', async () => {
    m.query.mockResolvedValue({
      rows: [{ r: { code: 'K7M2QX', expires_at: '2026-11-10T01:00:00+00:00' } }],
    });
    const heavy = { pools: POOLS, userId: 'user-rate-limit-1' };
    for (let i = 0; i < 10; i++) await createWaLinkCode(heavy);
    m.withUser.mockClear();
    await expect(createWaLinkCode(heavy)).rejects.toBeInstanceOf(WaRateLimitedError);
    expect(m.withUser).not.toHaveBeenCalled();
    await expect(
      createWaLinkCode({ pools: POOLS, userId: 'user-rate-limit-2' }),
    ).resolves.toBeTruthy();
  });

  it('hasil DB tak dikenali ditolak (Zod), bukan ditampilkan', async () => {
    m.query.mockResolvedValue({ rows: [{ r: { code: 'abc', expires_at: 'x' } }] });
    await expect(createWaLinkCode(ctx)).rejects.toThrow();
  });
});

describe('unlinkWa', () => {
  it('memanggil api.wa_unlink lewat withUser tanpa parameter', async () => {
    m.query.mockResolvedValue({ rows: [] });
    await unlinkWa(ctx);
    expect(m.withUser).toHaveBeenCalledWith(POOLS.app, USER, expect.any(Function));
    expect(m.query).toHaveBeenCalledWith('select api.wa_unlink()');
  });
});
