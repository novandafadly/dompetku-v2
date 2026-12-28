import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { addWallet, catatSheet, chipsOf, openCatat, toasts } from './helpers';

/**
 * Tombol kembali HP (FE-05): sheet, menu, dan dialog konfirmasi menutup lapisan teratas saja;
 * kembali lagi baru pindah halaman. Tidak ada entri riwayat kosong sesudah ditutup cara lain.
 */
test.describe.configure({ mode: 'serial' });

const WALLET = 'Dompet Kembali QX';
const path = (page: Page) => new URL(page.url()).pathname;
// Kembali oleh orang sesudah menutup lapisan: cepat atau lambat (entri lapisan tinggal sebagai entri mati).
const back = async (page: Page, jeda = 120) => {
  await page.waitForTimeout(jeda);
  await page.goBack();
};

test.beforeAll(() => {
  // Penanda urutan: spec berjalan serial dengan satu ruang pribadi.
});

test('Transaksi > Beranda > Catat > kembali: tetap di Beranda, kembali lagi ke Transaksi', async ({
  page,
}) => {
  await addWallet(page, 'pribadi', WALLET, 500_000);
  await page.goto('/pribadi/transaksi');
  await page.goto('/pribadi/beranda');
  const sheet = await openCatat(page);
  await expect(sheet).toBeVisible();
  await back(page);
  await expect(catatSheet(page)).toHaveCount(0);
  expect(path(page)).toBe('/pribadi/beranda');
  await back(page);
  await expect(page).toHaveURL(/\/pribadi\/transaksi/);
});

test('Menu: kembali menutup menu, lalu kembali lagi pindah halaman', async ({ page }) => {
  await page.goto('/pribadi/transaksi');
  await page.goto('/pribadi/beranda');
  await page.getByRole('button', { name: 'Menu', exact: true }).first().click();
  await expect(page.getByRole('dialog', { name: 'Menu' })).toBeVisible();
  await back(page);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(path(page)).toBe('/pribadi/beranda');
  await back(page);
  await expect(page).toHaveURL(/\/pribadi\/transaksi/);
});

test('ditutup dengan Tutup atau Esc: tidak ada entri riwayat kosong', async ({ page }) => {
  await page.goto('/pribadi/transaksi');
  await page.goto('/pribadi/beranda');
  const sheet = await openCatat(page);
  await sheet.getByRole('button', { name: 'Tutup' }).click();
  await expect(catatSheet(page)).toHaveCount(0);
  await openCatat(page);
  await page.keyboard.press('Escape');
  await expect(catatSheet(page)).toHaveCount(0);
  // Satu kali kembali sudah meninggalkan Beranda, baik cepat (entri lapisan belum dibuang) ...
  await back(page);
  await expect(page).toHaveURL(/\/pribadi\/transaksi/);
});

test('ditutup dengan Esc lalu kembali sesudah jeda: entri lapisan sudah dibuang', async ({
  page,
}) => {
  await page.goto('/pribadi/transaksi');
  await page.goto('/pribadi/beranda');
  await openCatat(page);
  await page.keyboard.press('Escape');
  await expect(catatSheet(page)).toHaveCount(0);
  // ... maupun lambat (entri lapisan sudah dibuang oleh hook).
  await back(page, 1_200);
  await expect(page).toHaveURL(/\/pribadi\/transaksi/);
});

test('Simpan: sheet tertutup tanpa entri kosong dan kembali sekali meninggalkan halaman', async ({
  page,
}) => {
  await page.goto('/pribadi/transaksi');
  await page.goto('/pribadi/beranda');
  const sheet = await openCatat(page);
  await page.keyboard.type('4500');
  await sheet.getByLabel('Dari dompet').selectOption({ label: WALLET });
  await chipsOf(sheet).first().click();
  await sheet.getByRole('button', { name: 'Simpan', exact: true }).click();
  await expect(
    toasts(page)
      .getByText(/Tersimpan di Pribadi/)
      .last(),
  ).toBeVisible();
  await expect(catatSheet(page)).toHaveCount(0);
  expect(path(page)).toBe('/pribadi/beranda');
  await back(page);
  await expect(page).toHaveURL(/\/pribadi\/transaksi/);
});

test('bertumpuk: halaman dalam Catat kembali ke formulir dulu, lalu menutup sheet', async ({
  page,
}) => {
  await page.goto('/pribadi/transaksi');
  await page.goto('/pribadi/beranda');
  const sheet = await openCatat(page);
  await sheet.getByRole('button', { name: 'Kategori lain…' }).click();
  await expect(page.getByRole('button', { name: 'Kembali ke Catat' })).toBeVisible();
  await back(page);
  await expect(page.getByRole('button', { name: 'Kembali ke Catat' })).toHaveCount(0);
  await expect(catatSheet(page)).toBeVisible();
  await back(page);
  await expect(catatSheet(page)).toHaveCount(0);
  expect(path(page)).toBe('/pribadi/beranda');
  await back(page);
  await expect(page).toHaveURL(/\/pribadi\/transaksi/);
});

test('dialog milik halaman detail: kembali menutup dialog, halaman tetap', async ({ page }) => {
  await page.goto('/pribadi/beranda');
  const sheet = await openCatat(page);
  await page.keyboard.type('2100');
  await sheet.getByLabel('Dari dompet').selectOption({ label: WALLET });
  await sheet.getByLabel(/Keterangan/).fill('Uji kembali QX');
  await chipsOf(sheet).first().click();
  await sheet.getByRole('button', { name: 'Simpan', exact: true }).click();
  await expect(catatSheet(page)).toHaveCount(0);
  await page.goto('/pribadi/transaksi');
  const main = page.getByRole('main');
  await main.getByRole('link', { name: /Uji kembali QX/ }).click();
  await expect(page).toHaveURL(/\/pribadi\/transaksi\/[0-9a-f-]{36}$/);
  const detail = path(page);
  await main.getByRole('button', { name: 'Batalkan transaksi' }).click();
  await expect(page.getByRole('alertdialog')).toBeVisible();
  await back(page);
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  expect(path(page)).toBe(detail);
  await back(page);
  await expect(page).toHaveURL(/\/pribadi\/transaksi$/);
});

test('navigasi dari dalam menu tidak dibatalkan dan kembali tidak berhenti di entri kosong', async ({
  page,
}) => {
  await page.goto('/pribadi/transaksi');
  await page.goto('/pribadi/beranda');
  await page.getByRole('button', { name: 'Menu', exact: true }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Menu' });
  await dialog.getByRole('link', { name: /Profil/ }).click();
  await expect(page).toHaveURL(/\/pribadi\/profil/);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await back(page);
  await expect(page).toHaveURL(/\/pribadi\/beranda/);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await back(page);
  await expect(page).toHaveURL(/\/pribadi\/transaksi/);
});

test('antar ruang: sheet di Bersama ditutup oleh kembali, kembali lagi ke Pribadi', async ({
  page,
}) => {
  await page.goto('/pribadi/beranda');
  await page.goto('/bersama/beranda');
  await expect(page).toHaveURL(/\/bersama\/beranda/);
  await page.getByRole('button', { name: 'Menu', exact: true }).first().click();
  await expect(page.getByRole('dialog', { name: 'Menu' })).toBeVisible();
  await back(page);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(path(page)).toBe('/bersama/beranda');
  await back(page);
  await expect(page).toHaveURL(/\/pribadi\/beranda/);
});

test('muat ulang saat sheet terbuka lalu kembali dan maju: tidak ada sheet hantu', async ({
  page,
}) => {
  await page.goto('/pribadi/transaksi');
  await page.goto('/pribadi/beranda');
  await openCatat(page);
  await page.reload();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  // Sheet tidak dipulihkan sesudah muat ulang; entri sisanya satu kali kembali di halaman yang sama.
  await back(page);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.goForward();
  await expect(page).toHaveURL(/\/pribadi\/beranda/);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await openCatat(page);
  await expect(catatSheet(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(catatSheet(page)).toHaveCount(0);
});

/** Respons RSC (navigasi klien Next) ditahan 2 detik: jaringan HP lambat. */
async function slowRsc(page: Page, ms = 2_000) {
  await page.route('**/*', async (route) => {
    if (route.request().headers().rsc !== undefined) {
      await new Promise((r) => setTimeout(r, ms));
    }
    await route.continue();
  });
}

test('jaringan lambat: tautan di Menu tetap sampai di Profil', async ({ page }) => {
  await page.goto('/pribadi/beranda');
  await slowRsc(page);
  await page.getByRole('button', { name: 'Menu', exact: true }).first().click();
  await page
    .getByRole('dialog', { name: 'Menu' })
    .getByRole('link', { name: /Profil/ })
    .click();
  await expect(page).toHaveURL(/\/pribadi\/profil/, { timeout: 15_000 });
});

test('jaringan lambat: Batalkan transaksi tetap pindah ke daftar Transaksi', async ({ page }) => {
  await page.goto('/pribadi/beranda');
  const sheet = await openCatat(page);
  await page.keyboard.type('1900');
  await sheet.getByLabel('Dari dompet').selectOption({ label: WALLET });
  await sheet.getByLabel(/Keterangan/).fill('Uji lambat QX');
  await chipsOf(sheet).first().click();
  await sheet.getByRole('button', { name: 'Simpan', exact: true }).click();
  await expect(catatSheet(page)).toHaveCount(0);
  await page.goto('/pribadi/transaksi');
  await page
    .getByRole('main')
    .getByRole('link', { name: /Uji lambat QX/ })
    .click();
  await expect(page).toHaveURL(/\/pribadi\/transaksi\/[0-9a-f-]{36}$/);
  await slowRsc(page);
  await page.getByRole('main').getByRole('button', { name: 'Batalkan transaksi' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Batalkan transaksi' }).click();
  await expect(page).toHaveURL(/\/pribadi\/transaksi$/, { timeout: 15_000 });
});

test('jaringan lambat: saldo sesudah Simpan menjadi yang baru', async ({ page }) => {
  await page.goto('/pribadi/dompet');
  const saldo = async () =>
    (
      await page
        .getByRole('main')
        .getByRole('link', { name: new RegExp(`^${WALLET} `) })
        .innerText()
    ).replace(/\s+/g, ' ');
  const before = await saldo();
  await page.goto('/pribadi/beranda');
  await slowRsc(page);
  const sheet = await openCatat(page);
  await page.keyboard.type('3300');
  await sheet.getByLabel('Dari dompet').selectOption({ label: WALLET });
  await chipsOf(sheet).first().click();
  await sheet.getByRole('button', { name: 'Simpan', exact: true }).click();
  await expect(catatSheet(page)).toHaveCount(0);
  await page.unroute('**/*');
  await page.goto('/pribadi/dompet');
  expect(await saldo()).not.toBe(before);
});

const BILL = 'Tagihan Kembali QX';
const billSheet = (page: Page) =>
  page.getByRole('dialog', { name: /^(Tambah tagihan|Ubah tagihan)\s*(Pribadi|Bersama)$/ });

test('sheet Ubah tagihan + dialog Arsipkan: Kembali (Batal) lalu kembali menutup sheet, halaman tetap', async ({
  page,
}) => {
  await page.goto('/pribadi/transaksi');
  await page.goto('/pribadi/rencana?bagian=tagihan');
  const main = page.getByRole('main');
  const add = main.getByRole('button', { name: 'Tambah tagihan' }).first();
  await expect(async () => {
    if ((await billSheet(page).count()) === 0) await add.click();
    await expect(billSheet(page).getByRole('textbox', { name: 'Nama' })).toBeVisible({
      timeout: 2_000,
    });
  }).toPass();
  const sheet = billSheet(page);
  await sheet.getByRole('textbox', { name: 'Nama' }).fill(BILL);
  await sheet.getByRole('textbox', { name: 'Perkiraan nominal' }).fill('12000');
  await sheet.getByRole('combobox', { name: 'Kategori' }).selectOption({ index: 1 });
  await sheet.getByRole('combobox', { name: 'Tanggal tiap bulan' }).selectOption('1');
  await sheet.getByRole('button', { name: 'Simpan tagihan' }).click();
  await expect(billSheet(page)).toHaveCount(0);
  const row = main.locator('[data-bill-row]').filter({ hasText: BILL }).first();
  await expect(row).toBeVisible();
  const url = page.url();

  // Buka Ubah tagihan, Arsipkan, lalu Kembali (batal).
  await row.click();
  await expect(billSheet(page).getByRole('button', { name: 'Arsipkan tagihan' })).toBeVisible();
  await billSheet(page).getByRole('button', { name: 'Arsipkan tagihan' }).click();
  const dialog = page.getByRole('alertdialog', { name: `Arsipkan tagihan ${BILL}?` });
  await dialog.getByRole('button', { name: 'Kembali' }).click();
  await expect(dialog).toHaveCount(0);
  await back(page, 200);
  await expect(billSheet(page)).toHaveCount(0);
  expect(page.url()).toBe(url);

  // Dialog dibuka lagi sesudah dibatalkan: kembali dua kali = dialog, lalu sheet.
  await row.click();
  await billSheet(page).getByRole('button', { name: 'Arsipkan tagihan' }).click();
  await dialog.getByRole('button', { name: 'Kembali' }).click();
  await billSheet(page).getByRole('button', { name: 'Arsipkan tagihan' }).click();
  await expect(dialog).toBeVisible();
  await back(page, 200);
  await expect(dialog).toHaveCount(0);
  await expect(billSheet(page)).toBeVisible();
  await back(page, 200);
  await expect(billSheet(page)).toHaveCount(0);
  expect(page.url()).toBe(url);
});
