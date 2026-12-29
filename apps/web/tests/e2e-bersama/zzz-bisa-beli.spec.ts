import type { Page } from '@playwright/test';
import { expectNoSeriousViolations } from '../e2e/axe';
import { adminQuery, asUser, createWallet, noHorizontalScroll, spaceOf } from '../e2e-auth/helpers';
import { digits, expectRouteBudget } from '../e2e-ledger/helpers';
import { expect, test } from './fixtures';

const harga = '1500000';
const hasil = (page: Page) => page.getByText('Setelah pembelian');
const input = (page: Page) => page.getByLabel('Harga barang');

// Ambil angka dari periode aktif agar tes juga mandiri saat dijalankan tanpa spesifikasi lain.
async function sisa(email: string, ruang: 'personal' | 'shared') {
  const { uid, sid } = await spaceOf(email, ruang);
  const [row] = await asUser<{ sisa: string }>(
    uid,
    'select abs(total - $2::bigint)::text as sisa from api.safe_to_spend($1)',
    [sid, harga],
  );
  if (!row) throw new Error('Tidak ada hasil Aman dipakai');
  return `Rp ${digits(Number(row.sisa))}`;
}

// xmin berubah saat baris diperbarui, termasuk bila jumlah baris tetap sama.
const versiLedger = () =>
  adminQuery(`select
    (select array_agg(xmin::text order by id) from app.entries) as entri,
    (select array_agg(xmin::text order by space_id, category_id, month) from app.budgets) as anggaran,
    (select array_agg(xmin::text order by id) from app.goals) as tujuan`);

async function buka(page: Page) {
  await expect(hasil(page)).toHaveCount(0);
  await expect(input(page)).toBeHidden();
  await expect(async () => {
    if (!(await input(page).isVisible()))
      await page.getByRole('button', { name: 'Bisa Beli?' }).click();
    await expect(input(page)).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 8_000 });
  await expect(input(page)).toHaveValue('');
  await expect(hasil(page)).toHaveCount(0);
}

async function hitung(page: Page, nominal: string) {
  await input(page).fill(harga);
  await page.getByRole('button', { name: 'Simulasikan' }).click();
  await expect(hasil(page)).toBeVisible();
  await expect(page.getByRole('main')).toContainText(nominal);
}

test('Bisa Beli? hanya membaca ruang aktif dan membersihkan simulasi saat pindah ruang @B13', async ({
  page,
  partnerPage,
  kanari,
  browser,
  partnerState,
}) => {
  await createWallet(kanari.n.email, 'shared', 'Kas simulasi', 4_500_000);
  const pribadiN = await sisa(kanari.n.email, 'personal');
  const pribadiF = await sisa(kanari.f.email, 'personal');
  const bersama = await sisa(kanari.f.email, 'shared');
  expect(new Set([pribadiN, pribadiF, bersama]).size).toBe(3);
  const sebelum = await versiLedger();

  await page.goto('/pribadi/beranda');
  await buka(page);
  await input(page).fill('0');
  await page.getByRole('button', { name: 'Simulasikan' }).click();
  await expect(page.getByText('Harga harus lebih dari Rp 0')).toBeVisible();
  await expect(hasil(page)).toHaveCount(0);
  await hitung(page, pribadiN);

  await expectRouteBudget(browser, partnerState, '/pribadi/beranda');
  await partnerPage.setViewportSize({ width: 320, height: 640 });
  await partnerPage.goto('/pribadi/beranda');
  await buka(partnerPage);
  await hitung(partnerPage, pribadiF);
  const main = partnerPage.getByRole('main');
  await expect(main).not.toContainText(pribadiN);
  await noHorizontalScroll(partnerPage);
  await expectNoSeriousViolations(partnerPage);
  if (process.env.BISA_BELI_SCREEN) {
    await partnerPage.screenshot({ path: process.env.BISA_BELI_SCREEN, fullPage: true });
  }

  const header = partnerPage.getByRole('banner');
  await header.getByRole('link', { name: 'Bersama' }).click();
  await expect(partnerPage).toHaveURL(/\/bersama\/beranda$/);
  await buka(partnerPage);
  await hitung(partnerPage, bersama);
  await expect(main).not.toContainText(pribadiN);
  await expect(main).not.toContainText(pribadiF);

  await header.getByRole('link', { name: 'Pribadi' }).click();
  await expect(partnerPage).toHaveURL(/\/pribadi\/beranda$/);
  await buka(partnerPage);
  expect(await versiLedger()).toEqual(sebelum);
});
