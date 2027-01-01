import { randomUUID } from 'node:crypto';
import type { Locator, Page } from '@playwright/test';
import { expectNoSeriousViolations, WCAG_TAGS } from '../e2e/axe';
import { asUser, noHorizontalScroll, spaceOf } from '../e2e-auth/helpers';
import { adminQuery } from '../e2e-ledger/fixtures';
import { digits, expectRouteBudget, toasts } from '../e2e-ledger/helpers';
import { expect, test } from './fixtures';
import { OWNER } from './global-setup';

/**
 * Tujuan Bersama, porsi setoran (0164, PR 2): dua akun menyimpan, melihat, mengubah, dan
 * menghentikan porsi dari kartu Rencana > Tujuan; versi basi tidak menimpa; angka bulanan pasangan
 * tidak dikirim ke HP (HTML/RSC); axe + 320 px + teks 200% + nominal besar; budget JS. Mandiri:
 * dompet dan tujuan sendiri, berjalan sesudah `zz-tujuan` (nama berkas).
 */
test.describe.configure({ mode: 'serial' });

const SAV = 'Tabungan Porsi E2E';
const GOAL = 'Rumah impian E2E';
const TARGET = 20_000_000;
const rencana = '/bersama/rencana?bagian=tujuan';

const main = (page: Page) => page.getByRole('main');
const card = (page: Page, name: string) => main(page).getByRole('region', { name, exact: true });
const rp = (n: number) => `Rp ${digits(n)}`;
const inDays = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

async function openShareSheet(page: Page) {
  const sheet = page.getByRole('dialog', { name: 'Atur porsi' });
  const opener = card(page, GOAL).getByRole('button', { name: `Atur porsi tujuan ${GOAL}` });
  await expect(async () => {
    if ((await sheet.count()) === 0) await opener.click();
    await expect(sheet.getByRole('textbox', { name: 'Porsi Kamu (%)' })).toBeVisible({
      timeout: 2_000,
    });
  }).toPass();
  return sheet;
}

/** Tak ada keturunan yang melewati tepi layar (header halaman di 200% di luar lingkup tes ini). */
async function expectInside(region: Locator) {
  await expect(region).toBeVisible();
  const outside = await region.evaluate((el) => {
    const w = document.documentElement.clientWidth;
    return [el, ...el.querySelectorAll('*')]
      .filter((e) => e.getBoundingClientRect().right > w + 1)
      .map((e) => `${e.tagName} ${e.textContent.slice(0, 30)}`);
  });
  expect(outside).toEqual([]);
}

const field = (sheet: Locator, who: string) =>
  sheet.getByRole('textbox', { name: `Porsi ${who} (%)` });

test('setup: tabungan Bersama + tujuan dengan tanggal target; tanpa porsi tampil tombol Atur porsi', async ({
  page,
}) => {
  const { uid, sid } = await spaceOf(OWNER, 'shared');
  const [have] = await adminQuery('select 1 from app.accounts where space_id = $1 and name = $2', [
    sid,
    SAV,
  ]);
  if (!have) {
    await asUser(
      uid,
      `select api.create_account(p_client_id => $1, p_space_id => $2, p_name => $3,
         p_pocket => 'tabungan', p_wallet_type => 'bank', p_opening_balance => 0::bigint)`,
      [randomUUID(), sid, SAV],
    );
  }
  const [acc] = await adminQuery<{ id: string }>(
    'select id::text from app.accounts where space_id = $1 and name = $2',
    [sid, SAV],
  );
  await asUser(
    uid,
    `select api.create_goal(p_client_id => $1, p_space_id => $2, p_account_id => $3,
       p_name => $4, p_target_amount => $5::bigint, p_target_on => $6::date)`,
    [randomUUID(), sid, acc?.id, GOAL, TARGET, inDays(300)],
  );
  await page.goto(rencana);
  await expect(card(page, GOAL)).toContainText(/Perlu Rp/);
  await expect(card(page, GOAL).getByRole('button', { name: /Atur porsi/ })).toBeVisible();
});

test('N bagi rata 50:50: pratinjau dari server, simpan; kartu di N dan F memakai "Kamu"', async ({
  page,
  partnerPage,
}) => {
  await page.goto(rencana);
  const sheet = await openShareSheet(page);
  await sheet.getByRole('radio', { name: 'Bagi rata 50:50' }).click();
  await expect(sheet.getByText('Uang bersama', { exact: true })).toBeVisible();
  await expect(sheet.getByText(rp(TARGET / 2)).first()).toBeVisible();
  await sheet.getByRole('button', { name: 'Simpan porsi' }).click();
  await expect(toasts(page).getByText(`Porsi ${GOAL} disimpan`)).toBeVisible();
  await expect(card(page, GOAL)).toContainText('Kamu · porsi 50%');
  await expect(card(page, GOAL)).toContainText('Farida · porsi 50%');
  await expect(card(page, GOAL)).not.toContainText(/Perlu Rp/);
  await expect(card(page, GOAL)).toContainText('Porsi diatur Novanda');

  await partnerPage.goto(rencana);
  await expect(card(partnerPage, GOAL)).toContainText('Kamu · porsi 50%');
  await expect(card(partnerPage, GOAL)).toContainText('Novanda · porsi 50%');
  await expect(card(partnerPage, GOAL)).toContainText('Porsi diatur Novanda');
  // Detail dompet: kartu yang sama.
  await partnerPage.goto('/bersama/dompet');
  await main(partnerPage)
    .getByRole('link', { name: new RegExp(SAV) })
    .first()
    .click();
  await expect(card(partnerPage, GOAL)).toContainText('Kamu · porsi 50%');
});

test('F mengubah ke 70:30 (Atur sendiri, total selalu 100): N melihat versi sebelumnya', async ({
  page,
  partnerPage,
}) => {
  await partnerPage.goto(rencana);
  const sheet = await openShareSheet(partnerPage);
  await sheet.getByRole('radio', { name: 'Atur sendiri' }).click();
  await field(sheet, 'Kamu').fill('70');
  await expect(field(sheet, 'Novanda')).toHaveValue('30');
  // Tanpa pilihan mulai karena porsi sudah ada.
  await expect(sheet.getByRole('radio', { name: 'Mulai hari ini' })).toHaveCount(0);
  await sheet.getByRole('button', { name: 'Simpan porsi' }).click();
  await expect(toasts(partnerPage).getByText(`Porsi ${GOAL} disimpan`)).toBeVisible();
  await expect(card(partnerPage, GOAL)).toContainText('Kamu · porsi 70%');

  await page.goto(rencana);
  await expect(card(page, GOAL)).toContainText('Kamu · porsi 30%');
  await expect(card(page, GOAL)).toContainText('Porsi diubah Farida');
  await expect(card(page, GOAL)).toContainText('Sebelumnya Novanda 50%, Farida 50%.');
});

test('versi basi: N menyimpan dari lembar lama sesudah F mengubah; diberi tahu, angka terbaru tampil', async ({
  page,
  partnerPage,
}) => {
  await page.goto(rencana);
  const sheet = await openShareSheet(page);
  await sheet.getByRole('radio', { name: 'Atur sendiri' }).click();
  await field(sheet, 'Kamu').fill('55');
  // F mengubah lebih dulu.
  await partnerPage.goto(rencana);
  const fSheet = await openShareSheet(partnerPage);
  await fSheet.getByRole('radio', { name: 'Atur sendiri' }).click();
  await field(fSheet, 'Kamu').fill('40');
  await fSheet.getByRole('button', { name: 'Simpan porsi' }).click();
  await expect(toasts(partnerPage).getByText(`Porsi ${GOAL} disimpan`)).toBeVisible();
  // N menyimpan versi lamanya.
  await sheet.getByRole('button', { name: 'Simpan porsi' }).click();
  await expect(sheet.getByText(/Porsi baru saja diubah/)).toBeVisible();
  // Angka terbaru F (40) tampil di lembar sesudah muat ulang; N belum tersimpan sebagai 55.
  await expect(field(sheet, 'Kamu')).toHaveValue('60');
  await page.keyboard.press('Escape');
});

test('angka bulanan pasangan tidak ada di HTML/RSC yang dikirim ke HP', async ({
  page,
  partnerPage,
}) => {
  test.setTimeout(120_000);
  // Kontrol positif: pemanggil melihat angka "Perlu" miliknya sendiri lewat kalimat bulan ini.
  for (const [p, own, other] of [
    [page, 'Novanda', 'Farida'],
    [partnerPage, 'Farida', 'Novanda'],
  ] as const) {
    await p.goto(rencana);
    await expect(card(p, GOAL)).toContainText('Kamu · porsi');
    const html = await p.content();
    const rsc = await p.evaluate(async (u) => {
      const r = await fetch(`${u}&_rsc`, { headers: { RSC: '1' }, redirect: 'manual' });
      return r.text();
    }, rencana);
    // Payload klien memuat kunci angka bulanan pasangan hanya sebagai null.
    for (const body of [html, rsc]) {
      const partnerPart = /"isYou":false[^}]*?"needThisMonth":(null|[0-9]+)/.exec(body);
      if (partnerPart) expect(partnerPart[1], `${own} melihat angka ${other}`).toBe('null');
    }
  }
});

test('hentikan porsi dengan konfirmasi: kartu "Porsi dihentikan", Perlu/bulan kembali; atur lagi Mulai hari ini', async ({
  page,
}) => {
  await page.goto(rencana);
  const sheet = await openShareSheet(page);
  await sheet.getByRole('button', { name: 'Hentikan porsi' }).click();
  await expect(sheet.getByText('Hentikan porsi?')).toBeVisible();
  await sheet.getByRole('button', { name: 'Hentikan', exact: true }).click();
  await expect(toasts(page).getByText(`Porsi ${GOAL} dihentikan`)).toBeVisible();
  await expect(card(page, GOAL)).toContainText('Porsi dihentikan');
  await expect(card(page, GOAL)).toContainText(/Perlu Rp/);

  const again = await openShareSheet(page);
  await expect(again.getByRole('radio', { name: 'Sejak tujuan dibuat' })).toBeVisible();
  await again.getByRole('radio', { name: 'Mulai hari ini' }).click();
  await again.getByRole('radio', { name: 'Bagi rata 50:50' }).click();
  await again.getByRole('button', { name: 'Simpan porsi' }).click();
  await expect(toasts(page).getByText(`Porsi ${GOAL} disimpan`)).toBeVisible();
  await expect(card(page, GOAL)).toContainText('Kamu · porsi 50%');
});

test('axe, 320 px, dan teks 200%: kartu dan lembar Atur porsi (N dan F); budget JS', async ({
  page,
  partnerPage,
  browser,
  ownerState,
}) => {
  test.setTimeout(180_000);
  for (const p of [page, partnerPage]) {
    await p.setViewportSize({ width: 320, height: 720 });
    await p.goto(rencana);
    await expect(card(p, GOAL)).toContainText('Kamu · porsi');
    await expectNoSeriousViolations(p, { tags: WCAG_TAGS });
    await noHorizontalScroll(p);
    // Teks 200%: ukuran dasar dinaikkan, tanpa gulir mendatar.
    await p.evaluate(() => {
      document.documentElement.style.fontSize = '200%';
    });
    await expectInside(card(p, GOAL));
    const sheet = await openShareSheet(p);
    await expectNoSeriousViolations(p, { tags: WCAG_TAGS });
    await expectInside(sheet);
    await p.keyboard.press('Escape');
  }
  for (const url of [rencana, '/bersama/dompet']) await expectRouteBudget(browser, ownerState, url);
});
