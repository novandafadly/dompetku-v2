import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { Browser, OWNER, PASSWORD, bootstrapOwner, createHarness, reset, totp } from './harness';

// Alamat utama sesudah pindah domain (docs/ops/runbook-pindah-domain.md): semua tautan, passkey,
// dan pemeriksaan origin mengikuti BETTER_AUTH_URL/AUTH_RP_ID, bukan alamat lama.
const h = createHarness(undefined, {
  baseURL: 'https://sakuvo.id',
  rpID: 'sakuvo.id',
  emailFrom: 'Sakuvo <hello@sakuvo.id>',
});
afterAll(() => h.close());
beforeEach(() => reset(h));

function lastMailText(): string {
  const mail = h.mailer.sent.at(-1);
  if (!mail) throw new Error('tidak ada email');
  return mail.text;
}

describe('sakuvo.id sebagai alamat utama', () => {
  it('masuk dengan kata sandi lalu TOTP berhasil', async () => {
    const { secret } = await bootstrapOwner(h);
    const b = new Browser('198.51.100.20');
    const r = await h.service.signInPassword(b.headers(), OWNER, PASSWORD);
    expect(r.result.kind).toBe('totp');
    b.absorb(r.setCookie);
    expect((await h.service.verifyTotpSignIn(b.headers(), totp(secret))).result.kind).toBe('ok');
  });

  it('tautan reset kata sandi memakai https://sakuvo.id', async () => {
    await bootstrapOwner(h);
    h.mailer.sent.length = 0;
    await h.service.requestPasswordReset(new Browser().headers(), OWNER);
    const links = lastMailText().match(/https?:\/\/\S+/g) ?? [];
    expect(links.length).toBeGreaterThan(0);
    for (const l of links) expect(new URL(l).origin).toBe('https://sakuvo.id');
    expect(links.some((l) => new URL(l).pathname === '/lupa-sandi/atur')).toBe(true);
  });

  it('tautan undangan pasangan memakai https://sakuvo.id', async () => {
    const { browser: owner } = await bootstrapOwner(h);
    const state = (await h.service.session(owner.headers())).state;
    if (!state) throw new Error('pemilik tanpa sesi');
    const r = await h.service.createInvitation(
      owner.headers(),
      state.userId,
      'Novanda',
      'farida@example.test',
    );
    expect(r.kind).toBe('sent');
    const links = lastMailText().match(/https?:\/\/\S+/g) ?? [];
    expect(links.some((l) => new URL(l).origin === 'https://sakuvo.id')).toBe(true);
    expect(links.some((l) => new URL(l).pathname === '/terima-undangan')).toBe(true);
    for (const l of links) expect(l).not.toContain('novandafadly.com');
  });

  it('opsi masuk passkey memakai rpId sakuvo.id', async () => {
    const res = await h.service.passkeyAuthenticationOptions(new Browser().headers());
    expect(res).not.toBeNull();
    expect(res?.options).toMatchObject({ rpId: 'sakuvo.id' });
  });

  it('hanya sakuvo.id yang dipercaya sebagai origin (alamat lama dan host asing tidak)', () => {
    const { trustedOrigins, baseURL } = h.service.auth.options;
    expect(baseURL).toBe('https://sakuvo.id');
    expect(trustedOrigins).toEqual(['https://sakuvo.id']);
    expect(trustedOrigins).not.toContain('https://dompet.novandafadly.com');
  });
});
