import type { AuthenticationResponseJSON } from '@simplewebauthn/browser';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { recoveryQueue } from '../hash-queue';
import { throttleKey } from '../throttle';
import { Browser, OWNER, bootstrapOwner, createHarness, reset } from './harness';

/**
 * Keamanan masuk (CY-01, CY-04, CY-05): batas passkey gagal, antrean kode pemulihan, dan
 * pengelolaan faktor di Pengaturan.
 */

const h = createHarness();
afterAll(() => h.close());
beforeEach(async () => {
  await reset(h);
});

const BOGUS: AuthenticationResponseJSON = {
  id: 'AAAA',
  rawId: 'AAAA',
  type: 'public-key',
  clientExtensionResults: {},
  response: { clientDataJSON: 'AAAA', authenticatorData: 'AAAA', signature: 'AAAA' },
};

async function auditCount(event: string): Promise<number> {
  const r = await h.admin.query<{ n: string }>(
    'select count(*)::text as n from audit.events where event = $1',
    [event],
  );
  return Number(r.rows[0]?.n ?? 0);
}

async function failures(key: Buffer): Promise<number | null> {
  const r = await h.admin.query<{ failures: number }>(
    'select failures from auth.login_throttle where key = $1',
    [key],
  );
  return r.rows[0]?.failures ?? null;
}

describe('CY-04: passkey gagal dibatasi', () => {
  it('5 gagal dari satu IP = jeda; permintaan sesudahnya ditolak tanpa audit baru', async () => {
    const b = new Browser('198.51.100.40');
    for (let i = 0; i < 4; i++)
      expect((await h.service.passkeySignIn(b.headers(), BOGUS)).result.kind).toBe('failed');
    // Gagal ke-5 memasang jeda 1 menit dan langsung memberi tahu jedanya.
    expect((await h.service.passkeySignIn(b.headers(), BOGUS)).result.kind).toBe('throttled');
    expect(await auditCount('login_failed')).toBe(5);
    // Ditolak: tidak diverifikasi, tidak menulis audit, hitungan tidak naik.
    const key = throttleKey('passkey-gagal', 'ip', '198.51.100.40');
    const before = await failures(key);
    for (let i = 0; i < 3; i++)
      expect((await h.service.passkeySignIn(b.headers(), BOGUS)).result.kind).toBe('throttled');
    expect(await auditCount('login_failed')).toBe(5);
    expect(await failures(key)).toBe(before);
  });

  it('IP lain tidak ikut terkena jeda', async () => {
    const a = new Browser('198.51.100.41');
    for (let i = 0; i < 5; i++) await h.service.passkeySignIn(a.headers(), BOGUS);
    expect((await h.service.passkeySignIn(a.headers(), BOGUS)).result.kind).toBe('throttled');
    const other = new Browser('198.51.100.42');
    expect((await h.service.passkeySignIn(other.headers(), BOGUS)).result.kind).toBe('failed');
  });

  it('jenis batas sendiri: permintaan opsi (rl-passkey) tidak menghabiskan jatah gagal', async () => {
    const b = new Browser('198.51.100.43');
    for (let i = 0; i < 31; i++) await h.service.passkeyAuthenticationOptions(b.headers());
    expect(await h.service.passkeyAuthenticationOptions(b.headers())).toBeNull();
    const key = throttleKey('passkey-gagal', 'ip', '198.51.100.43');
    expect(await failures(key)).toBeNull();
    expect((await h.service.passkeySignIn(b.headers(), BOGUS)).result.kind).toBe('failed');
    expect(await failures(key)).toBe(1);
  });

  it('memeriksa jeda dan meminta opsi tidak menambah hitungan gagal', async () => {
    const b = new Browser('198.51.100.45');
    await h.service.passkeySignIn(b.headers(), BOGUS);
    const key = throttleKey('passkey-gagal', 'ip', '198.51.100.45');
    expect(await failures(key)).toBe(1);
    await h.service.passkeyAuthenticationOptions(b.headers());
    expect(await failures(key)).toBe(1);
  });
});

describe('CY-05: kode pemulihan lewat antrean', () => {
  /** Tahan slot antrean sampai dilepas; mengembalikan pelepas dan janji tiap pekerjaan. */
  function occupy(n: number): { release: () => void; jobs: Promise<void>[] } {
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const jobs = Array.from({ length: n }, () => recoveryQueue.run(() => gate));
    return { release, jobs };
  }

  it('antrean penuh: dijawab sibuk, tanpa audit gagal dan hitungan percobaan dikembalikan', async () => {
    const { codes } = await bootstrapOwner(h);
    // 2 berjalan + 8 menunggu = penuh.
    const { release, jobs } = occupy(10);
    const lost = new Browser('192.0.2.50');
    const key = throttleKey('recovery', 'akun', OWNER);
    const audit = await auditCount('login_failed');
    const r = await h.service.recoverySignIn(lost.headers(), OWNER, codes[0] ?? '');
    expect(r.result.kind).toBe('busy');
    expect(r.setCookie).toBeNull();
    expect(await auditCount('login_failed')).toBe(audit);
    expect(await failures(key)).toBe(0);
    const used = await h.admin.query('select 1 from auth.recovery_codes where used_at is not null');
    expect(used.rows).toHaveLength(0);
    release();
    await Promise.all(jobs);
    // Sesudah antrean lega, kode yang sama berfungsi: jalur ini tidak tertutup selamanya.
    const again = await h.service.recoverySignIn(lost.headers(), OWNER, codes[0] ?? '');
    expect(again.result.kind).toBe('ok');
  });

  it('percobaan yang menunggu giliran dilayani sesudah slot lepas (bukan ditolak)', async () => {
    const { codes } = await bootstrapOwner(h);
    const { release, jobs } = occupy(2);
    const lost = new Browser('192.0.2.51');
    const pending = h.service.recoverySignIn(lost.headers(), OWNER, codes[1] ?? '');
    await new Promise((r) => setTimeout(r, 100));
    expect(recoveryQueue.pending).toBe(1);
    release();
    await Promise.all(jobs);
    expect((await pending).result.kind).toBe('ok');
  });

  it('kode salah tetap dihitung gagal; kode lama (hash yang sama) tetap diterima', async () => {
    const { codes } = await bootstrapOwner(h);
    const bad = await h.service.recoverySignIn(
      new Browser('192.0.2.52').headers(),
      OWNER,
      'AAAAA-AAAAA',
    );
    expect(bad.result.kind).toBe('invalid');
    expect(await failures(throttleKey('recovery', 'akun', OWNER))).toBe(1);
    const ok = await h.service.recoverySignIn(
      new Browser('192.0.2.53').headers(),
      OWNER,
      codes[2] ?? '',
    );
    expect(ok.result.kind).toBe('ok');
  });
});
