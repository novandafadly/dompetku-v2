// Uji dokumen lokal tanpa membuka server dan tanpa menghubungi layanan luar.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const repo = new URL('../../../', import.meta.url);
const web = createRequire(new URL('apps/web/package.json', repo));
const { chromium } = web('@playwright/test');
const { default: AxeBuilder } = web('@axe-core/playwright');
const browser = await chromium.launch({
  executablePath: process.env.PW_CHROMIUM_PATH || undefined,
});
const asal = 'http://studi.invalid';
const masalah = [];
let jumlah = 0;

async function uji(width) {
  const context = await browser.newContext({
    viewport: { width, height: width === 320 ? 640 : 844 },
    reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  page.on('pageerror', (err) => masalah.push(err.message));
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (
      url.origin !== asal ||
      !/^\/(docs\/product\/pilot\/simulasi\/|apps\/web\/(src\/app\/|public\/meong\/))/.test(
        url.pathname,
      )
    ) {
      masalah.push(url.pathname);
      return route.abort();
    }
    await route.fulfill({ path: fileURLToPath(new URL(url.pathname.slice(1), repo)) });
  });
  await page.goto(asal + '/docs/product/pilot/simulasi/index.html');
  await page.evaluate(() => document.fonts.ready);
  const klik = (a) =>
    page
      .locator('[data-aksi="' + a + '"]:visible')
      .last()
      .click();
  const angka = async (n) => assert.equal(await page.locator('.saldo').textContent(), n);
  const simpan = () => page.locator('#simpan').click();
  async function periksa(tema, ruang, layar) {
    const kasus = [width, tema, ruang, layar].join(' ');
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), kasus);
    const { violations } = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    jumlah++;
    for (const v of violations) masalah.push(kasus + ' ' + v.id + ' ' + v.impact);
  }
  for (const tema of ['gelap', 'terang']) {
    if (tema === 'terang') await klik('tema');
    for (const ruang of [0, 1]) {
      await klik('ruang' + ruang);
      await periksa(tema, ruang, 'Beranda');
      await klik('catat');
      await periksa(tema, ruang, 'Catat');
      await page.keyboard.press('Escape');
      await klik('acuan');
      await page.locator('#foto').evaluate((img) => img.decode());
      await klik('foto1');
      await page.locator('#foto').evaluate((img) => img.decode());
      await klik('tutup');
    }
  }
  await klik('ruang0');
  await klik('catat');
  await page.keyboard.type('35000');
  assert.equal(await page.locator('#nominal').inputValue(), '35.000');
  await page.getByText('Kopi & Camilan', { exact: true }).click();
  await simpan();
  await angka('Rp13.209.500');
  await klik('ruang1');
  await angka('Rp6.178.500');
  await klik('ruang0');
  await klik('catat');
  await page.fill('#nominal', '120000');
  await page.locator('#opsi label').first().click();
  await klik('tujuan1');
  assert.equal(await page.locator('#opsi input:checked').count(), 0);
  assert.equal(await page.locator('#dompet option:checked').innerText(), 'Kas Rumah');
  await simpan();
  assert.match(await page.locator('#pesan').innerText(), /Pilih kategori/);
  await page.getByText('Belanja Dapur', { exact: true }).click();
  await simpan();
  await angka('Rp6.058.500');
  await page.getByRole('button', { name: 'Urungkan' }).click();
  await angka('Rp6.178.500');
  await klik('reset');
  await klik('ulang');
  await angka('Rp13.244.500');
  await context.close();
  console.log('Alur pengeluaran selesai pada lebar', width);
}

try {
  for (const width of [320, 390, 1280]) await uji(width);
  assert.deepEqual(masalah, []);
  console.log(jumlah, 'pemeriksaan axe selesai tanpa temuan.');
} finally {
  await browser.close();
}
