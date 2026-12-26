import { randomUUID } from 'node:crypto';
import type { Locator, Page } from '@playwright/test';
import { expectNoSeriousViolations, WCAG_TAGS } from '../e2e/axe';
import { asUser, noHorizontalScroll, spaceOf } from '../e2e-auth/helpers';
import { adminQuery } from '../e2e-ledger/fixtures';
import { digits, expectRouteBudget, toasts } from '../e2e-ledger/helpers';
import { expect, test } from './fixtures';
import { OWNER, PARTNER } from './global-setup';

/**
 * Tujuan Bersama PR 4: dua akun membuka lembar Ubah tujuan yang sama. Skenario QB-04: satu menaikkan
 * target 30 juta ke 40 juta, yang lain hanya mengganti nama lalu Simpan: target tidak kembali ke
 * 30 juta, yang kedua diberi tahu dan melihat angka terbaru. Dengan dan tanpa porsi. Mandiri
 * (dompet dan tujuan sendiri), berjalan sesudah `zz-tujuanz-setor` (nama berkas).
 */
test.describe.configure({ mode: 'serial' });

const rencana = '/bersama/rencana?bagian=tujuan';
const main = (page: Page) => page.getByRole('main');
const card = (page: Page, name: string) => main(page).getByRole('region', { name, exact: true });
const rp = (n: number) => `Rp ${digits(n)}`;
const inDays = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

const PLAIN = 'Rumah Polos E2E';
const SHARED = 'Rumah Porsi E2E';
const goalIds: Record<string, string> = {};

async function savings(name: string) {
  const { uid, sid } = await spaceOf(OWNER, 'shared');
  await asUser(
    uid,
    `select api.create_account(p_client_id => $1, p_space_id => $2, p_name => $3,
       p_pocket => 'tabungan', p_wallet_type => 'bank', p_opening_balance => 0::bigint)`,
    [randomUUID(), sid, `Tab ${name}`],
  );
  const [a] = await adminQuery<{ id: string }>(
    'select id::text from app.accounts where space_id = $1 and name = $2',
    [sid, `Tab ${name}`],
  );
  await asUser(
    uid,
    `select api.create_goal(p_client_id => $1, p_space_id => $2, p_account_id => $3,
       p_name => $4, p_target_amount => 30000000::bigint, p_target_on => $5::date)`,
    [randomUUID(), sid, a?.id, name, inDays(400)],
  );
  const [g] = await adminQuery<{ id: string }>(
    'select id::text from app.goals where space_id = $1 and name = $2',
    [sid, name],
  );
  goalIds[name] = g?.id ?? '';
  return { uid, g: g?.id ?? '' };
}

const sheetOf = (page: Page) => page.getByRole('dialog', { name: /^Ubah tujuan/ });

async function openUbah(page: Page, name: string) {
  const sheet = sheetOf(page);
  await expect(async () => {
    if ((await sheet.count()) === 0) {
      await card(page, name)
        .getByRole('button', { name: `Ubah tujuan ${name}` })
        .click();
    }
    await expect(sheet.getByRole('textbox', { name: /Nama tujuan/ })).toBeVisible({
      timeout: 2_000,
    });
  }).toPass();
  return sheet;
}

async function setTarget(sheet: Locator, n: number) {
  await sheet.getByRole('textbox', { name: /Target/ }).fill(String(n));
}

async function scenario(page: Page, partnerPage: Page, name: string, renamed: string) {
  await page.goto(rencana);
  await partnerPage.goto(rencana);
  // Keduanya membuka lembar Ubah di versi yang sama (target 30 juta).
  const nSheet = await openUbah(page, name);
  const fSheet = await openUbah(partnerPage, name);
  // N menaikkan target ke 40 juta dan menyimpan.
  await setTarget(nSheet, 40_000_000);
  await nSheet.getByRole('button', { name: 'Simpan perubahan' }).click();
  await expect(toasts(page).getByText(`Tujuan ${name} diperbarui di Bersama`)).toBeVisible();
  // F hanya mengganti nama lalu Simpan.
  const fName = fSheet.getByRole('textbox', { name: /Nama tujuan/ });
  await fName.fill(renamed);
  await fSheet.getByRole('button', { name: 'Simpan perubahan' }).click();
  const notice = fSheet.getByRole('alert');
  await expect(notice).toContainText('Novanda baru mengubah tujuan ini.');
  await expect(notice).toContainText('Perubahanmu belum tersimpan');
  await expect(fSheet.getByRole('group', { name: 'Angka terbaru' })).toContainText(rp(40_000_000));
  // Tidak ada yang tersimpan: target tetap 40 juta, nama lama; isian F tidak hilang.
  const [row] = await adminQuery<{ name: string; target_amount: string }>(
    'select name, target_amount::text from app.goals where id = $1',
    [goalIds[name]],
  );
  expect(row).toMatchObject({ name, target_amount: '40000000' });
  await expect(fName).toHaveValue(renamed);
  return { fSheet, fName };
}

test('setup: dua tujuan Bersama (tanpa porsi dan dengan porsi 50:50)', async () => {
  await savings(PLAIN);
  const { uid, g } = await savings(SHARED);
  const f = await spaceOf(PARTNER, 'personal');
  await asUser(
    uid,
    `select api.set_goal_shares(p_goal_id => $1, p_parts => $2::jsonb, p_expected_plan => null,
       p_start => 'goal')`,
    [
      g,
      JSON.stringify([
        { user_id: uid, percent: 50 },
        { user_id: f.uid, percent: 50 },
      ]),
    ],
  );
});

test('QB-04 tanpa porsi: Pakai angka terbaru melepas isian dan target tetap 40 juta', async ({
  page,
  partnerPage,
}) => {
  const { fSheet } = await scenario(page, partnerPage, PLAIN, 'Rumah Polos Baru');
  await fSheet.getByRole('button', { name: 'Pakai angka terbaru' }).click();
  await expect(fSheet.getByRole('textbox', { name: /Target/ })).toHaveValue(digits(40_000_000));
  await expect(fSheet.getByRole('textbox', { name: /Nama tujuan/ })).toHaveValue(PLAIN);
  await partnerPage.keyboard.press('Escape');
  await partnerPage.reload();
  await expect(card(partnerPage, PLAIN)).toContainText(rp(40_000_000));
});

test('QB-04 dengan porsi: Simpan punyaku menyimpan nama baru di atas versi terbaru; target tetap 40 juta dan porsi mengikuti', async ({
  page,
  partnerPage,
}) => {
  const { fSheet } = await scenario(page, partnerPage, SHARED, 'Rumah Porsi Baru');
  // F memilih menyimpan isiannya sendiri, tetapi targetnya ikut isian lama (30 juta)? Tidak: ia
  // mengganti target ke angka terbaru dulu supaya yang tersimpan hanya nama.
  await setTarget(fSheet, 40_000_000);
  await fSheet.getByRole('button', { name: 'Simpan punyaku' }).click();
  await expect(toasts(partnerPage).getByText(/diperbarui di Bersama/)).toBeVisible();
  const [row] = await adminQuery<{ name: string; target_amount: string }>(
    'select name, target_amount::text from app.goals where id = $1',
    [goalIds[SHARED]],
  );
  expect(row).toMatchObject({ name: 'Rumah Porsi Baru', target_amount: '40000000' });
  await page.reload();
  // Persen tetap 50:50, porsi rupiah mengikuti target baru (20 juta masing-masing).
  await expect(card(page, 'Rumah Porsi Baru')).toContainText('Kamu · porsi 50%');
  await expect(card(page, 'Rumah Porsi Baru')).toContainText(`dari ${rp(20_000_000)}`);
});

test('pasangan mengarsipkan selagi lembar terbuka: pesan yang benar, bukan kendala server', async ({
  page,
  partnerPage,
}) => {
  await page.goto(rencana);
  await partnerPage.goto(rencana);
  const fSheet = await openUbah(partnerPage, PLAIN);
  // N mengarsipkan lewat kartu.
  await card(page, PLAIN)
    .getByRole('button', { name: new RegExp(`^Arsipkan tujuan ${PLAIN}`) })
    .click();
  await page.getByRole('button', { name: /^Arsipkan$/ }).click();
  await expect(toasts(page).getByText(/diarsipkan/i)).toBeVisible();
  await fSheet.getByRole('textbox', { name: /Nama tujuan/ }).fill('Nama baru');
  await fSheet.getByRole('button', { name: 'Simpan perubahan' }).click();
  const notice = fSheet.getByRole('alert');
  await expect(notice).toContainText('Novanda baru mengarsipkan tujuan ini.');
  await expect(notice).toContainText('Perubahanmu tidak disimpan.');
  await expect(notice).not.toContainText(/server|terputus/i);
  await fSheet.getByRole('button', { name: 'Tutup' }).last().click();
  await expect(fSheet).toBeHidden();
});

test('layar konflik di 320 px: axe, tanpa gulir mendatar, teks 200%, budget JS', async ({
  page,
  partnerPage,
  browser,
  ownerState,
}) => {
  test.setTimeout(150_000);
  await partnerPage.setViewportSize({ width: 320, height: 720 });
  await page.goto(rencana);
  await partnerPage.goto(rencana);
  const renamed = 'Rumah Porsi Baru'; // nama sesudah tes sebelumnya
  const nSheet = await openUbah(page, renamed);
  const fSheet = await openUbah(partnerPage, renamed);
  await setTarget(nSheet, 12_345_678_900);
  await nSheet.getByRole('button', { name: 'Simpan perubahan' }).click();
  await expect(toasts(page).getByText(/diperbarui di Bersama/)).toBeVisible();
  await fSheet.getByRole('textbox', { name: /Nama tujuan/ }).fill('Rumah Porsi Lagi');
  await fSheet.getByRole('button', { name: 'Simpan perubahan' }).click();
  await expect(fSheet.getByRole('alert')).toContainText('baru mengubah tujuan ini.');
  await expect(fSheet.getByRole('group', { name: 'Angka terbaru' })).toContainText(
    rp(12_345_678_900),
  );
  await expectNoSeriousViolations(partnerPage, { tags: WCAG_TAGS });
  await noHorizontalScroll(partnerPage);
  await partnerPage.evaluate(() => {
    document.documentElement.style.fontSize = '200%';
  });
  for (const control of [
    fSheet.getByRole('button', { name: 'Pakai angka terbaru' }),
    fSheet.getByRole('button', { name: 'Simpan punyaku' }),
    fSheet.getByRole('group', { name: 'Angka terbaru' }),
  ]) {
    await expect(control).toBeVisible();
    const right = await control.evaluate(
      (el) => el.getBoundingClientRect().right - document.documentElement.clientWidth,
    );
    expect(right).toBeLessThanOrEqual(1);
  }
  for (const url of [rencana, '/bersama/dompet']) await expectRouteBudget(browser, ownerState, url);
});
