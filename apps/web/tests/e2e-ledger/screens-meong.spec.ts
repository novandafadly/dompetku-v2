import { mkdir } from 'node:fs/promises';
import { expect, test } from './fixtures';
import { addWallet } from './helpers';

/**
 * Screenshot adegan Meong (redesign Beranda/Anggaran/Tagihan) untuk Delivery Gate. Bukan tes
 * regresi: dilewati kecuali `SHOTS_DIR` diisi. Jam HP dipalsukan lewat `page.clock` supaya keempat
 * langit terlihat; zona waktu peramban sengaja bukan WIB (Asia/Makassar).
 * `SHOTS_DIR=... playwright test -c playwright.ledger.config.ts screens-meong`
 */
const DIR = process.env.SHOTS_DIR;
test.skip(DIR === undefined, 'screenshot hanya dengan SHOTS_DIR');
test.describe.configure({ mode: 'serial' });
test.setTimeout(300_000);

const WAKTU = { pagi: '08:00', siang: '12:30', sore: '16:00', malam: '21:00' } as const;
const WIDTHS = [360, 1280] as const;

test('siapkan dompet', async ({ page }) => {
  await addWallet(page, 'pribadi', 'BCA', 5_000_000);
});

for (const [nama, jam] of Object.entries(WAKTU)) {
  for (const theme of ['dark', 'light'] as const) {
    for (const w of WIDTHS) {
      test(`beranda ${nama} ${theme} ${String(w)}`, async ({ browser, ownerState }) => {
        const context = await browser.newContext({
          storageState: ownerState,
          viewport: { width: w, height: w === 1280 ? 800 : 800 },
          timezoneId: 'Asia/Makassar',
          reducedMotion: 'reduce',
          baseURL: 'http://localhost:3301',
        });
        const page = await context.newPage();
        const hari = new Date();
        const [h = 0, m = 0] = jam.split(':').map(Number);
        // Jam dinding di Asia/Makassar (UTC+8) = jam yang diinginkan.
        const fixed = Date.UTC(
          hari.getUTCFullYear(),
          hari.getUTCMonth(),
          hari.getUTCDate(),
          h - 8,
          m,
        );
        if (process.env.NOCLOCK === undefined) await page.clock.setFixedTime(fixed);
        await page.goto(`/pribadi/beranda?theme=${theme}`);
        if (process.env.NOCLOCK === undefined)
          await expect(page.locator('html')).toHaveAttribute('data-waktu', nama);
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        await expect(page.getByRole('main')).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(400);
        await mkdir(DIR ?? '', { recursive: true });
        await page.screenshot({ path: `${DIR ?? ''}/beranda-${nama}-${theme}-${String(w)}.png` });
        await context.close();
      });
    }
  }
}
