import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { withUser } from '../../db';
import { rosterTx } from '../bersama';
import { getDisplayName, getProfile, updateProfileName } from '../settings';
import { createLedgerHarness, resetLedger, seedPersonas, spaceIdOf } from './harness';

/**
 * Nama panggilan sendiri (0165): `updateProfileName` menimpa nama dan initial milik pemanggil saja;
 * sapaan Beranda (`getDisplayName`) dan roster Bersama (dibaca pasangan) langsung melihat nama baru.
 */

const h = createLedgerHarness();

afterAll(async () => {
  await h.close();
});

describe('updateProfileName', () => {
  beforeEach(async () => {
    await resetLedger(h);
  });

  it('mengganti nama dan initial sendiri; sapaan dan getProfile ikut', async () => {
    const { n } = await seedPersonas(h, { farida: 'tidak_ada' });
    const ctx = { pools: h.pools, userId: n.id };
    expect(await getProfile(ctx)).toEqual({ displayName: n.name, initial: 'N' });
    const r = await updateProfileName(ctx, { name: '  rani ' });
    expect(r).toEqual({ displayName: 'rani', initial: 'R' });
    expect(await getProfile(ctx)).toEqual({ displayName: 'rani', initial: 'R' });
    expect(await getDisplayName(ctx)).toBe('rani');
  });

  it('pasangan melihat nama baru di roster Bersama tanpa masuk ulang; profil pasangan tidak berubah', async () => {
    const { n, f } = await seedPersonas(h, { farida: 'bergabung' });
    if (!f) throw new Error('persona kurang');
    await updateProfileName({ pools: h.pools, userId: n.id }, { name: 'Nova' });
    const sharedId = await spaceIdOf(h, f.id, 'shared');
    const roster = await withUser(h.pools.app, f.id, (c) =>
      rosterTx(c, { pools: h.pools, userId: f.id, spaceId: sharedId }),
    );
    expect(roster.find((m) => m.id === n.id)).toMatchObject({ name: 'Nova', initial: 'N' });
    expect(roster.find((m) => m.id === f.id)).toMatchObject({ name: f.name });
    expect(await getProfile({ pools: h.pools, userId: f.id })).toMatchObject({
      displayName: f.name,
    });
  });

  it('emoji di depan: initial satu emoji utuh; payday_day tidak tersentuh', async () => {
    const { n } = await seedPersonas(h, { farida: 'tidak_ada' });
    await h.admin.query('update app.profiles set payday_day = 25 where user_id = $1', [n.id]);
    const r = await updateProfileName({ pools: h.pools, userId: n.id }, { name: '🦊 Rubah' });
    expect(r.initial).toBe('🦊');
    const { rows } = await h.admin.query<{ payday_day: number }>(
      'select payday_day from app.profiles where user_id = $1',
      [n.id],
    );
    expect(rows[0]?.payday_day).toBe(25);
  });

  it('nama kosong, hanya spasi, 41 karakter, dan berbaris baru ditolak sebelum menyentuh DB', async () => {
    const { n } = await seedPersonas(h, { farida: 'tidak_ada' });
    const ctx = { pools: h.pools, userId: n.id };
    for (const name of ['', '   ', 'a'.repeat(41), 'Ra\nni'])
      await expect(updateProfileName(ctx, { name })).rejects.toThrow();
    expect(await getDisplayName(ctx)).toBe(n.name);
  });

  it('SQL menolak sendiri bila dilewati (defense in depth): nama 41 karakter = DK400', async () => {
    const { n } = await seedPersonas(h, { farida: 'tidak_ada' });
    await expect(
      withUser(h.pools.app, n.id, (c) =>
        c.query('select api.update_profile_name($1::text)', ['a'.repeat(41)]),
      ),
    ).rejects.toMatchObject({ code: 'DK400' });
  });

  it('akun lain tidak bisa dijangkau: fungsi tidak menerima id pengguna', async () => {
    const { n, f } = await seedPersonas(h, { farida: 'bergabung' });
    if (!f) throw new Error('persona kurang');
    await updateProfileName({ pools: h.pools, userId: f.id }, { name: 'Fara' });
    expect(await getDisplayName({ pools: h.pools, userId: n.id })).toBe(n.name);
    expect(await getDisplayName({ pools: h.pools, userId: f.id })).toBe('Fara');
  });
});
