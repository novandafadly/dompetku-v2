import { mkdir } from 'node:fs/promises';
import type { Locator, Page } from '@playwright/test';
import { adminQuery, expect, test } from './fixtures';
import { addWallet, chipsOf, openCatat, toasts } from './helpers';

/**
 * Screenshot adegan Meong (redesign Beranda/Anggaran/Tagihan) untuk Delivery Gate. Bukan tes
 * regresi: dilewati kecuali `SHOTS_DIR` diisi. Jam HP dipalsukan lewat `page.clock` supaya keempat
 * langit terlihat; zona waktu peramban sengaja bukan WIB (Asia/Makassar).
 * `SHOTS_DIR=... playwright test -c playwright.ledger.config.ts screens-meong`
 */
const DIR = process.env.SHOTS_DIR;
test.skip(DIR === undefined, 'screenshot hanya dengan SHOTS_DIR');
test.describe.configure({ mode: 'serial' });
test.setTimeout(300_000);

const main = (page: Page) => page.getByRole('main');
async function openUntil(open: () => Locator, sheet: Locator, field: Locator) {
  await expect(async () => {
    if ((await sheet.count()) === 0) await open().click();
    await expect(field).toBeVisible({ timeout: 2_000 });
  }).toPass();
}

const billSheet = (p: Page) =>
  p.getByRole('dialog', { name: /^(Tambah tagihan|Ubah tagihan)\s*(Pribadi|Bersama)$/ });
const budgetSheet = (p: Page) => p.getByRole('dialog', { name: /^Anggaran\s*(Pribadi|Bersama)$/ });
const ruangName = { pribadi: 'Pribadi', bersama: 'Bersama' } as const;

async function today(): Promise<{ iso: string; day: number }> {
  const [r] = await adminQuery<{ iso: string; day: number }>(
    "select to_char(app.today(),'YYYY-MM-DD') as iso, extract(day from app.today())::int as day",
  );
  if (!r) throw new Error('today');
  return r;
}

async function addBill(
  page: Page,
  ruang: 'pribadi' | 'bersama',
  b: { name: string; amount: number; kategori: string; day: number },
) {
  const t = await today();
  await page.goto(`/${ruang}/rencana?bagian=tagihan`);
  const sheet = billSheet(page);
  await openUntil(
    () => main(page).getByRole('button', { name: 'Tambah tagihan' }).first(),
    sheet,
    sheet.getByRole('textbox', { name: 'Nama' }),
  );
  await sheet.getByRole('textbox', { name: 'Nama' }).fill(b.name);
  await sheet.getByRole('textbox', { name: 'Perkiraan nominal' }).fill(String(b.amount));
  await sheet.getByRole('combobox', { name: 'Kategori' }).selectOption({ label: b.kategori });
  await sheet.getByRole('combobox', { name: 'Tanggal tiap bulan' }).selectOption(String(b.day));
  await sheet.getByLabel('Mulai').fill(`${t.iso.slice(0, 7)}-01`);
  await sheet.getByRole('button', { name: 'Simpan tagihan' }).click();
  await expect(
    toasts(page).getByText(`Tagihan ${b.name} disimpan · ${ruangName[ruang]}`),
  ).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

async function expense(page: Page, amount: number, chip: number): Promise<string> {
  await page.goto('/pribadi/beranda');
  const sheet = await openCatat(page);
  await page.keyboard.type(String(amount));
  const c = chipsOf(sheet).nth(chip);
  const name = ((await c.innerText()) || '').trim().split('\n')[0] ?? '';
  await c.click();
  await sheet.getByRole('button', { name: 'Simpan', exact: true }).click();
  await expect(
    toasts(page)
      .getByText(/Tersimpan di Pribadi/)
      .last(),
  ).toBeVisible();
  await expect(sheet).toHaveCount(0);
  return name;
}

async function setBudget(page: Page, kategori: string, amount: number, wajib: boolean) {
  await page.goto('/pribadi/rencana');
  const sheet = budgetSheet(page);
  await openUntil(
    () =>
      main(page)
        .getByRole('button', { name: /^Atur anggaran/ })
        .first(),
    sheet,
    sheet.getByRole('textbox', { name: 'Anggaran periode ini' }),
  );
  await sheet.getByRole('combobox', { name: 'Kategori' }).selectOption({ label: kategori });
  await sheet.getByRole('textbox', { name: 'Anggaran periode ini' }).fill(String(amount));
  if (wajib) await sheet.getByRole('switch', { name: 'Wajib' }).click();
  await sheet.getByRole('button', { name: 'Simpan anggaran' }).click();
  await expect(toasts(page).getByText(`Anggaran ${kategori} disimpan · Pribadi`)).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

const WAKTU = { pagi: '08:00', siang: '12:30', sore: '16:00', malam: '21:00' } as const;
const WIDTHS = [360, 1280] as const;

test('siapkan dompet', async ({ page }) => {
  const t = await today();
  await addWallet(page, 'pribadi', 'BCA', 8_000_000);
  const k1 = await expense(page, 850_000, 0);
  const k2 = await expense(page, 410_000, 1);
  const k3 = await expense(page, 224_000, 2);
  await setBudget(page, k1, 1_000_000, true);
  await setBudget(page, k2, 500_000, false);
  await setBudget(page, k3, 100_000, false);
  const soon = (n: number) => Math.min(t.day + n, 28);
  await addBill(page, 'pribadi', {
    name: 'Netflix',
    amount: 54_000,
    kategori: 'Langganan',
    day: soon(2),
  });
  await addBill(page, 'pribadi', {
    name: 'Listrik PLN',
    amount: 485_000,
    kategori: 'Cicilan & Tagihan',
    day: soon(5),
  });
  await addBill(page, 'pribadi', {
    name: 'Internet',
    amount: 350_000,
    kategori: 'Cicilan & Tagihan',
    day: soon(5),
  });
});

for (const [nama, jam] of Object.entries(WAKTU)) {
  for (const theme of ['dark', 'light'] as const) {
    for (const w of WIDTHS) {
      test(`beranda ${nama} ${theme} ${String(w)}`, async ({ browser, ownerState }) => {
        const context = await browser.newContext({
          storageState: ownerState,
          viewport: { width: w, height: w === 1280 ? 800 : 800 },
          timezoneId: 'Asia/Makassar',
          reducedMotion: 'reduce',
          baseURL: 'http://localhost:3301',
        });
        const page = await context.newPage();
        const hari = new Date();
        const [h = 0, m = 0] = jam.split(':').map(Number);
        // Jam dinding di Asia/Makassar (UTC+8) = jam yang diinginkan.
        const fixed = Date.UTC(
          hari.getUTCFullYear(),
          hari.getUTCMonth(),
          hari.getUTCDate(),
          h - 8,
          m,
        );
        if (process.env.NOCLOCK === undefined) await page.clock.setFixedTime(fixed);
        await page.goto(`/pribadi/beranda?theme=${theme}`);
        if (process.env.NOCLOCK === undefined)
          await expect(page.locator('html')).toHaveAttribute('data-waktu', nama);
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        await expect(page.getByRole('main')).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(400);
        await mkdir(DIR ?? '', { recursive: true });
        await page.screenshot({ path: `${DIR ?? ''}/beranda-${nama}-${theme}-${String(w)}.png` });
        await context.close();
      });
    }
  }
}

const HALAMAN = {
  anggaran: '/pribadi/rencana',
  tagihan: '/pribadi/rencana?bagian=tagihan',
} as const;
for (const [halaman, path] of Object.entries(HALAMAN)) {
  for (const theme of ['dark', 'light'] as const) {
    for (const w of WIDTHS) {
      test(`${halaman} ${theme} ${String(w)}`, async ({ browser, ownerState }) => {
        const context = await browser.newContext({
          storageState: ownerState,
          viewport: { width: w, height: 800 },
          reducedMotion: 'reduce',
          baseURL: 'http://localhost:3301',
        });
        const page = await context.newPage();
        await page.goto(`${path}${path.includes('?') ? '&' : '?'}theme=${theme}`);
        await expect(page.getByRole('main')).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(500);
        const h = await page.evaluate(() => document.documentElement.scrollHeight);
        await page.setViewportSize({ width: w, height: Math.min(h, 2400) });
        await page.waitForTimeout(250);
        await page.screenshot({ path: `${DIR ?? ''}/${halaman}-${theme}-${String(w)}.png` });
        await context.close();
      });
    }
  }
}
