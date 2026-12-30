import { formatRupiah } from '@dompetku/domain';
import { expect, test, type Locator } from '@playwright/test';
import { expectNoSeriousViolations, WCAG_TAGS } from './axe';

async function periksaSisa(simulasi: Locator, porsi: string, kamu: number, pasangan: number) {
  await expect(simulasi.getByRole('radio', { name: porsi })).toBeChecked();
  // Hanya hasil yang terlihat. Urutan penting karena 50:50 dan 60:40 saling membalik nominal.
  const teks = (await simulasi.innerText()).replace(/\s+/g, ' ');
  const sisa = teks.match(/Sisa (?:kamu|pasangan) Rp [\d.]+/g);
  expect(sisa, teks).toEqual(
    [`Sisa kamu ${formatRupiah(kamu)}`, `Sisa pasangan ${formatRupiah(pasangan)}`].map((label) =>
      label.replace(/\s+/g, ' '),
    ),
  );
}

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
  const permintaan: string[] = [];
  page.on('request', (req) => permintaan.push(req.resourceType()));
  await simulasi.getByRole('radio', { name: '70:30' }).press('Space');
  await periksaSisa(simulasi, '70:30', 5_000_000, 2_000_000);
  expect(permintaan).toEqual([]);
  await page.getByText('Bagaimana cara menyepakati setoran bulanan?').click();
  await expect(page.getByText(/mengusulkan setoran untuk periode berikutnya/)).toBeVisible();
});

test.describe('Berdua di layar 320 px tanpa JavaScript', () => {
  test.use({ viewport: { width: 320, height: 700 }, javaScriptEnabled: false });

  test('tombol arah mengubah sisa masing-masing untuk ketiga porsi', async ({ page }) => {
    await page.goto('/berdua');
    await page.getByRole('link', { name: 'Coba bagi porsi' }).click();
    await expect(page).toHaveURL(/#simulasi$/);
    const simulasi = page.locator('#simulasi');
    await periksaSisa(simulasi, '60:40', 4_000_000, 3_000_000);
    await simulasi.getByRole('radio', { name: '60:40' }).press('ArrowLeft');
    await periksaSisa(simulasi, '50:50', 3_000_000, 4_000_000);
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await periksaSisa(simulasi, '70:30', 5_000_000, 2_000_000);
    expect(await simulasi.evaluate((el) => el.scrollWidth)).toBeLessThanOrEqual(320);
  });
});
