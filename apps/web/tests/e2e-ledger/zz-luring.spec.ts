import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { addWallet, catatSheet, chipsOf, openCatat, toasts } from './helpers';

/**
 * Mode luring (FE-03, FE-04): banner dengan cap waktu server, `/` tanpa jaringan ke Beranda,
 * salinan halaman diperbarui sesudah tulis dan sesudah pindah tab.
 * Keluar (cache terhapus) diuji di zz-s18.spec.ts; balapan pengambilan latar di sw.test.ts.
 */
test.describe.configure({ mode: 'serial' });

const PAGES = 'dompetku-pages-v1';
const WALLET = 'Dompet Luring QX';

const cachedPaths = (page: Page) =>
  page.evaluate(async (name) => {
    const c = await caches.open(name);
    return (await c.keys()).map((r) => new URL(r.url).pathname);
  }, PAGES);

const cachedHome = (page: Page) =>
  page.evaluate(async (name) => {
    const c = await caches.open(name);
    const res = await c.match('/pribadi/beranda');
    return res === undefined ? null : await res.text();
  }, PAGES);

async function swReady(page: Page) {
  await page.goto('/pribadi/beranda');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await expect.poll(() => cachedPaths(page)).toContain('/pribadi/beranda');
}

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  await addWallet(page, 'pribadi', WALLET, 500_000);
  await page.close();
});

test('manifest mulai di Beranda; `/` dialihkan 307', async ({ page }) => {
  const m = (await (await page.request.get('/manifest.webmanifest')).json()) as {
    start_url: string;
    id: string;
  };
  expect(m.start_url).toBe('/pribadi/beranda');
  expect(m.id).toBe('/');
  const res = await page.request.get('/', { maxRedirects: 0 });
  expect(res.status()).toBe(307);
  expect(res.headers().location).toContain('/pribadi/beranda');
});

test('luring: banner membawa waktu render server, dan `/` dibuka sebagai Beranda', async ({
  page,
  context,
}) => {
  await swReady(page);
  await context.setOffline(true);
  await page.reload();
  const banner = page.getByRole('status').filter({ hasText: 'Sedang luring' });
  await expect(banner).toBeVisible();
  await expect(banner).toContainText(/Data per \d{1,2} [A-Z][a-z]{2} \d{2}\.\d{2}\./);
  await expect(banner).toContainText('Mencatat bisa lagi saat tersambung.');
  await expect(banner).not.toContainText(/antre|tersimpan setelah/i);
  await page.goto('/');
  await expect(page).toHaveURL(/\/pribadi\/beranda$/);
  await expect(page.getByRole('main')).toBeVisible();
  await context.setOffline(false);
});

test('sesudah Simpan: salinan Beranda diambil ulang, angka lama tidak tampil luring', async ({
  page,
  context,
}) => {
  await swReady(page);
  const before = await cachedHome(page);
  const sheet = await openCatat(page);
  await page.keyboard.type('7777');
  await sheet.getByLabel('Dari dompet').selectOption({ label: WALLET });
  await chipsOf(sheet).first().click();
  await sheet.getByRole('button', { name: 'Simpan', exact: true }).click();
  await expect(
    toasts(page)
      .getByText(/Tersimpan di Pribadi/)
      .last(),
  ).toBeVisible();
  await expect(catatSheet(page)).toHaveCount(0);
  await expect
    .poll(async () => (await cachedHome(page)) !== before, { timeout: 15_000 })
    .toBe(true);
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('main')).toBeVisible();
  await expect(page.getByRole('main')).toContainText('7.777');
  await context.setOffline(false);
});

test('sesudah pindah tab: halaman itu disimpan saat senggang', async ({ page }) => {
  await swReady(page);
  await page
    .getByRole('navigation')
    .getByRole('link', { name: /Transaksi/ })
    .first()
    .click();
  await expect(page).toHaveURL(/\/pribadi\/transaksi/);
  await expect.poll(() => cachedPaths(page), { timeout: 20_000 }).toContain('/pribadi/transaksi');
});

test('luring: sprite logo /brand/sakuvo.svg tetap ada (tersimpan di cache statis)', async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await swReady(page);
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const keys = await caches.keys();
        for (const k of keys) {
          const c = await caches.open(k);
          if (await c.match('/brand/sakuvo.svg')) return true;
        }
        return false;
      }),
    )
    .toBe(true);
  await context.setOffline(true);
  await page.reload();
  const ok = await page.evaluate(async () => {
    const res = await fetch('/brand/sakuvo.svg');
    return res.ok && (await res.text()).includes('id="lockup"');
  });
  expect(ok).toBe(true);
  await expect(page.locator('svg[aria-label="Sakuvo"]').first()).toBeVisible();
  await context.setOffline(false);
});
