import { mkdir } from 'node:fs/promises';
import { adminQuery, expect, test } from './fixtures';
import { addWallet } from './helpers';

/**
 * Screenshot Profil dan Beranda (hero) untuk Delivery Gate. Bukan tes regresi: dilewati kecuali
 * `SHOTS_DIR` diisi. `SHOTS_DIR=... playwright test -c playwright.ledger.config.ts screens-profil`
 */
const DIR = process.env.SHOTS_DIR;
test.skip(DIR === undefined, 'screenshot hanya dengan SHOTS_DIR');
test.describe.configure({ mode: 'serial' });
test.setTimeout(240_000);

const WIDTHS = [360, 390, 1280] as const;
const HALAMAN = { profil: '/pribadi/profil', beranda: '/pribadi/beranda' } as const;

test('siapkan nama dan dompet', async ({ page }) => {
  await adminQuery("update app.profiles set display_name = 'Rani', initial = 'R'");
  await addWallet(page, 'pribadi', 'BCA', 8_000_000);
});

for (const [halaman, path] of Object.entries(HALAMAN)) {
  for (const theme of ['dark', 'light'] as const) {
    for (const w of WIDTHS) {
      test(`${halaman} ${theme} ${String(w)}`, async ({ browser, ownerState }) => {
        const context = await browser.newContext({
          storageState: ownerState,
          viewport: { width: w, height: 800 },
          reducedMotion: 'reduce',
          baseURL: 'http://localhost:3301',
        });
        const page = await context.newPage();
        await page.goto(`${path}?theme=${theme}`);
        await expect(page.getByRole('main')).toBeVisible();
        await page.waitForLoadState('networkidle');
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(400);
        const h = await page.evaluate(() => document.documentElement.scrollHeight);
        await page.setViewportSize({ width: w, height: Math.min(Math.max(h, 800), 2400) });
        await page.waitForTimeout(250);
        await mkdir(DIR ?? '', { recursive: true });
        await page.screenshot({ path: `${DIR ?? ''}/${halaman}-${theme}-${String(w)}.png` });
        await context.close();
      });
    }
  }
}

/** Profil dengan nama 40 karakter (tersimpan) dan dengan pesan galat (kolom dikosongkan lalu Simpan). */
test('siapkan nama 40 karakter', async ({ page: _page }) => {
  await adminQuery(
    "update app.profiles set display_name = 'Rani Anindya Putri Wulandari Kusumawardh', initial = 'R'",
  );
});

for (const w of WIDTHS) {
  for (const varian of ['nama40', 'galat'] as const) {
    test(`profil ${varian} light ${String(w)}`, async ({ browser, ownerState }) => {
      const context = await browser.newContext({
        storageState: ownerState,
        viewport: { width: w, height: 900 },
        reducedMotion: 'reduce',
        baseURL: 'http://localhost:3301',
      });
      const page = await context.newPage();
      await page.goto('/pribadi/profil?theme=light');
      await expect(page.getByRole('main')).toBeVisible();
      await page.waitForLoadState('networkidle');
      await page.evaluate(() => document.fonts.ready);
      if (varian === 'galat') {
        await page.getByLabel('Nama panggilan').fill('');
        await page.getByRole('button', { name: 'Simpan nama' }).click();
        await expect(page.getByText('Isi nama panggilanmu.')).toBeVisible();
      }
      await page.waitForTimeout(300);
      const h = await page.evaluate(() => document.documentElement.scrollHeight);
      await page.setViewportSize({ width: w, height: Math.min(Math.max(h, 800), 2400) });
      await page.waitForTimeout(250);
      await page.screenshot({ path: `${DIR ?? ''}/profil-${varian}-light-${String(w)}.png` });
      await context.close();
    });
  }
}
