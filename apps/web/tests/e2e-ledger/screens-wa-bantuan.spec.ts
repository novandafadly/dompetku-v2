import { mkdir } from 'node:fs/promises';
import { asUser, spaceOf } from '../e2e-auth/helpers';
import { expect, test } from './fixtures';
import { OWNER } from './global-setup';

/**
 * Screenshot halaman WhatsApp (state Terhubung) untuk Delivery Gate. Bukan tes regresi: dilewati
 * kecuali `SHOTS_DIR` diisi. `SHOTS_DIR=... playwright test -c playwright.ledger.config.ts screens-wa-bantuan`
 */
const DIR = process.env.SHOTS_DIR;
test.skip(DIR === undefined, 'screenshot hanya dengan SHOTS_DIR');
test.describe.configure({ mode: 'serial' });
test.setTimeout(240_000);

test('hubungkan nomor', async () => {
  const { uid } = await spaceOf(OWNER, 'personal');
  const [code] = await asUser<{ r: { code: string } }>(
    uid,
    'select api.wa_create_link_code() as r',
    [],
  );
  // Bila zz-wa-pengingat sudah menghubungkan nomor yang sama, konfirmasi ulang boleh gagal.
  await asUser(uid, 'select api.wa_confirm_link($1, $2)', [code?.r.code, '+6281234500001']).catch(
    () => undefined,
  );
});

for (const theme of ['dark', 'light'] as const) {
  for (const w of [360, 390] as const) {
    test(`whatsapp terhubung ${theme} ${String(w)}`, async ({ browser, ownerState }) => {
      const context = await browser.newContext({
        storageState: ownerState,
        viewport: { width: w, height: 800 },
        reducedMotion: 'reduce',
        baseURL: 'http://localhost:3301',
      });
      const page = await context.newPage();
      await page.goto(`/pribadi/whatsapp?theme=${theme}`);
      await expect(page.getByRole('region', { name: 'Bot WhatsApp' })).toBeVisible();
      await page.waitForLoadState('networkidle');
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(400);
      const h = await page.evaluate(() => document.documentElement.scrollHeight);
      await page.setViewportSize({ width: w, height: Math.min(Math.max(h, 800), 2400) });
      await page.waitForTimeout(250);
      await mkdir(DIR ?? '', { recursive: true });
      await page.screenshot({ path: `${DIR ?? ''}/wa-${theme}-${String(w)}.png` });
      await context.close();
    });
  }
}
