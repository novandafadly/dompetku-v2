import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import { expectNoSeriousViolations } from '../e2e/axe';
import { asUser, noHorizontalScroll, spaceOf } from '../e2e-auth/helpers';
import { adminQuery, expect, test } from './fixtures';
import { OWNER } from './global-setup';
import { expectRouteBudget } from './helpers';

/**
 * Catat dari foto struk (e2e:ledger, mode nyata). Penyedia AI TIDAK dipanggil sungguhan: rute baca
 * (`POST /pribadi/baca-struk`) dijawab di lapisan jaringan browser (`page.route`), sama seperti
 * penyedia palsu di tes server. Rute unggah struk memakai server nyata (kunci enkripsi e2e).
 * - memilih foto saja = nol permintaan ke rute baca;
 * - baca lalu ubah lalu Simpan = satu transaksi dan satu foto;
 * - unggah foto gagal = transaksi tetap tersimpan dan orang diberi tahu.
 */
// Service worker PWA diblokir: `route` Playwright tidak melihat fetch yang lewat service worker.
test.use({ serviceWorkers: 'block' });
test.describe.configure({ mode: 'serial' });
test.setTimeout(60_000);

const WALLET = 'BCA Foto';
const wibToday = () => new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);

async function jpeg(page: Page): Promise<Buffer> {
  const b64 = await page.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = 600;
    c.height = 900;
    const ctx = c.getContext('2d');
    if (!ctx) throw new Error('no ctx');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, 600, 900);
    ctx.fillStyle = '#000';
    ctx.font = '32px monospace';
    ctx.fillText('ALFAMART  TOTAL 87.500', 20, 60);
    const blob: Blob = await new Promise((r) => {
      c.toBlob(
        (b) => {
          r(b ?? new Blob());
        },
        'image/jpeg',
        0.9,
      );
    });
    const buf = new Uint8Array(await blob.arrayBuffer());
    let s = '';
    for (const x of buf) s += String.fromCharCode(x);
    return btoa(s);
  });
  return Buffer.from(b64, 'base64');
}

const PREVIEW = {
  amount: 87_500,
  needsCheck: false,
  description: 'Alfamart',
  categoryId: null,
  occurredOn: wibToday(),
  source: 'gemini',
  quota: { used: 1, limit: 15, remaining: 14, exhausted: false },
};

async function openCatat(page: Page) {
  await page.getByRole('button', { name: 'Catat', exact: true }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  return dialog;
}

let sid = '';

test('siapkan dompet', async ({ page }) => {
  const sp = await spaceOf(OWNER, 'personal');
  sid = sp.sid;
  await asUser(
    sp.uid,
    `select api.create_account($1, $2, $3, 'operasional', 'bank', $4::date, 2000000) as r`,
    [randomUUID(), sid, WALLET, wibToday()],
  );
  await page.goto('/pribadi/beranda');
});

test('memilih foto saja tidak mengirim apa pun ke rute baca; baca lalu ubah lalu Simpan = satu transaksi + satu foto', async ({
  page,
}) => {
  await page.goto('/pribadi/beranda');
  let readCalls = 0;
  let readBytes = 0;
  await page.context().route('**/pribadi/baca-struk', async (route) => {
    readCalls += 1;
    readBytes = route.request().postDataBuffer()?.length ?? 0;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'cache-control': 'no-store' },
      body: JSON.stringify({ preview: PREVIEW }),
    });
  });
  const foto = await jpeg(page);
  const dialog = await openCatat(page);
  await dialog.getByLabel('Pilih dari galeri').setInputFiles({
    name: 'struk.jpg',
    mimeType: 'image/jpeg',
    buffer: foto,
  });
  await expect(dialog.getByText(/Foto siap/)).toBeVisible();
  await expect(dialog.getByTestId('foto-disclosure')).toContainText(
    'Google Gemini atau Anthropic Claude',
  );
  await page.waitForTimeout(500);
  expect(readCalls).toBe(0);

  await dialog.getByRole('button', { name: 'Baca struk' }).click();
  await expect(dialog.getByTestId('foto-info')).toContainText('Terbaca dengan Gemini');
  expect(readCalls).toBe(1);
  // Yang dikirim = foto yang sudah digambar ulang (JPEG tanpa EXIF), bukan berkas asli.
  expect(readBytes).toBeGreaterThan(0);
  expect(readBytes).toBeLessThanOrEqual(1_800_000);
  await expect(dialog.getByLabel('Nominal')).toHaveValue('87.500');

  const [before] = await adminQuery<{ n: number }>(
    `select count(*)::int as n from app.entries where space_id = $1`,
    [sid],
  );
  // Ubah nominal sebelum Simpan.
  await dialog.getByLabel('Nominal').fill('85.000');
  await dialog.getByLabel(/^Keterangan/).fill('Alfamart foto');
  await dialog.getByRole('radio', { name: 'Belanja' }).click();
  await dialog.getByRole('button', { name: /Simpan/i }).click();
  await expect(dialog).toBeHidden();

  const rows = await adminQuery<{ id: string; amount: string }>(
    `select e.id, (select abs(max(l.amount))::text from app.entry_lines l where l.entry_id = e.id) as amount
       from app.entries e
      where e.space_id = $1 and e.description = 'Alfamart foto'`,
    [sid],
  );
  expect(rows).toHaveLength(1);
  expect(rows[0]?.amount).toBe('85000');
  const [after] = await adminQuery<{ n: number }>(
    `select count(*)::int as n from app.entries where space_id = $1`,
    [sid],
  );
  expect(after?.n).toBe((before?.n ?? 0) + 1);
  const att = await adminQuery<{ n: number }>(
    `select count(*)::int as n from app.entry_attachments where entry_id = $1`,
    [rows[0]?.id],
  );
  expect(att[0]?.n).toBe(1);
  expect(readCalls).toBe(1);
});

test('unggah foto gagal: transaksi tetap tersimpan dan orang diberi tahu', async ({ page }) => {
  await page.goto('/pribadi/beranda');
  await page.context().route('**/pribadi/transaksi/*/struk', async (route) => {
    if (route.request().method() === 'POST') {
      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'not_configured' }),
      });
    } else await route.continue();
  });
  const foto = await jpeg(page);
  const dialog = await openCatat(page);
  await dialog.getByLabel('Pilih dari galeri').setInputFiles({
    name: 'struk.jpg',
    mimeType: 'image/jpeg',
    buffer: foto,
  });
  await expect(dialog.getByText(/Foto siap/)).toBeVisible();
  await dialog.getByLabel('Nominal').fill('12.345');
  await dialog.getByLabel(/^Keterangan/).fill('Foto gagal unggah');
  await dialog.getByRole('radio', { name: 'Belanja' }).click();
  await dialog.getByRole('button', { name: /Simpan/i }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(/Foto struk belum ikut tersimpan/).first()).toBeVisible();
  const rows = await adminQuery<{ id: string }>(
    `select id from app.entries where space_id = $1 and description = 'Foto gagal unggah'`,
    [sid],
  );
  expect(rows).toHaveLength(1);
  const att = await adminQuery<{ n: number }>(
    `select count(*)::int as n from app.entry_attachments where entry_id = $1`,
    [rows[0]?.id],
  );
  expect(att[0]?.n).toBe(0);
});

test('total tidak terbaca: toko dan tanggal terisi, nominal kosong, nominal tidak pernah ditebak', async ({
  page,
}) => {
  await page.goto('/pribadi/beranda');
  await page.context().route('**/pribadi/baca-struk', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ preview: { ...PREVIEW, amount: null, description: 'Nota tulis' } }),
    }),
  );
  const foto = await jpeg(page);
  const dialog = await openCatat(page);
  await dialog.getByLabel('Pilih dari galeri').setInputFiles({
    name: 'struk.jpg',
    mimeType: 'image/jpeg',
    buffer: foto,
  });
  await dialog.getByRole('button', { name: 'Baca struk' }).click();
  await expect(dialog.getByTestId('foto-info')).toContainText('Total tidak terbaca');
  await expect(dialog.getByLabel('Nominal')).toHaveValue('');
  await expect(dialog.getByLabel(/^Keterangan/)).toHaveValue('Nota tulis');
  await expect(dialog.getByRole('button', { name: /Simpan/i })).toBeDisabled();
  await dialog.getByLabel('Nominal').fill('40.000');
  await dialog.getByRole('radio', { name: 'Belanja' }).click();
  await expect(dialog.getByRole('button', { name: /Simpan/i })).toBeEnabled();
});

test('total ragu: nominal terisi dan ditandai Perlu cek', async ({ page }) => {
  await page.goto('/pribadi/beranda');
  await page.context().route('**/pribadi/baca-struk', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ preview: { ...PREVIEW, needsCheck: true } }),
    }),
  );
  const foto = await jpeg(page);
  const dialog = await openCatat(page);
  await dialog.getByLabel('Pilih dari galeri').setInputFiles({
    name: 'struk.jpg',
    mimeType: 'image/jpeg',
    buffer: foto,
  });
  await dialog.getByRole('button', { name: 'Baca struk' }).click();
  await expect(dialog.getByTestId('foto-info')).toContainText('Perlu cek');
  await expect(dialog.getByLabel('Nominal')).toHaveValue('87.500');
});

test('kuota habis: pesan jelas dan foto tetap menempel; 320 px bebas gulir dan axe', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/pribadi/beranda');
  await page.context().route('**/pribadi/baca-struk', (route) =>
    route.fulfill({
      status: 429,
      contentType: 'application/json',
      body: JSON.stringify({
        error: 'quota_exceeded',
        quota: { used: 15, limit: 15, remaining: 0, exhausted: true },
      }),
    }),
  );
  const foto = await jpeg(page);
  const dialog = await openCatat(page);
  await dialog.getByLabel('Pilih dari galeri').setInputFiles({
    name: 'struk.jpg',
    mimeType: 'image/jpeg',
    buffer: foto,
  });
  await dialog.getByRole('button', { name: 'Baca struk' }).click();
  await expect(dialog.getByTestId('foto-error')).toContainText('Kuota AI hari ini habis');
  await expect(dialog.getByRole('button', { name: 'Baca struk' })).toBeVisible();
  await noHorizontalScroll(page);
  await expectNoSeriousViolations(page);
});

test('budget JS Beranda tetap <= 162 kB (bagian foto dimuat malas)', async ({
  browser,
  ownerState,
}) => {
  await expectRouteBudget(browser, ownerState, '/pribadi/beranda');
});
