import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Sifat keamanan yang dijaga (tanpa membandingkan waktu dinding, yang peka pada mesin CI sibuk):
 * - respons tidak menunggu penyedia email: mailer ditahan sampai tes selesai, respons harus sudah
 *   kembali selagi pengiriman belum selesai;
 * - jalur email terdaftar dan tidak terdaftar menjalankan jumlah verifikasi/hash yang sama: dihitung
 *   lewat pembungkus pass-through di sekitar fungsi hash sungguhan.
 */
const calls = vi.hoisted(() => ({ hash: 0, verify: 0 }));
vi.mock('better-auth/crypto', async (orig) => {
  const actual = await orig<typeof import('better-auth/crypto')>();
  return {
    ...actual,
    hashPassword: (p: string) => {
      calls.hash += 1;
      return actual.hashPassword(p);
    },
  };
});
vi.mock('../recovery-codes', async (orig) => {
  const actual = await orig<typeof import('../recovery-codes')>();
  return {
    ...actual,
    verifyRecoveryCode: (code: string, hash: string) => {
      calls.verify += 1;
      return actual.verifyRecoveryCode(code, hash);
    },
  };
});

import type { Mailer } from '../mailer';
import { Browser, OWNER, PASSWORD, bootstrapOwner, createHarness, reset } from './harness';

/** Mailer yang tidak pernah selesai sampai `release()`: respons yang menunggunya akan menggantung. */
const gate = { settled: 0 };
const waiters: (() => void)[] = [];
function release(): void {
  for (const w of waiters.splice(0)) w();
}
const held: Mailer = {
  send: () =>
    new Promise<void>((resolve) => {
      waiters.push(() => {
        gate.settled += 1;
        resolve();
      });
    }),
};
const h = createHarness(held);
afterAll(async () => {
  release();
  await h.close();
});
beforeEach(async () => {
  await reset(h);
  calls.hash = 0;
  calls.verify = 0;
  gate.settled = 0;
});

describe('respons seragam (tanpa menunggu email, jumlah hash sama)', () => {
  it('lupa kata sandi: email terdaftar dan tidak kembali tanpa menunggu pengiriman email', async () => {
    await bootstrapOwner(h);
    gate.settled = 0;
    const known = await h.service.requestPasswordReset(new Browser('192.0.2.1').headers(), OWNER);
    // Pengiriman sudah dimulai (tercatat) tetapi belum selesai saat respons kembali.
    expect(h.mailer.sent.at(-1)?.subject).toMatch(/Atur ulang/);
    expect(gate.settled).toBe(0);
    const before = h.mailer.sent.length;
    const unknown = await h.service.requestPasswordReset(
      new Browser('192.0.2.2').headers(),
      'siapa@example.test',
    );
    expect(known).toEqual(unknown);
    expect(h.mailer.sent).toHaveLength(before);
    expect(gate.settled).toBe(0);
  });

  it('akun pertama: owner_email dan email lain sama-sama menghitung hash, tanpa menunggu email', async () => {
    const other = await h.service.signUpOwner(
      new Browser('192.0.2.3').headers(),
      'X',
      'orang@example.test',
      PASSWORD,
    );
    // Jalur email lain menjalankan hash kata sandi (bukan langsung kembali) dan tidak menunggu email.
    expect(calls.hash).toBe(1);
    expect(gate.settled).toBe(0);
    const owner = await h.service.signUpOwner(
      new Browser('192.0.2.4').headers(),
      'N',
      OWNER,
      PASSWORD,
    );
    expect(h.mailer.sent.at(-1)?.subject).toMatch(/Konfirmasi email/);
    expect(gate.settled).toBe(0);
    expect(owner).toEqual(other);
  });

  it('kode pemulihan: email terdaftar dan tidak menjalankan jumlah verifikasi yang sama', async () => {
    await bootstrapOwner(h);
    calls.verify = 0;
    await h.service.recoverySignIn(new Browser('192.0.2.10').headers(), OWNER, 'AAAAA-AAAAA');
    const known = calls.verify;
    calls.verify = 0;
    await h.service.recoverySignIn(
      new Browser('192.0.2.11').headers(),
      'siapa@example.test',
      'AAAAA-AAAAA',
    );
    const unknown = calls.verify;
    expect(known).toBeGreaterThanOrEqual(10);
    expect(unknown).toBe(known);
  });
});
