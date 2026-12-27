import type { Locator, Page } from '@playwright/test';
import { adminQuery, expect, test } from './fixtures';
import { addWallet, chipsOf, openCatat, toasts } from './helpers';

/**
 * Tata letak redesign Meong (Beranda, Anggaran): sapaan dan judul di header HP vs laptop, dan
 * nominal besar harus muat di ubin toples (360/390 px). Mengukur geometri, bukan gambar.
 */
test.describe.configure({ mode: 'serial' });
test.setTimeout(180_000);

const main = (page: Page) => page.getByRole('main');
const phoneHeader = (page: Page) => page.locator('header[class*="laptop:hidden"]');

async function openUntil(open: () => Locator, sheet: Locator, field: Locator) {
  await expect(async () => {
    if ((await sheet.count()) === 0) await open().click();
    await expect(field).toBeVisible({ timeout: 2_000 });
  }).toPass();
}

/** Isi ubin (anak-anaknya) tidak boleh keluar dari ubinnya. */
async function expectInside(tile: Locator) {
  const out = await tile.evaluate((el) => {
    const t = el.getBoundingClientRect();
    const bad: string[] = [];
    for (const c of el.querySelectorAll('*')) {
      const r = c.getBoundingClientRect();
      if (r.width === 0) continue;
      if (r.left < t.left - 0.5 || r.right > t.right + 0.5) {
        bad.push(
          `${c.tagName} "${c.textContent.slice(0, 24)}" ${String(Math.round(r.left - t.left))}..${String(Math.round(r.right - t.right))}`,
        );
      }
    }
    return bad;
  });
  expect(out, 'isi keluar dari ubin').toEqual([]);
}

let kategori = '';

test('siapkan: dompet besar, pengeluaran jutaan, anggaran terlewat', async ({ page }) => {
  // Sapaan hanya ada bila profil punya nama.
  await adminQuery("update app.profiles set display_name = coalesce(display_name, 'Uji')");
  await addWallet(page, 'pribadi', 'BCA Besar', 40_000_000);
  await page.goto('/pribadi/beranda');
  const sheet = await openCatat(page);
  await page.keyboard.type('15000000');
  await sheet.getByLabel('Dari dompet').selectOption({ label: 'BCA Besar' });
  const c = chipsOf(sheet).first();
  kategori = ((await c.innerText()) || '').trim().split('\n')[0] ?? '';
  await c.click();
  await sheet.getByRole('button', { name: 'Simpan', exact: true }).click();
  await expect(
    toasts(page)
      .getByText(/Tersimpan di Pribadi/)
      .last(),
  ).toBeVisible();
  await page.goto('/pribadi/rencana');
  const budget = page.getByRole('dialog', { name: /^Anggaran\s*(Pribadi|Bersama)$/ });
  await openUntil(
    () =>
      main(page)
        .getByRole('button', { name: /^Atur anggaran/ })
        .first(),
    budget,
    budget.getByRole('textbox', { name: 'Anggaran periode ini' }),
  );
  await budget.getByRole('combobox', { name: 'Kategori' }).selectOption({ label: kategori });
  await budget.getByRole('textbox', { name: 'Anggaran periode ini' }).fill('1000000');
  await budget.getByRole('button', { name: 'Simpan anggaran' }).click();
  await expect(toasts(page).getByText(`Anggaran ${kategori} disimpan · Pribadi`)).toBeVisible();
});

for (const w of [360, 390]) {
  test(`toples ${String(w)} px: Lewat Rp jutaan muat di ubin (Anggaran dan Beranda)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: w, height: 800 });
    await page.goto('/pribadi/rencana');
    const tile = main(page).locator('[data-budget-row]').filter({ hasText: kategori }).first();
    await expect(tile).toContainText('Lewat Rp');
    await expectInside(tile);
    await page.goto('/pribadi/beranda');
    const near = main(page).locator('[data-budget-row]').filter({ hasText: kategori }).first();
    if ((await near.count()) > 0) await expectInside(near);
  });
}

test('390 px: judul ruang tersembunyi di Beranda, sapaan terlihat; halaman lain tetap judul', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto('/pribadi/beranda');
  await expect(main(page).locator('.meong-sapa')).toBeVisible();
  await expect(phoneHeader(page).locator('> div > span').first()).toBeHidden();
  await page.goto('/pribadi/transaksi');
  await expect(phoneHeader(page).locator('> div > span').first()).toBeVisible();
  await expect(page.locator('[data-sapa]')).toHaveCount(0);
});

test('1280 px: Beranda tetap menampilkan label ruang, sapaan, dan tanggal', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/pribadi/beranda');
  await expect(
    main(page)
      .getByText(/Ruang Pribadi/i)
      .first(),
  ).toBeVisible();
  await expect(main(page).locator('[data-sapa]:visible')).toHaveCount(1);
  await expect(
    main(page)
      .getByText(/\b20\d\d\b/)
      .first(),
  ).toBeVisible();
  await expect(main(page).getByRole('heading', { name: 'Beranda', level: 1 })).toBeVisible();
});
