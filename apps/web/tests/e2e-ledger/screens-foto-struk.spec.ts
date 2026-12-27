import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { asUser, spaceOf } from '../e2e-auth/helpers';
import { expect, test } from './fixtures';
import { OWNER } from './global-setup';

/**
 * Screenshot Catat dari foto struk untuk Delivery Gate. Bukan tes regresi: dilewati kecuali
 * `SHOTS_DIR` diisi. Rute baca dijawab di jaringan browser (tanpa penyedia AI sungguhan).
 * `SHOTS_DIR=... playwright test -c playwright.ledger.config.ts --project=data --no-deps screens-foto-struk`
 */
const DIR = process.env.SHOTS_DIR;
test.skip(DIR === undefined, 'screenshot hanya dengan SHOTS_DIR');
test.describe.configure({ mode: 'serial' });
test.setTimeout(120_000);

const today = () => new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);

async function jpeg(page: Page): Promise<Buffer> {
  const b64 = await page.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = 400;
    c.height = 600;
    const ctx = c.getContext('2d');
    if (!ctx) throw new Error('no ctx');
    ctx.fillStyle = '#f4efe2';
    ctx.fillRect(0, 0, 400, 600);
    ctx.fillStyle = '#222';
    ctx.font = '24px monospace';
    for (let i = 0; i < 12; i++)
      ctx.fillText(`Barang ${String(i + 1)}   ${String((i + 1) * 3500)}`, 20, 50 + i * 40);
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

test('siapkan dompet', async () => {
  const { uid, sid } = await spaceOf(OWNER, 'personal');
  await asUser(
    uid,
    `select api.create_account($1, $2, $3, 'operasional', 'bank', $4::date, 2000000) as r`,
    [randomUUID(), sid, 'BCA Shot', today()],
  ).catch(() => undefined);
});

const STATES = ['dipilih', 'terbaca', 'galat'] as const;

for (const theme of ['dark', 'light'] as const) {
  for (const w of [360, 390] as const) {
    for (const state of STATES) {
      test(`foto struk ${state} ${theme} ${String(w)}`, async ({ browser, ownerState }) => {
        const context = await browser.newContext({
          storageState: ownerState,
          viewport: { width: w, height: 800 },
          reducedMotion: 'reduce',
          baseURL: 'http://localhost:3301',
          serviceWorkers: 'block',
        });
        const page = await context.newPage();
        await page.route('**/pribadi/baca-struk', (route) =>
          state === 'galat'
            ? route.fulfill({
                status: 429,
                contentType: 'application/json',
                body: JSON.stringify({
                  error: 'quota_exceeded',
                  quota: { used: 15, limit: 15, remaining: 0, exhausted: true },
                }),
              })
            : route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({
                  preview: {
                    amount: 87_500,
                    description: 'Alfamart',
                    categoryId: null,
                    occurredOn: today(),
                    source: 'gemini',
                    quota: { used: 1, limit: 15, remaining: 14, exhausted: false },
                  },
                }),
              }),
        );
        await page.goto(`/pribadi/beranda?theme=${theme}`);
        await page.getByRole('button', { name: 'Catat', exact: true }).first().click();
        const dialog = page.getByRole('dialog');
        await expect(dialog).toBeVisible();
        await dialog.getByLabel('Pilih dari galeri').setInputFiles({
          name: 'struk.jpg',
          mimeType: 'image/jpeg',
          buffer: await jpeg(page),
        });
        await expect(dialog.getByText(/Foto siap/)).toBeVisible();
        if (state !== 'dipilih') {
          await dialog.getByRole('button', { name: 'Baca struk' }).click();
          await expect(
            dialog.getByTestId(state === 'galat' ? 'foto-error' : 'foto-info'),
          ).toBeVisible();
        }
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(500);
        await mkdir(DIR ?? '', { recursive: true });
        await page.screenshot({ path: `${DIR ?? ''}/foto-${state}-${theme}-${String(w)}.png` });
        await context.close();
      });
    }
  }
}
