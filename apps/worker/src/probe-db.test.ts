import { describe, expect, it } from 'vitest';
import { probeDb, type ProbeClient } from './probe-db';

const client = (over: Partial<ProbeClient> = {}): ProbeClient => ({
  connect: () => Promise.resolve(),
  query: () => Promise.resolve(),
  end: () => Promise.resolve(),
  ...over,
});

describe('probeDb', () => {
  it('koneksi dan select 1 berhasil = ok', async () => {
    const calls: string[] = [];
    const r = await probeDb('postgres://x', () =>
      client({
        query: (sql) => {
          calls.push(sql);
          return Promise.resolve();
        },
      }),
    );
    expect(r).toEqual({ ok: true });
    expect(calls).toEqual(['select 1']);
  });

  it('password salah (28P01) = kode SQLSTATE saja, tanpa pesan', async () => {
    const err = Object.assign(new Error('password authentication failed for user "w@db"'), {
      code: '28P01',
    });
    const r = await probeDb('postgres://x', () => client({ connect: () => Promise.reject(err) }));
    expect(r).toEqual({ ok: false, code: '28P01' });
    expect(JSON.stringify(r)).not.toContain('password');
  });

  it('end() tetap dipanggil dan galatnya tidak mengubah hasil', async () => {
    let ended = false;
    const r = await probeDb('postgres://x', () =>
      client({
        query: () => Promise.reject(new Error('boom')),
        end: () => {
          ended = true;
          return Promise.reject(new Error('end gagal'));
        },
      }),
    );
    expect(ended).toBe(true);
    expect(r.ok).toBe(false);
  });

  it('galat saat membuat klien (konfigurasi/TLS tidak sah) = gagal dengan kode, bukan melempar', async () => {
    const err = Object.assign(new Error('ENOENT: tidak ada berkas CA'), { code: 'ENOENT' });
    const r = await probeDb('postgres://x', () => {
      throw err;
    });
    expect(r).toEqual({ ok: false, code: 'ENOENT' });
  });

  it('galat TLS/jaringan memakai kode Node-nya, tanpa pesan', async () => {
    const e = Object.assign(new Error('self-signed https://rahasia-host'), {
      code: 'DEPTH_ZERO_SELF_SIGNED_CERT',
    });
    const r = await probeDb('postgres://x', () => client({ connect: () => Promise.reject(e) }));
    expect(r).toEqual({ ok: false, code: 'DEPTH_ZERO_SELF_SIGNED_CERT' });
  });
});
