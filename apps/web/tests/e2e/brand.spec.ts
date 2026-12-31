import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { expectNoSeriousViolations, WCAG_TAGS } from './axe';

/** Logo dan nama Sakuvo (docs/design/logo.md). Tangkapan layar hanya bila BRAND_SHOTS=1. */
const OUT = fileURLToPath(new URL('../../../../docs/design/brand-screens/', import.meta.url));
const SHOTS = process.env.BRAND_SHOTS === '1';

const UKURAN = [
  { nama: 'hp', width: 390, height: 844 },
  { nama: 'laptop', width: 1280, height: 800 },
] as const;
const TEMA = ['dark', 'light'] as const;

for (const u of UKURAN) {
  for (const tema of TEMA) {
    test.describe(`logo ${u.nama} ${tema}`, () => {
      test.use({ viewport: { width: u.width, height: u.height } });

      test('layar masuk: logo bernama Sakuvo, petunjuk entri autentikator, kontras lolos', async ({
        page,
      }) => {
        await page.goto(`/masuk?theme=${tema}`);
        await expect(page.getByRole('heading', { name: 'Masuk ke Sakuvo' })).toBeVisible();
        await expect(page.getByRole('img', { name: 'Sakuvo' })).toBeVisible();
        await expect(page).toHaveTitle(/\S/);
        await expectNoSeriousViolations(page, { tags: WCAG_TAGS });
        if (SHOTS) {
          mkdirSync(OUT, { recursive: true });
          await page.screenshot({
            path: `${OUT}masuk-${u.nama}-${tema}.png`,
            animations: 'disabled',
          });
        }
      });

      test('Menu terbuka dan beranda memakai logo baru', async ({ page }) => {
        await page.goto(`/pribadi/beranda?theme=${tema}`);
        if (u.width >= 1024) {
          await expect(
            page
              .getByRole('complementary', { name: 'Sidebar' })
              .getByRole('img', { name: 'Sakuvo' }),
          ).toBeVisible();
        }
        await page.getByRole('button', { name: 'Menu' }).first().click();
        await expect(page.getByRole('dialog', { name: 'Menu' })).toBeVisible();
        await expectNoSeriousViolations(page, { tags: WCAG_TAGS });
        if (SHOTS)
          await page.screenshot({
            path: `${OUT}menu-${u.nama}-${tema}.png`,
            animations: 'disabled',
          });
      });

      test('halaman publik /sakuvo: logo dan kontras', async ({ page }) => {
        await page.goto('/sakuvo');
        await expect(page.getByRole('img', { name: 'Sakuvo' }).first()).toBeVisible();
        await expectNoSeriousViolations(page, { tags: WCAG_TAGS });
        if (SHOTS)
          await page.screenshot({
            path: `${OUT}sakuvo-${u.nama}-${tema}.png`,
            animations: 'disabled',
          });
      });
    });
  }
}

test('ikon: semua ukuran ada, tipe benar, manifest memaksa unduh ulang', async ({ request }) => {
  const res = await request.get('/manifest.webmanifest');
  const m = (await res.json()) as { name: string; short_name: string; icons: { src: string }[] };
  expect(m.name).toBe('Sakuvo');
  expect(m.short_name).toBe('Sakuvo');
  for (const icon of m.icons) {
    expect(icon.src, icon.src).toContain('v=sakuvo');
    const r = await request.get(icon.src);
    expect(r.status(), icon.src).toBe(200);
  }
  for (const [path, tipe] of [
    ['/apple-icon.png', 'image/png'],
    ['/favicon.ico', 'image/'],
    ['/icon.svg', 'image/svg+xml'],
    ['/og-sakuvo.png', 'image/png'],
  ] as const) {
    const r = await request.get(path);
    expect(r.status(), path).toBe(200);
    expect(r.headers()['content-type'], path).toContain(tipe);
  }
});

test('metadata halaman publik: gambar pratinjau 1200x630 dan nama Sakuvo', async ({ request }) => {
  for (const path of ['/sakuvo', '/berdua', '/beta']) {
    const html = await (await request.get(path)).text();
    expect(html, path).toContain('og-sakuvo.png');
    expect(html, path).toContain('summary_large_image');
    expect(html, path).toContain('content="1200"');
    expect(html, path).not.toMatch(/DompetKu/);
  }
});

test('service worker memakai cache statis baru dan tidak menyebut nama lama di halaman luring', async ({
  request,
}) => {
  const sw = await (await request.get('/sw.js')).text();
  expect(sw).toContain("'dompetku-static-v3'");
  expect(sw).toContain('Sedang offline · Sakuvo');
  expect(sw).not.toContain('DompetKu');
});
