import { expect, test, type Page } from '@playwright/test';
import { expectNoSeriousViolations, WCAG_TAGS } from '../e2e/axe';

/**
 * Ajakan ikut beta di halaman publik. Server e2e:auth punya SAKUVO_BETA_URL (keadaan "buka").
 * Keadaan dijeda dicakup tes unit (`src/app/beta/ajakan.test.tsx`), keadaan kosong di e2e prototipe
 * (`tests/e2e/halaman-publik.spec.ts`).
 */
const ORIGIN = 'http://localhost:3300';
const HALAMAN = [
  { rute: '/sakuvo', dari: 'sakuvo', kedua: 'Coba simulasi' },
  { rute: '/berdua', dari: 'berdua', kedua: 'Coba bagi porsi' },
] as const;

async function tinggiTombol(page: Page) {
  return page.locator('[data-menempel]').evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { top: r.top, bottom: r.bottom, left: r.left, right: r.right };
  });
}

for (const { rute, dari, kedua } of HALAMAN) {
  test.describe(`${rute} di HP 360 px`, () => {
    test.use({ viewport: { width: 360, height: 740 } });

    test('tombol utama Ikut beta gratis, simulasi kedua, janji jujur', async ({ page }) => {
      await page.goto(rute);
      const utama = page.getByRole('link', { name: /Ikut beta gratis/ }).first();
      await expect(utama).toHaveAttribute('href', `${ORIGIN}/beta?dari=${dari}`);
      await expect(page.getByRole('link', { name: kedua })).toHaveAttribute('href', '#simulasi');
      await expect(page.getByText('Gratis selama beta · Simulasi tanpa daftar')).toBeVisible();
      // Semua ajakan menuju alamat yang sama: hero, sesudah simulasi, penutup, tombol menempel.
      const semua = await page
        .locator('a[href*="/beta?dari="]')
        .evaluateAll((as) => as.map((a) => a.getAttribute('href')));
      expect(semua).toHaveLength(4);
      expect(new Set(semua)).toEqual(new Set([`${ORIGIN}/beta?dari=${dari}`]));
    });

    test('tombol menempel: tersembunyi di hero, muncul saat gulir, tidak menutupi footer, tidak meluber', async ({
      page,
    }) => {
      await page.goto(rute);
      const tombol = page.locator('[data-menempel]');
      await expect(tombol).toBeHidden();
      await page.evaluate(() => {
        window.scrollTo(0, 700);
      });
      await expect(tombol).toBeVisible();
      const tengah = await tinggiTombol(page);
      expect(tengah.bottom).toBeLessThanOrEqual(740 + 1);
      expect(tengah.left).toBeGreaterThanOrEqual(0);
      expect(tengah.right).toBeLessThanOrEqual(360);
      await page.evaluate(() => {
        window.scrollTo(0, document.body.scrollHeight);
      });
      // Di ujung halaman bagian penutup sudah memuat tombol yang sama, jadi tombol menempel pergi
      // dan footer tidak tertutup.
      await expect(tombol).toBeHidden();
      const footer = await page.locator('footer').evaluate((el) => el.getBoundingClientRect());
      const akhir = await tinggiTombol(page);
      expect(footer.bottom).toBeLessThanOrEqual(akhir.top + 1);
      const lebar = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(lebar).toBeLessThanOrEqual(360);
    });

    test('tautan footer yang difokuskan tidak tertutup tombol menempel', async ({ page }) => {
      await page.goto(rute);
      await page.evaluate(() => {
        window.scrollTo(0, 900);
      });
      const tautan = page.locator('#fitur a, #privasi a').first();
      if ((await tautan.count()) === 0) return;
      await tautan.focus();
      await expect(page.locator('[data-menempel]')).toBeVisible();
      const [t, b] = await Promise.all([
        tautan.evaluate((el) => el.getBoundingClientRect().bottom),
        tinggiTombol(page),
      ]);
      expect(t).toBeLessThanOrEqual(b.top + 1);
    });

    test('aksesibilitas', async ({ page }) => {
      await page.goto(rute);
      await expectNoSeriousViolations(page, { tags: WCAG_TAGS });
      await page.evaluate(() => {
        window.scrollTo(0, 700);
      });
      await expectNoSeriousViolations(page, { tags: WCAG_TAGS });
    });
  });

  test.describe(`${rute} di desktop`, () => {
    test.use({ viewport: { width: 1280, height: 800 } });

    test('tombol hero, ajakan, tanpa tombol menempel', async ({ page }) => {
      await page.goto(rute);
      await expect(page.getByRole('link', { name: /Ikut beta gratis/ }).first()).toBeVisible();
      await expect(page.locator('[data-menempel]')).toBeHidden();
      await page.evaluate(() => {
        window.scrollTo(0, document.body.scrollHeight);
      });
      await expect(page.locator('[data-menempel]')).toBeHidden();
      await expect(page.getByRole('heading', { level: 2 }).last()).toBeVisible();
      await expectNoSeriousViolations(page, { tags: WCAG_TAGS });
    });
  });
}

test.describe('/beta', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('menjelaskan apa yang didapat dan langkah sesudah daftar; formulir tetap di layar pertama', async ({
    page,
  }) => {
    await page.goto('/beta?dari=sakuvo');
    await expect(page.getByRole('heading', { name: 'Yang kamu dapat' })).toBeVisible();
    await expect(page.getByText('Beta berlangsung 1 bulan.')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Sesudah kamu daftar' })).toBeVisible();
    await expect(page.getByText('Konfirmasi kode yang kami kirim ke emailmu.')).toBeVisible();
    const kirim = await page.getByRole('button', { name: 'Kirim kode' }).boundingBox();
    expect(kirim).not.toBeNull();
    expect((kirim?.y ?? 0) + (kirim?.height ?? 0)).toBeLessThanOrEqual(844);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
    await expectNoSeriousViolations(page, { tags: WCAG_TAGS });
  });

  test('blok tidak muncul di tahap kode dan keluar', async ({ page }) => {
    for (const q of ['?dari=sakuvo&tahap=kode', '?aksi=keluar']) {
      await page.goto(`/beta${q}`);
      await expect(page.getByRole('heading', { name: 'Yang kamu dapat' })).toHaveCount(0);
    }
  });
});

for (const { rute } of HALAMAN) {
  test.describe(`${rute}: simulasi isi sendiri dan tombol menempel di HP`, () => {
    test.use({ viewport: { width: 360, height: 740 } });

    test('mengisi simulasi menyingkirkan tombol menempel (papan ketik HP)', async ({ page }) => {
      await page.goto(rute);
      await page.locator('#simulasi').scrollIntoViewIfNeeded();
      const tombol = page.locator('[data-menempel]');
      await expect(tombol).toBeVisible();
      const kolom = page.locator('#simulasi input[type="text"]').first();
      await kolom.focus();
      await expect(tombol).toBeHidden();
      // Lepas fokus: tombol kembali.
      await kolom.blur();
      await expect(tombol).toBeVisible();
    });

    test('ajakan sesudah simulasi tetap ada dan menuju formulir', async ({ page }) => {
      await page.goto(rute);
      const sesudah = page.locator('aside[aria-label="Undangan beta"]');
      await expect(sesudah).toHaveCount(1);
      await expect(sesudah.getByRole('link', { name: /Ikut beta gratis/ })).toHaveAttribute(
        'href',
        /\/beta\?dari=(sakuvo|berdua)$/,
      );
    });
  });
}
