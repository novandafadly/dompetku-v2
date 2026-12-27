import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { getDisplayName } from '../settings';
import { createLedgerHarness, resetLedger, seedPersonas } from './harness';

/** Sapaan Beranda membaca `app.profiles.display_name` lewat kebijakan `own_read`: hanya baris sendiri. */

const h = createLedgerHarness();

afterAll(async () => {
  await h.close();
});

describe('getDisplayName', () => {
  beforeEach(async () => {
    await resetLedger(h);
  });

  it('mengembalikan nama akun sendiri, bukan nama pasangan', async () => {
    const { n, f } = await seedPersonas(h, { farida: 'bergabung' });
    if (!f) throw new Error('persona kurang');
    expect(await getDisplayName({ pools: h.pools, userId: n.id })).toBe(n.name);
    expect(await getDisplayName({ pools: h.pools, userId: f.id })).toBe(f.name);
    expect(n.name).not.toBe(f.name);
  });

  it('nama 40 karakter (batas kolom) dikembalikan utuh', async () => {
    const { n } = await seedPersonas(h, { farida: 'tidak_ada' });
    const panjang = 'N'.repeat(40);
    await h.admin.query('update app.profiles set display_name = $2 where user_id = $1', [
      n.id,
      panjang,
    ]);
    expect(await getDisplayName({ pools: h.pools, userId: n.id })).toBe(panjang);
  });

  it('pengguna tanpa profil menghasilkan null, bukan nama karangan', async () => {
    const { luar } = await seedPersonas(h, { farida: 'tidak_ada', luar: true });
    if (!luar) throw new Error('persona kurang');
    expect(await getDisplayName({ pools: h.pools, userId: luar.id })).toBeNull();
  });
});
