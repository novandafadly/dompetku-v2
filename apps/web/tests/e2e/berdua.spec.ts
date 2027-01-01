import { expect, test } from '@playwright/test';
import { expectNoSeriousViolations, WCAG_TAGS } from './axe';

test('Berdua di desktop dapat diakses dan pergantian porsi tetap lokal', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/berdua');
  await expect(
    page.getByRole('heading', { level: 1, name: 'Gaji berbeda, tujuan tetap sama.' }),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: 'Masuk' })).toHaveAttribute('href', '/masuk');
  await expectNoSeriousViolations(page, { tags: WCAG_TAGS });

  await page.getByRole('link', { name: 'Coba bagi porsi' }).click();
  await page.waitForLoadState('networkidle');
  const simulasi = page.locator('#simulasi');
  await simulasi.getByRole('radio', { name: /^70:30/ }).check();
  await expect(simulasi.getByTestId('sisa-kamu')).toContainText(/Rp\s*5\.000\.000/);
  await expect(simulasi.getByTestId('sisa-pasangan')).toContainText(/Rp\s*2\.000\.000/);
  await page.getByText('Bagaimana cara menyepakati setoran bulanan?').click();
  await expect(page.getByText(/mengusulkan setoran untuk periode berikutnya/)).toBeVisible();
});

test.describe('Berdua di layar 320 px tanpa JavaScript', () => {
  test.use({ viewport: { width: 320, height: 700 }, javaScriptEnabled: false });

  test('contoh awal tetap tampil dari server dan tidak meluber', async ({ page }) => {
    await page.goto('/berdua');
    await page.getByRole('link', { name: 'Coba bagi porsi' }).click();
    await expect(page).toHaveURL(/#simulasi$/);
    const simulasi = page.locator('#simulasi');
    await expect(simulasi.getByTestId('sisa-kamu')).toContainText(/Rp\s*4\.000\.000/);
    await expect(simulasi.getByTestId('sisa-pasangan')).toContainText(/Rp\s*3\.000\.000/);
    expect(await simulasi.evaluate((el) => el.scrollWidth)).toBeLessThanOrEqual(320);
  });
});
