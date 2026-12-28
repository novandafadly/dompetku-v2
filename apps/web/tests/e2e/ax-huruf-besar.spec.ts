import { expect, test, type Page } from '@playwright/test';

/** AX-01: huruf peramban besar tidak memotong nominal dan tidak meluber ke samping. */

async function scale(page: Page, percent: number) {
  // Setara pengaturan huruf peramban: ukuran akar saja berubah, bukan lebar layar.
  await page.evaluate((p) => {
    document.documentElement.style.setProperty('font-size', `${String(p)}%`, 'important');
  }, percent);
}

/** Elemen terlihat yang kanannya melewati layar (teks sr-only tidak dihitung). */
function overflowing(page: Page) {
  return page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    return [...document.querySelectorAll<HTMLElement>('main *, header *')]
      .filter((el) => !el.closest('.sr-only') && el.getBoundingClientRect().width > 0)
      .filter((el) => el.getBoundingClientRect().right > width + 1)
      .map((el) => `${el.tagName} ${el.textContent.slice(0, 30)}`);
  });
}

const cases = [
  { w: 390, pct: 200, path: 'beranda' },
  { w: 390, pct: 200, path: 'dompet' },
  { w: 360, pct: 130, path: 'dompet' },
  { w: 390, pct: 150, path: 'dompet' },
  { w: 360, pct: 130, path: 'beranda' },
];

for (const c of cases) {
  test(`AX-01 ${c.path} ${String(c.w)}px / ${String(c.pct)}%: tanpa luberan samping`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: c.w, height: 800 });
    await page.goto(`/pribadi/${c.path}`);
    await scale(page, c.pct);
    await page.waitForTimeout(150);
    expect(await overflowing(page)).toEqual([]);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
  });
}

test('AX-01 nominal Catat 1.250.000 utuh di 390px / 200%', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto('/pribadi/beranda');
  await scale(page, 200);
  await page
    .getByRole('button', { name: 'Catat', exact: true })
    .filter({ visible: true })
    .first()
    .click();
  const nominal = page.getByRole('textbox', { name: /Nominal/ }).first();
  await nominal.click();
  await page.keyboard.type('1250000');
  await expect(nominal).toHaveValue('1.250.000');
  const clipped = await nominal.evaluate(
    (el) => (el as HTMLInputElement).scrollWidth - el.clientWidth,
  );
  expect(clipped).toBeLessThanOrEqual(1);
  // Mengecil menurut lebar (bukan 40 px x 2 = 80 px tetap), tetapi tetap terbaca.
  const px = await nominal.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  expect(px).toBeLessThan(80);
  expect(px).toBeGreaterThanOrEqual(36);
});
