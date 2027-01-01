import { expect, test, type Page } from '@playwright/test';

/** Rasio logo mendatar (components/brand/logo): 1628 x 512. */
const RASIO = 1628 / 512;

async function ukuranLogo(page: Page) {
  return page.locator('svg[aria-label="Sakuvo"]').evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      return {
        lebar: r.width,
        tinggi: r.height,
        kanan: r.right,
        dalamPonsel: !!el.closest('figure'),
      };
    }),
  );
}

for (const [nama, lebar, tinggiMin] of [
  ['HP 360 px', 360, 32],
  ['desktop', 1280, 42],
] as const) {
  test.describe(`logo halaman publik di ${nama}`, () => {
    test.use({ viewport: { width: lebar, height: 800 } });

    for (const jalur of ['/sakuvo', '/berdua', '/beta']) {
      test(`${jalur}: ukuran nyata terbaca, rasio mendatar, tidak menabrak Masuk`, async ({
        page,
      }) => {
        await page.goto(jalur);
        const logo = await ukuranLogo(page);
        expect(logo.length).toBeGreaterThan(0);
        for (const l of logo) {
          // Regresi: aturan kotak lama (38 x 38) membuat lebar logo menyusut ke ~38 px.
          expect(l.lebar / l.tinggi).toBeGreaterThan(RASIO - 0.2);
          expect(l.lebar / l.tinggi).toBeLessThan(RASIO + 0.2);
          if (l.dalamPonsel) expect(l.tinggi).toBeGreaterThanOrEqual(24);
          else {
            expect(l.tinggi).toBeGreaterThanOrEqual(tinggiMin);
            expect(l.lebar).toBeGreaterThanOrEqual(tinggiMin * 3);
          }
        }
        const masuk = page.getByRole('link', { name: /^Masuk/ });
        if (await masuk.count()) {
          const kotak = await masuk.first().boundingBox();
          expect(logo[0]?.kanan).toBeLessThan(kotak?.x ?? 0);
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
          lebar,
        );
      });
    }
  });
}

test('halaman depan dan Berdua saling menaut di dua arah', async ({ page }) => {
  await page.goto('/sakuvo');
  const kePasangan = page.getByRole('link', { name: /untuk berdua/i });
  expect(await kePasangan.count()).toBeGreaterThanOrEqual(3); // navigasi, bagian fitur, footer
  for (const tautan of await kePasangan.all())
    await expect(tautan).toHaveAttribute('href', '/berdua');

  await page.getByRole('contentinfo').getByRole('link', { name: 'Untuk berdua' }).click();
  await expect(page).toHaveURL(/\/berdua$/);

  const kembali = page.getByRole('link', { name: /untuk sendiri|halaman depan/i });
  expect(await kembali.count()).toBeGreaterThanOrEqual(3); // logo, navigasi, footer
  for (const tautan of await kembali.all()) await expect(tautan).toHaveAttribute('href', '/');
});

test('/beta yang ditutup punya jalan kembali, dari logo dan dari tautan', async ({ page }) => {
  await page.goto('/beta');
  await expect(page.getByRole('heading', { name: 'Daftar tunggu belum dibuka' })).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Sakuvo, kembali ke halaman depan' }),
  ).toHaveAttribute('href', '/');
  await expect(page.getByRole('link', { name: 'Kembali ke Sakuvo' })).toHaveAttribute('href', '/');

  await page.goto('/beta?dari=berdua');
  await expect(page.getByRole('link', { name: 'Kembali ke Sakuvo' })).toHaveAttribute(
    'href',
    '/berdua',
  );
  await page.getByRole('link', { name: 'Sakuvo, kembali ke halaman depan' }).click();
  await expect(page).toHaveURL(/\/berdua$/);
});

test('robots.txt dan sitemap: hanya halaman depan di sakuvo.id yang ditawarkan', async ({
  request,
}) => {
  for (const host of ['sakuvo.id', 'www.sakuvo.id']) {
    const res = await request.get('/robots.txt', { headers: { Host: host } });
    expect(res.status(), host).toBe(200);
    const teks = await res.text();
    expect(teks).toContain('Allow: /$');
    expect(teks).toContain('Allow: /berdua$');
    for (const aset of ['/_next/', '/meong/', '/brand/', '/icons/'])
      expect(teks).toContain(`Allow: ${aset}`);
    expect(teks).toContain('Disallow: /');
    expect(teks).toContain('Sitemap: https://sakuvo.id/sitemap.xml');
    // /beta dirayapi supaya noindex-nya terbaca; jalur aplikasi tidak pernah diizinkan.
    expect(teks).not.toMatch(/Allow: \/(masuk|pribadi|bersama|api)/);
  }
  for (const host of ['dompet.novandafadly.com', '127.0.0.1:3100']) {
    const res = await request.get('/robots.txt', { headers: { Host: host } });
    const teks = await res.text();
    expect(teks, host).toContain('Disallow: /');
    expect(teks, host).not.toContain('Allow:');
    expect(teks, host).not.toContain('Sitemap:');
  }

  const peta = await (await request.get('/sitemap.xml')).text();
  expect(peta).toContain('<loc>https://sakuvo.id/</loc>');
  expect(peta).toContain('<loc>https://sakuvo.id/berdua</loc>');
  expect(peta).not.toContain('/beta');
  expect(peta).not.toMatch(/masuk|pribadi|bersama/);
});

test('robots dan sitemap tidak lewat proxy CSP (tanpa nonce)', async ({ request }) => {
  for (const jalur of ['/robots.txt', '/sitemap.xml']) {
    const res = await request.get(jalur, { headers: { Host: 'sakuvo.id' } });
    expect(res.headers()['content-security-policy'], jalur).toBeUndefined();
  }
});

test('/beta tetap noindex', async ({ page }) => {
  await page.goto('/beta');
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
});

// Prototipe = konfigurasi beta kosong: tidak ada ajakan, simulasi kembali jadi tombol utama.
for (const [rute, kedua] of [
  ['/sakuvo', 'Coba simulasi'],
  ['/berdua', 'Coba bagi porsi'],
] as const) {
  test(`${rute} tanpa konfigurasi beta: tanpa ajakan, simulasi tombol utama`, async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto(rute);
    await expect(page.getByRole('link', { name: /Ikut beta gratis/ })).toHaveCount(0);
    await expect(page.locator('[data-menempel]')).toHaveCount(0);
    await expect(page.getByRole('link', { name: new RegExp(kedua) })).toBeVisible();
    await expect(page.getByText('Tanpa daftar · Pakai data contoh')).toBeVisible();
  });
}
