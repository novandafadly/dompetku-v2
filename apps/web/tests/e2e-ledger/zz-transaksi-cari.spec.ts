import { randomUUID } from 'node:crypto';
import { expectNoSeriousViolations } from '../e2e/axe';
import { asUser, noHorizontalScroll, spaceOf } from '../e2e-auth/helpers';
import { expect, test } from './fixtures';
import { OWNER } from './global-setup';

/**
 * Transaksi mode nyata: cari teks + filter kategori/dompet/rentang tanggal (formulir GET, disaring di
 * SQL): hasil dan URL bisa ditautkan, Atur ulang mengembalikan semua, 320 px bebas gulir horizontal,
 * axe 0 pelanggaran serius.
 */
test.describe.configure({ mode: 'serial' });

function wibToday(): string {
  return new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
}

test('cari teks dan filter dompet/tanggal di Transaksi nyata', async ({ page }) => {
  const { uid, sid } = await spaceOf(OWNER, 'personal');
  const today = wibToday();
  const [a] = await asUser<{ r: { account_id: string } }>(
    uid,
    `select api.create_account($1, $2, $3, 'operasional', 'bank', $4::date, 3000000) as r`,
    [randomUUID(), sid, 'Dompet Cari QX', today],
  );
  const acc = a?.r.account_id;
  expect(acc).toBeTruthy();
  const [c] = await asUser<{ id: string }>(
    uid,
    `select id from app.categories where space_id = $1 and type = 'expense' and parent_id is null order by sort_order limit 1`,
    [sid],
  );
  const cat = c?.id;
  const entryIds: string[] = [];
  const add = async (desc: string, amount: number) => {
    const [r] = await asUser<{ id: string }>(
      uid,
      `select (api.create_entry(p_client_id => $1, p_space_id => $2, p_account_id => $3,
         p_kind => 'expense', p_amount => $4, p_category_id => $5, p_description => $6)
         ->> 'entry_id') as id`,
      [randomUUID(), sid, acc, amount, cat, desc],
    );
    if (r) entryIds.push(r.id);
  };
  await add('Zebra kopi QX', 21_000);
  await add('Zebra bensin QX', 43_000);

  await page.goto('/pribadi/transaksi');
  const form = page.getByRole('search', { name: 'Cari transaksi' });
  await form.getByRole('searchbox').fill('kopi qx');
  await form.getByRole('button', { name: 'Cari' }).click();
  await expect(page).toHaveURL(/[?&]q=kopi\+qx|[?&]q=kopi%20qx/);
  await expect(page.getByText('Zebra kopi QX')).toBeVisible();
  await expect(page.getByText('Zebra bensin QX')).toHaveCount(0);

  // Dompet + rentang tanggal: hari ini ada, kemarin tidak.
  await page.goto('/pribadi/transaksi');
  await page.locator('details > summary', { hasText: 'Filter' }).click();
  await page.getByLabel('Dompet', { exact: true }).selectOption({ label: 'Dompet Cari QX' });
  await page.getByLabel('Dari tanggal').fill(today);
  await page.getByLabel('Sampai tanggal').fill(today);
  await page.getByRole('button', { name: 'Terapkan' }).click();
  await expect(page.getByText('Zebra kopi QX')).toBeVisible();
  await expect(page.getByText('Zebra bensin QX')).toBeVisible();
  await expectNoSeriousViolations(page);

  await page.goto(`/pribadi/transaksi?sampai=${ago(1)}&q=zebra`);
  await expect(page.getByText('Tidak ada yang cocok dengan “zebra”.')).toBeVisible();
  await page.getByRole('link', { name: 'Atur ulang' }).click();
  await expect(page).not.toHaveURL(/q=/);
  await expect(page.getByText('Zebra kopi QX')).toBeVisible();

  // Nilai rusak tidak pernah 500.
  const res = await page.goto(
    '/pribadi/transaksi?q=%25_&kategori=x&dompet=y&dari=2026-02-30&sampai=zzz',
  );
  expect(res?.status()).toBe(200);

  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/pribadi/transaksi?q=zebra');
  await page.locator('details > summary', { hasText: 'Filter' }).click();
  await noHorizontalScroll(page);
  await page.screenshot({
    path: '/tmp/claude-0/sdd/shots14/transaksi-cari-320.png',
    fullPage: true,
  });

  // Rapikan: entri dibatalkan agar riwayat 30 hari tidak menggeser chip saran kategori spec lain.
  for (const id of entryIds) {
    await asUser(uid, `select api.void_entry($1, $2, 1)`, [randomUUID(), id]);
  }
});

function ago(days: number): string {
  return new Date(Date.now() + 7 * 3_600_000 - days * 86_400_000).toISOString().slice(0, 10);
}
