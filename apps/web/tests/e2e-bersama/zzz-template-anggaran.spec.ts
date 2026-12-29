import type { Page } from '@playwright/test';
import { expectNoSeriousViolations } from '../e2e/axe';
import { adminQuery, noHorizontalScroll } from '../e2e-auth/helpers';
import { expectRouteBudget } from '../e2e-ledger/helpers';
import { expect, test } from './fixtures';

// xmin ikut berubah bila baris diperbarui tanpa mengubah jumlah baris.
const versiLedger = () =>
  adminQuery(`select
    (select array_agg(xmin::text order by id) from app.entries) as entri,
    (select array_agg(xmin::text order by space_id, category_id, month) from app.budgets) as anggaran,
    (select array_agg(xmin::text order by id) from app.goals) as tujuan`);

async function bukaBaru(page: Page) {
  const dialog = page.getByRole('dialog', { name: 'Bagi pendapatan' });
  const input = dialog.getByLabel('Pendapatan bersih');
  await expect(dialog).toBeHidden();
  // Tombol sudah ada sebelum hidrasi pulau klien Rencana selesai.
  await expect(async () => {
    if (!(await dialog.isVisible()))
      await page.getByRole('button', { name: /^Bagi pendapatan/ }).click();
    await expect(input).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 8_000 });
  await expect(input).toHaveValue('');
  await expect(dialog.getByRole('radio', { name: 'Kustom' })).not.toBeChecked();
  await expect(dialog).not.toContainText('Rp 5.000.000');
  return { dialog, input };
}

test(
  'Pratinjau pembagian tidak menulis data dan dibersihkan saat dibuka ulang atau pindah ruang',
  { tag: ['@B13'] },
  async ({ partnerPage: page, browser, partnerState }) => {
    const sebelum = await versiLedger();
    await expectRouteBudget(browser, partnerState, '/pribadi/rencana');
    await page.setViewportSize({ width: 390, height: 900 });
    await page.goto('/pribadi/rencana');
    const { dialog, input } = await bukaBaru(page);
    await input.fill('0');
    await dialog.getByRole('button', { name: 'Lihat pembagian' }).click();
    await expect(input).toHaveAttribute('aria-invalid', 'true');
    await expect(input).toBeFocused();
    await input.fill('10jt');
    await dialog.getByRole('button', { name: 'Lihat pembagian' }).click();
    const hasil = dialog.getByRole('status');
    for (const nominal of ['Rp 5.000.000', 'Rp 3.000.000', 'Rp 2.000.000']) {
      await expect(hasil).toContainText(nominal);
    }
    if (process.env.TEMPLATE_SCREEN) {
      await page.screenshot({ path: process.env.TEMPLATE_SCREEN, animations: 'disabled' });
    }
    await page.setViewportSize({ width: 320, height: 640 });
    await noHorizontalScroll(page);
    await expectNoSeriousViolations(page);
    await dialog.getByRole('button', { name: 'Selesai' }).click();
    await bukaBaru(page);
    await input.fill('7jt');
    await dialog.getByRole('radio', { name: 'Kustom' }).click();
    await noHorizontalScroll(page);
    await dialog.getByRole('button', { name: 'Lewati' }).click();
    await expect(dialog).toBeHidden();

    await page.getByRole('banner').getByRole('link', { name: 'Bersama' }).click();
    await expect(page).toHaveURL(/\/bersama\/rencana$/);
    await bukaBaru(page);
    await page.setViewportSize({ width: 390, height: 900 });
    await input.fill('10.000.000');
    await dialog.getByRole('radio', { name: 'Kustom' }).click();
    await dialog.getByLabel('Kebutuhan (%)').fill('60');
    await dialog.getByLabel('Keinginan (%)').fill('25');
    await dialog.getByLabel('Tabungan (%)').fill('15');
    await dialog.getByRole('button', { name: 'Lihat pembagian' }).click();
    for (const nominal of ['Rp 6.000.000', 'Rp 2.500.000', 'Rp 1.500.000']) {
      await expect(hasil).toContainText(nominal);
    }
    if (process.env.TEMPLATE_CUSTOM_SCREEN) {
      await page.screenshot({ path: process.env.TEMPLATE_CUSTOM_SCREEN, animations: 'disabled' });
    }
    await dialog.getByRole('button', { name: 'Selesai' }).click();
    await expect(dialog).toBeHidden();
    expect(await versiLedger()).toEqual(sebelum);
  },
);
