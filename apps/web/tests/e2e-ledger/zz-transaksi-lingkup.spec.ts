import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { expectNoSeriousViolations } from '../e2e/axe';
import { asUser, noHorizontalScroll, spaceOf } from '../e2e-auth/helpers';
import { adminQuery, expect, test } from './fixtures';
import { OWNER } from './global-setup';

/**
 * Transaksi: lingkup pencarian kata kunci (UX-A04), filter kategori induk + rincian (termasuk yang
 * diarsipkan), dan tautan "Di luar rincian" dari Rencana. Data milik spec ini (kategori "Induk QX").
 * Tangkapan layar hanya dengan `SHOTS_DIR`.
 */
test.describe.configure({ mode: 'serial' });
test.setTimeout(240_000);

const SHOTS = process.env.SHOTS_DIR;

const wib = (daysAgo = 0) =>
  new Date(Date.now() + 7 * 3_600_000 - daysAgo * 86_400_000).toISOString().slice(0, 10);

const ids = { parent: '', gigi: '', lab: '', lama: '' };
const entryIds: string[] = [];
let uid = '';

test('data: induk dengan rincian (satu beranggaran, satu tanpa, satu diarsipkan)', async () => {
  const sp = await spaceOf(OWNER, 'personal');
  uid = sp.uid;
  const sid = sp.sid;
  const [acc] = await asUser<{ r: { account_id: string } }>(
    uid,
    `select api.create_account($1, $2, 'Dompet Lingkup QX', 'operasional', 'bank', $3::date, 5000000) as r`,
    [randomUUID(), sid, wib(120)],
  );
  const account = acc?.r.account_id;
  expect(account).toBeTruthy();
  const cat = async (name: string, parent: string | null) => {
    const [r] = await adminQuery<{ id: string }>(
      `insert into app.categories (space_id, parent_id, type, name, icon)
       values ($1, $2, 'expense', $3, 'Receipt') returning id::text`,
      [sid, parent, name],
    );
    return r?.id ?? '';
  };
  ids.parent = await cat('Induk QX', null);
  ids.gigi = await cat('Gigi QX', ids.parent);
  ids.lab = await cat('Lab QX', ids.parent);
  ids.lama = await cat('Obat Lama QX', ids.parent);
  const month = '(select label_month from app.pay_period($1, app.today()))';
  for (const [id, amount] of [
    [ids.parent, 800_000],
    [ids.gigi, 300_000],
  ] as const) {
    await adminQuery(
      `insert into app.budgets (space_id, category_id, month, amount, wajib, updated_by)
       select $1, $2, ${month}, $3, false, u.id from auth."user" u limit 1`,
      [sid, id, amount],
    );
  }
  const add = async (categoryId: string, amount: number, description: string, daysAgo = 0) => {
    const [r] = await asUser<{ id: string }>(
      uid,
      `select (api.create_entry(p_client_id => $1, p_space_id => $2, p_account_id => $3,
         p_kind => 'expense', p_amount => $4, p_category_id => $5, p_description => $6,
         p_occurred_on => $7::date) ->> 'entry_id') as id`,
      [randomUUID(), sid, account, amount, categoryId, description, wib(daysAgo)],
    );
    if (r) entryIds.push(r.id);
  };
  await add(ids.parent, 40_000, 'Vitamin QX');
  await add(ids.gigi, 100_000, 'Tambal QX');
  await add(ids.lab, 60_000, 'Cek darah QX');
  await add(ids.lama, 30_000, 'Obat lama QX');
  await add(ids.parent, 25_000, 'Unikorn lama QX', 70);
  await adminQuery(`update app.categories set archived_at = now() where id = $1`, [ids.lama]);
});

test('kata kunci di bulan lain: kosong menyebut kata kunci + bulan, lalu 12 bulan terakhir dan kembali', async ({
  page,
}) => {
  await page.goto('/pribadi/transaksi?q=unikorn');
  await expect(page.getByText(/^Tidak ada yang cocok dengan “unikorn” di /)).toBeVisible();
  await page.getByRole('link', { name: 'Cari di 12 bulan terakhir' }).click();
  await expect(page).toHaveURL(/dari=\d{4}-\d{2}-01/);
  await expect(page.getByText('Unikorn lama QX')).toBeVisible();
  const note = page.getByTestId('cari-lingkup');
  await expect(note).toContainText('Mencari di');
  await note.getByRole('link', { name: /^Kembali ke / }).click();
  await expect(page).not.toHaveURL(/dari=/);
  await expect(page).toHaveURL(/q=unikorn/);
  await expect(page.getByText('Unikorn lama QX')).toHaveCount(0);
});

test('hasil ada di bulan ini: baris kecil + tombol; filter lain terbawa', async ({ page }) => {
  await page.goto(`/pribadi/transaksi?q=vitamin&kategori=${ids.parent}`);
  await expect(page.getByText('Vitamin QX')).toBeVisible();
  await expect(page.getByTestId('cari-lingkup')).toContainText('hanya melihat');
  await page.getByRole('link', { name: 'Cari di 12 bulan terakhir' }).click();
  await expect(page).toHaveURL(new RegExp(`kategori=${ids.parent}`));
  await expect(page).toHaveURL(/q=vitamin/);
  await expect(page.getByText('Vitamin QX')).toBeVisible();
});

test('kategori induk = induk + rincian (juga arsip); langsung dan kecuali', async ({ page }) => {
  const range = `dari=${wib(30)}&sampai=${wib()}`;
  const visible = async (names: string[], hidden: string[]) => {
    for (const n of names) await expect(page.getByText(n, { exact: true })).toBeVisible();
    for (const n of hidden) await expect(page.getByText(n, { exact: true })).toHaveCount(0);
  };
  await page.goto(`/pribadi/transaksi?kategori=${ids.parent}&${range}`);
  await visible(['Vitamin QX', 'Tambal QX', 'Cek darah QX', 'Obat lama QX'], ['Unikorn lama QX']);
  await page.goto(`/pribadi/transaksi?kategori=${ids.parent}:langsung&${range}`);
  await visible(['Vitamin QX'], ['Tambal QX', 'Cek darah QX', 'Obat lama QX']);
  await page.goto(`/pribadi/transaksi?kategori=${ids.parent}&kecuali=${ids.gigi}&${range}`);
  await visible(['Vitamin QX', 'Cek darah QX', 'Obat lama QX'], ['Tambal QX']);
  // Pilihan filter: rincian di bawah induk, arsip bertanda.
  await page.goto(`/pribadi/transaksi?kategori=${ids.parent}:langsung`);
  await page.locator('details > summary', { hasText: 'Filter' }).click();
  const select = page.getByLabel('Kategori', { exact: true });
  await expect(select).toHaveValue(`${ids.parent}:langsung`);
  const texts = await select.locator('option').allTextContents();
  const at = (t: string) => texts.findIndex((x) => x.includes(t));
  expect(at('Induk QX (dengan rincian)')).toBeGreaterThan(-1);
  expect(at('Induk QX (langsung ke induk saja)')).toBe(at('Induk QX (dengan rincian)') + 1);
  expect(at('Gigi QX')).toBeGreaterThan(at('Induk QX (langsung ke induk saja)'));
  expect(at('Obat Lama QX (diarsipkan)')).toBeGreaterThan(-1);
  await expectNoSeriousViolations(page);
});

test('Rencana: terpakai dari anggaran induk + Di luar rincian bertaut ke Transaksi tersaring', async ({
  page,
}) => {
  await page.goto('/pribadi/rencana');
  const region = page.getByRole('region', { name: 'Rincian anggaran' });
  await expect(region).toContainText('Terpakai');
  const link = region.getByRole('link', { name: /^Di luar rincian/ });
  // 40.000 (induk) + 60.000 (Lab) + 30.000 (Obat lama, arsip) = 130.000; Gigi (100.000) beranggaran sendiri.
  await expect(link).toContainText('Rp 130.000');
  await link.click();
  await expect(page).toHaveURL(/kecuali=/);
  for (const n of ['Vitamin QX', 'Cek darah QX', 'Obat lama QX'])
    await expect(page.getByText(n, { exact: true })).toBeVisible();
  await expect(page.getByText('Tambal QX')).toHaveCount(0);
});

test('320 px: bebas gulir horizontal, axe bersih', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  for (const url of [
    '/pribadi/transaksi?q=unikorn',
    `/pribadi/transaksi?q=unikorn&dari=${wib(300)}&sampai=${wib()}`,
    '/pribadi/rencana',
  ]) {
    await page.goto(url);
    await page.waitForLoadState('networkidle');
    await noHorizontalScroll(page);
    await expectNoSeriousViolations(page);
  }
});

test.describe('tangkapan layar', () => {
  test.skip(SHOTS === undefined, 'tangkapan layar hanya dengan SHOTS_DIR');
  for (const theme of ['dark', 'light'] as const) {
    for (const w of [360, 390] as const) {
      test(`lingkup ${theme} ${String(w)}`, async ({ browser, ownerState }) => {
        const context = await browser.newContext({
          storageState: ownerState,
          viewport: { width: w, height: 800 },
          reducedMotion: 'reduce',
          baseURL: 'http://localhost:3301',
        });
        const page = await context.newPage();
        const shots: [string, string, (() => Promise<void>) | undefined][] = [
          ['kosong', `/pribadi/transaksi?q=unikorn&theme=${theme}`, undefined],
          ['ada', `/pribadi/transaksi?q=vitamin&theme=${theme}`, undefined],
          [
            'rentang',
            `/pribadi/transaksi?q=unikorn&dari=${wib(300)}&sampai=${wib()}&theme=${theme}`,
            undefined,
          ],
          [
            'kategori',
            `/pribadi/transaksi?kategori=${ids.parent}&dari=${wib(30)}&sampai=${wib()}&theme=${theme}`,
            undefined,
          ],
          ['rencana', `/pribadi/rencana?theme=${theme}`, undefined],
        ];
        for (const [name, url, prep] of shots) {
          await page.goto(url);
          await page.waitForLoadState('networkidle');
          await prep?.();
          await page.evaluate(() => document.fonts.ready);
          await page.waitForTimeout(300);
          const h = await page.evaluate(() => document.documentElement.scrollHeight);
          await page.setViewportSize({ width: w, height: Math.min(Math.max(h, 800), 2600) });
          await mkdir(SHOTS ?? '', { recursive: true });
          await page.screenshot({ path: `${SHOTS ?? ''}/${name}-${theme}-${String(w)}.png` });
          await page.setViewportSize({ width: w, height: 800 });
        }
        await context.close();
      });
    }
  }
});

test('rapikan: entri dibatalkan agar riwayat saran kategori spec lain tidak bergeser', async () => {
  for (const id of entryIds) {
    await asUser(uid, `select api.void_entry($1, $2, 1)`, [randomUUID(), id]);
  }
});
