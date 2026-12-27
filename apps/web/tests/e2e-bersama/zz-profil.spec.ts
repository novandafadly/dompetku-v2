import { adminQuery, checkScreen, createExpense, createWallet } from '../e2e-auth/helpers';
import { expect, test } from './fixtures';
import { OWNER } from './global-setup';

/**
 * Profil (0165): N mengganti nama panggilannya; sapaan Beranda dan nama di Bersama (layar F) ikut
 * berubah tanpa masuk ulang; nama pasangan tidak terjangkau; email hanya dibaca; warna Meong ada di
 * Profil dan tidak lagi di Pengaturan. Nama dikembalikan di akhir supaya spec lain tidak terganggu.
 */

const BARU = 'Nova Baru';
const WALLET = 'Kas Profil Uji';

test.describe.serial('Profil nyata', () => {
  test.afterAll(async () => {
    await adminQuery(
      `update app.profiles set display_name = 'Novanda', initial = 'N'
        where user_id = (select id from auth."user" where email = $1)`,
      [OWNER],
    );
  });

  test('N ganti nama: sapaan Beranda berubah, avatar mengikuti, email hanya dibaca', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/pribadi/profil');
    await expect(page.getByRole('heading', { level: 1, name: 'Profil' })).toBeVisible();
    const email = page.locator('[data-profil-email]');
    await expect(email).toHaveText(OWNER);
    await expect(page.getByRole('textbox', { name: /email/i })).toHaveCount(0);
    const input = page.getByRole('textbox', { name: 'Nama panggilan' });
    await expect(input).toHaveValue('Novanda');
    const save = page.getByRole('button', { name: 'Simpan nama' });
    await expect(save).toBeDisabled();
    await input.fill(BARU);
    await expect(save).toBeEnabled();
    await save.click();
    await expect(
      page.getByRole('status').filter({ hasText: 'Nama panggilan tersimpan.' }),
    ).toBeVisible();
    await checkScreen(page);

    await page.goto('/pribadi/beranda');
    await expect(page.locator('[data-sapa]:visible').first()).toContainText(BARU);
    const [row] = await adminQuery<{ display_name: string; initial: string }>(
      `select display_name, initial from app.profiles
        where user_id = (select id from auth."user" where email = $1)`,
      [OWNER],
    );
    expect(row).toEqual({ display_name: BARU, initial: 'N' });
  });

  test('nama tidak sah ditolak dengan pesan jelas dan tidak mengubah apa pun', async ({ page }) => {
    await page.goto('/pribadi/profil');
    const input = page.getByRole('textbox', { name: 'Nama panggilan' });
    await expect(input).toHaveValue(BARU);
    await input.fill('a'.repeat(41));
    await page.getByRole('button', { name: 'Simpan nama' }).click();
    await expect(page.getByText(/paling panjang 40 karakter/)).toBeVisible();
    await input.fill('   ');
    await page.getByRole('button', { name: 'Simpan nama' }).click();
    await expect(page.getByText('Isi nama panggilanmu.')).toBeVisible();
    await page.reload();
    await expect(page.getByRole('textbox', { name: 'Nama panggilan' })).toHaveValue(BARU);
  });

  test('F melihat nama baru N di Bersama setelah memuat ulang; nama F sendiri tetap', async ({
    page,
    partnerPage,
  }) => {
    const [existing] = await adminQuery(
      'select 1 from app.accounts a join app.spaces s on s.id = a.space_id where s.kind = $1 and a.name = $2',
      ['shared', WALLET],
    );
    if (!existing) await createWallet(OWNER, 'shared', WALLET, 5_000_000);
    await createExpense(OWNER, 'shared', WALLET, 12_000, 'Uji nama baru');
    await partnerPage.goto('/bersama/aktivitas');
    await expect(partnerPage.getByRole('region').locator('li').first()).toContainText(BARU);
    await expect(partnerPage.getByRole('region').locator('li').first()).not.toContainText(
      'Novanda',
    );
    await partnerPage.goto('/pribadi/profil');
    await expect(partnerPage.getByRole('textbox', { name: 'Nama panggilan' })).toHaveValue(
      'Farida',
    );
    await expect(partnerPage.locator('[data-profil-email]')).not.toHaveText(OWNER);
    // N tidak bisa melihat ubah nama F: halaman N tetap milik N.
    await page.goto('/pribadi/profil');
    await expect(page.getByRole('textbox', { name: 'Nama panggilan' })).toHaveValue(BARU);
  });

  test('Profil dari Menu; Warna Meong ada di Profil dan tidak di Pengaturan', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/pribadi/beranda');
    await page.getByRole('button', { name: 'Menu', exact: true }).filter({ visible: true }).click();
    await page.getByRole('dialog', { name: 'Menu' }).getByRole('link', { name: 'Profil' }).click();
    await expect(page).toHaveURL(/\/pribadi\/profil$/);
    await expect(page.getByRole('group', { name: 'Warna Meong' })).toBeVisible();
    await page.goto('/pribadi/pengaturan');
    await expect(page.getByRole('heading', { level: 1, name: 'Pengaturan' })).toBeVisible();
    await expect(page.getByRole('radio', { name: 'Jahe' })).toHaveCount(0);
    await expect(page.getByRole('group', { name: /Warna/ })).toHaveCount(0);
  });
});
