import { expectNoSeriousViolations } from '../e2e/axe';
import { noHorizontalScroll } from '../e2e-auth/helpers';
import { adminQuery, expect, test } from './fixtures';
import { addWallet, catatSheet, chipsOf, openCatat, toasts } from './helpers';

/**
 * Catat nyata: dropdown Tanggal menawarkan 14 hari terakhir + `Tanggal lain…` (kolom tanggal berbatas
 * tanggal dompet dibuka .. hari ini). Transaksi bertanggal lama tersimpan dan muncul di bulannya.
 */
test.describe.configure({ mode: 'serial' });

const WALLET = 'Dompet Tgl Lain QX';

test('Tanggal lain… di Catat menyimpan transaksi bertanggal lebih dari 14 hari lalu', async ({
  page,
}) => {
  await addWallet(page, 'pribadi', WALLET, 500_000);
  // Dompet dibuka 60 hari lalu (hanya untuk uji: dompet baru selalu dibuka hari ini).
  await adminQuery(`update app.accounts set opened_on = opened_on - 60 where name = $1`, [WALLET]);
  const old = (await adminQuery<{ d: string }>(`select (app.today() - 30)::text as d`))[0]?.d;
  const before = (await adminQuery<{ d: string }>(`select (app.today() - 61)::text as d`))[0]?.d;
  expect(old).toBeTruthy();

  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/pribadi/beranda');
  const sheet = await openCatat(page);
  await page.keyboard.type('12345');
  await sheet.getByLabel('Dari dompet').selectOption({ label: WALLET });
  const tanggal = sheet.getByLabel('Tanggal', { exact: true });
  const opts = await tanggal.locator('option').allTextContents();
  expect(opts.at(-1)).toBe('Tanggal lain…');
  await tanggal.selectOption({ label: 'Tanggal lain…' });
  const input = sheet.getByLabel('Tanggal: pilih tanggal');
  await expect(input).toBeFocused();
  await expect(input).toHaveAttribute('max', /^\d{4}-\d{2}-\d{2}$/);
  expect(await input.getAttribute('min')).toBe(
    (await adminQuery<{ d: string }>(`select (app.today() - 60)::text as d`))[0]?.d,
  );
  await input.fill(before ?? '');
  await expect(input).toBeVisible(); // di luar batas: diabaikan
  await input.fill(old ?? '');
  await expect(sheet.getByLabel('Tanggal', { exact: true })).toHaveAttribute(
    'data-date',
    old ?? '',
  );
  await noHorizontalScroll(page);
  await expectNoSeriousViolations(page);
  await chipsOf(sheet).first().click();
  await sheet.getByRole('button', { name: 'Simpan', exact: true }).click();
  await expect(
    toasts(page)
      .getByText(/Tersimpan di Pribadi/)
      .last(),
  ).toBeVisible();
  await expect(catatSheet(page)).toHaveCount(0);

  const rows = await adminQuery<{ n: string }>(
    `select count(distinct e.id)::text as n from app.entries e
       join app.entry_lines l on l.entry_id = e.id join app.accounts a on a.id = l.account_id
      where a.name = $1 and e.occurred_on = $2::date and e.voided_at is null`,
    [WALLET, old],
  );
  expect(rows[0]?.n).toBe('1');
});
