import { expect, test } from '@playwright/test';
import { expectNoSeriousViolations, WCAG_TAGS } from './axe';

test('hanya domain Sakuvo yang menampilkan halaman publik di /', async ({ request }) => {
  for (const host of ['sakuvo.id', 'www.sakuvo.id']) {
    const res = await request.get('/', { headers: { Host: host }, maxRedirects: 0 });
    expect(res.status(), host).toBe(200);
    expect(await res.text(), host).toContain('id="simulasi"');
  }
  const aplikasi = await request.get('/', { maxRedirects: 0 });
  expect(aplikasi.status()).toBe(307);
  expect(aplikasi.headers().location).toMatch(/\/pribadi\/beranda$/);
});

test('Sakuvo di desktop menautkan Masuk dan lolos audit aksesibilitas', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/sakuvo');
  await expect(
    page.getByRole('heading', { level: 1, name: 'Masih aman sampai gajian?' }),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: 'Masuk' })).toHaveAttribute('href', '/masuk');
  await expectNoSeriousViolations(page, { tags: WCAG_TAGS });
});

test.describe('Sakuvo di layar 320 px tanpa JavaScript', () => {
  test.use({ viewport: { width: 320, height: 700 }, javaScriptEnabled: false });

  test('simulasi bisa dipilih dengan papan ketik dan tidak meluber', async ({ page }) => {
    await page.goto('/sakuvo');
    await page.getByRole('link', { name: 'Coba simulasi' }).click();
    await expect(page).toHaveURL(/#simulasi$/);

    const simulasi = page.locator('#simulasi');
    const pilihan = (name: RegExp) => simulasi.getByRole('radio', { name });
    await expect(pilihan(/Rp\s*1\.500\.000/)).toBeChecked();
    await expect(simulasi).toContainText(/Rp\s*100\.000\s+per\s+hari/, { useInnerText: true });

    for (const [harga, hasil] of [
      [/Rp\s*500\.000/, /Rp\s*200\.000\s+per\s+hari/],
      [/Rp\s*3\.000\.000/, /Kurang\s+Rp\s*500\.000/],
    ] as const) {
      await pilihan(harga).press('Space');
      await expect(pilihan(harga)).toBeChecked();
      await expect(simulasi).toContainText(hasil, { useInnerText: true });
      await expect(simulasi).not.toContainText(/Rp\s*100\.000\s+per\s+hari/, {
        useInnerText: true,
      });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        320,
      );
    }
  });
});
