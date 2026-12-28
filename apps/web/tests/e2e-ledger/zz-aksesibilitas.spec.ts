import { expect, test } from './fixtures';
import { trigger } from './helpers';

/**
 * Aksesibilitas (AX-02, AX-06): judul dokumen berbeda per rute, dan pintasan `c` bisa dimatikan
 * dari Pengaturan (WCAG 2.1.4). Unit: catat-shortcut.test.ts, route-title.test.ts.
 */
test.describe.configure({ mode: 'serial' });

const ROUTES = [
  ['beranda', 'Beranda'],
  ['transaksi', 'Transaksi'],
  ['dompet', 'Dompet'],
  ['rencana', 'Rencana'],
  ['laporan', 'Laporan'],
  ['pengaturan', 'Pengaturan'],
  ['profil', 'Profil'],
] as const;

test('AX-02: setiap rute punya judul sendiri dengan ruang dan nama aplikasi', async ({ page }) => {
  const seen = new Set<string>();
  for (const [path, label] of ROUTES) {
    await page.goto(`/pribadi/${path}`);
    const title = await page.title();
    expect(title).toBe(`${label} · Pribadi · DompetKu`);
    seen.add(title);
  }
  expect(seen.size).toBe(ROUTES.length);
  await page.goto('/bersama/beranda');
  expect(await page.title()).toBe('Beranda · Bersama · DompetKu');
});

test('AX-06: sakelar Pengaturan mematikan pintasan c, dan tetap mati sesudah muat ulang', async ({
  page,
}) => {
  await page.goto('/pribadi/beranda');
  await expect(trigger(page)).toBeVisible();
  // Menyala bawaan: c membuka Catat (diulang sampai pendengar terpasang sesudah hidrasi).
  await expect(async () => {
    await page.locator('body').press('c');
    await expect(page.getByRole('dialog')).toBeVisible({ timeout: 1_000 });
  }).toPass();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.goto('/pribadi/pengaturan');
  const sakelar = page.getByRole('switch', { name: /Tekan C untuk mencatat/ });
  await expect(sakelar).toBeChecked();
  await sakelar.uncheck();
  await expect(sakelar).not.toBeChecked();

  // Bertahan sesudah muat ulang dan pindah halaman (skrip kepala membaca penyimpanan).
  await page.goto('/pribadi/beranda');
  await expect(trigger(page)).toBeVisible();
  await page.waitForLoadState('networkidle');
  await page.locator('body').press('c');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // Nyalakan lagi: c bekerja.
  await page.goto('/pribadi/pengaturan');
  const lagi = page.getByRole('switch', { name: /Tekan C untuk mencatat/ });
  await expect(lagi).not.toBeChecked();
  await lagi.check();
  await page.goto('/pribadi/beranda');
  await expect(async () => {
    await page.locator('body').press('c');
    await expect(page.getByRole('dialog')).toBeVisible({ timeout: 1_000 });
  }).toPass();
});
