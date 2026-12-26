import { randomUUID } from 'node:crypto';
import type { Locator, Page } from '@playwright/test';
import { expectNoSeriousViolations, WCAG_TAGS } from '../e2e/axe';
import { asUser, noHorizontalScroll, spaceOf } from '../e2e-auth/helpers';
import { adminQuery } from '../e2e-ledger/fixtures';
import { digits, expectRouteBudget, toasts } from '../e2e-ledger/helpers';
import { expect, test } from './fixtures';
import { PARTNER, OWNER } from './global-setup';

/**
 * Tujuan Bersama, tombol Setor (PR 3): dua akun menyetor dari dompet Pribadi masing-masing lewat
 * Transfer antar ruang yang dibuka dari kartu Bersama; setoran bersih naik di kartu; nama dompet
 * Pribadi tidak ada di HTML/RSC pasangan; ambil kembali, ubah porsi, Urungkan, ketuk ganda satu entri.
 * Mandiri (dompet dan tujuan sendiri); berjalan sesudah `zz-tujuanz-porsi` (nama berkas).
 */
test.describe.configure({ mode: 'serial' });

const SAV = 'Tabungan Setor E2E';
const GOAL = 'Dana Setor E2E';
const TARGET = 12_000_000;
const N_WALLET = 'Dompet Pribadi N Rahasia';
const F_WALLET = 'Dompet Pribadi F Rahasia';
const rencana = '/bersama/rencana?bagian=tujuan';

const main = (page: Page) => page.getByRole('main');
const card = (page: Page, name: string) => main(page).getByRole('region', { name, exact: true });
const rp = (n: number) => `Rp ${digits(n)}`;
const inDays = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const setorButton = (page: Page) => card(page, GOAL).getByRole('button', { name: /^Setor/ });

let savingsId = '';
let nPribadi = '';
let fPribadi = '';

async function wallet(email: string, kind: 'personal' | 'shared', name: string, opening: number) {
  const { uid, sid } = await spaceOf(email, kind);
  const [have] = await adminQuery('select 1 from app.accounts where space_id = $1 and name = $2', [
    sid,
    name,
  ]);
  if (!have) {
    await asUser(
      uid,
      `select api.create_account(p_client_id => $1, p_space_id => $2, p_name => $3,
         p_pocket => $4::app.pocket, p_wallet_type => 'bank', p_opening_balance => $5::bigint)`,
      [randomUUID(), sid, name, kind === 'shared' ? 'tabungan' : 'operasional', opening],
    );
  }
  const [a] = await adminQuery<{ id: string }>(
    'select id::text from app.accounts where space_id = $1 and name = $2',
    [sid, name],
  );
  if (!a) throw new Error(name);
  return a.id;
}

/** Buka Setor dari kartu dan pilih dompet sumber Pribadi (urutan bawaan = dompet pertama). */
async function openSetor(page: Page, source: string) {
  const sheet = page.getByRole('dialog', { name: 'Transfer · Pribadi → Bersama' });
  await expect(async () => {
    if ((await sheet.count()) === 0) await setorButton(page).click();
    await expect(sheet.getByLabel('Dari dompet')).toBeVisible({ timeout: 2_000 });
  }).toPass();
  await sheet.getByLabel('Dari dompet').selectOption({ label: source });
  await expect(sheet.getByText(`${SAV} · Bersama`)).toBeVisible();
  return sheet;
}

async function setor(page: Page, source: string, amount: number) {
  const sheet = await openSetor(page, source);
  await sheet.getByRole('textbox', { name: 'Nominal' }).fill(String(amount));
  await sheet.getByRole('button', { name: 'Simpan', exact: true }).click();
  await expect(sheet).toBeHidden();
}

async function inTab(): Promise<number> {
  const [r] = await adminQuery<{ n: string }>(
    `select count(*)::text as n from app.entries e
       join app.entry_lines l on l.entry_id = e.id and l.space_id = e.space_id
      where l.account_id = $1 and e.kind = 'space_transfer' and e.voided_at is null`,
    [savingsId],
  );
  return Number(r?.n ?? 0);
}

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

test('setup: tabungan + tujuan Bersama, dompet Pribadi N dan F; porsi 50:50; tombol Setor di kartu', async ({
  page,
}) => {
  savingsId = await wallet(OWNER, 'shared', SAV, 0);
  nPribadi = await wallet(OWNER, 'personal', N_WALLET, 5_000_000);
  fPribadi = await wallet(PARTNER, 'personal', F_WALLET, 5_000_000);
  const { uid, sid } = await spaceOf(OWNER, 'shared');
  await asUser(
    uid,
    `select api.create_goal(p_client_id => $1, p_space_id => $2, p_account_id => $3,
       p_name => $4, p_target_amount => $5::bigint, p_target_on => $6::date)`,
    [randomUUID(), sid, savingsId, GOAL, TARGET, inDays(300)],
  );
  const [g] = await adminQuery<{ id: string }>(
    'select id::text from app.goals where space_id = $1 and name = $2',
    [sid, GOAL],
  );
  const f = await spaceOf(PARTNER, 'personal');
  await asUser(
    uid,
    `select api.set_goal_shares(p_goal_id => $1, p_parts => $2::jsonb, p_expected_plan => null,
       p_start => 'goal')`,
    [
      g?.id,
      JSON.stringify([
        { user_id: uid, percent: 50 },
        { user_id: f.uid, percent: 50 },
      ]),
    ],
  );
  await page.goto(rencana);
  await expect(setorButton(page)).toBeVisible();
  // Urutan tombol: Setor, Atur porsi, Ubah, Arsipkan.
  const names = await card(page, GOAL).getByRole('button').allTextContents();
  expect(names.slice(0, 4)).toEqual(['Setor', 'Atur porsi', 'Ubah', 'Arsipkan']);
});

test('N menyetor dari Pribadi lewat tombol: sheet Transfer terisi tujuannya; kartu N dan F ikut naik', async ({
  page,
  partnerPage,
}) => {
  await page.goto(rencana);
  const sheet = await openSetor(page, N_WALLET);
  // Nominal tidak terisi otomatis; tujuan = dompet tujuan; belum bisa disimpan.
  await expect(sheet.getByRole('textbox', { name: 'Nominal' })).toHaveValue('');
  await sheet.getByRole('textbox', { name: 'Nominal' }).fill('1000000');
  await sheet.getByRole('button', { name: 'Simpan', exact: true }).click();
  await expect(
    toasts(page).getByText(`Tersimpan di Pribadi · ${rp(1_000_000)} ke Bersama`),
  ).toBeVisible();
  await expect(sheet).toBeHidden();
  // Angka kartu ikut berubah tanpa muat ulang manual; fokus kembali ke tombol Setor.
  await expect(card(page, GOAL)).toContainText(`${rp(1_000_000)} dari ${rp(TARGET / 2)}`);
  await expect(setorButton(page)).toBeFocused();
  expect(await inTab()).toBe(1);

  await partnerPage.goto(rencana);
  await expect(card(partnerPage, GOAL)).toContainText('Novanda · porsi 50%');
  await expect(card(partnerPage, GOAL)).toContainText(`${rp(1_000_000)} dari ${rp(TARGET / 2)}`);
});

test('F menyetor dari dompet Pribadinya sendiri; ketuk ganda Simpan = satu entri', async ({
  partnerPage,
}) => {
  await partnerPage.goto(rencana);
  const before = await inTab();
  const sheet = await openSetor(partnerPage, F_WALLET);
  await sheet.getByRole('textbox', { name: 'Nominal' }).fill('500000');
  await sheet.getByRole('button', { name: 'Simpan', exact: true }).dblclick();
  await expect(sheet).toBeHidden();
  await expect(card(partnerPage, GOAL)).toContainText(`${rp(500_000)} dari ${rp(TARGET / 2)}`);
  expect(await inTab()).toBe(before + 1);
});

test('nama dompet Pribadi tidak ada di HTML/RSC halaman Bersama (N dan F)', async ({
  page,
  partnerPage,
}) => {
  for (const p of [page, partnerPage]) {
    await p.goto(rencana);
    await expect(card(p, GOAL)).toContainText('Kamu · porsi 50%');
    const html = await p.content();
    const rsc = await p.evaluate(async (u) => {
      const r = await fetch(`${u}&_rsc`, { headers: { RSC: '1' }, redirect: 'manual' });
      return r.text();
    }, rencana);
    for (const body of [html, rsc]) {
      expect(body).not.toContain(N_WALLET);
      expect(body).not.toContain(F_WALLET);
      expect(body).not.toContain(nPribadi);
      expect(body).not.toContain(fPribadi);
    }
  }
});

test('ambil kembali ke Pribadi: kartu menulis "Setor ..., diambil ..."; F mengubah porsi tanpa mengubah setoran', async ({
  page,
  partnerPage,
}) => {
  const { uid, sid } = await spaceOf(OWNER, 'shared');
  await asUser(
    uid,
    `select api.create_transfer(p_client_id => $1, p_space_id => $2, p_from_account => $3,
       p_to_account => $4, p_amount => 200000::bigint, p_fee => 0::bigint, p_occurred_on => null,
       p_description => null, p_shared_note => null, p_allow_negative => false)`,
    [randomUUID(), sid, savingsId, nPribadi],
  );
  await page.goto(rencana);
  await expect(card(page, GOAL)).toContainText(`Setor ${rp(1_000_000)}, diambil ${rp(200_000)}`);
  await expect(card(page, GOAL)).toContainText(`${rp(800_000)} dari ${rp(TARGET / 2)}`);

  // Ubah porsi oleh F: setoran bersih tetap.
  await partnerPage.goto(rencana);
  await card(partnerPage, GOAL)
    .getByRole('button', { name: /Atur porsi/ })
    .click();
  const sheet = partnerPage.getByRole('dialog', { name: 'Atur porsi' });
  await sheet.getByRole('radio', { name: 'Atur sendiri' }).click();
  await sheet.getByRole('textbox', { name: 'Porsi Kamu (%)' }).fill('60');
  await sheet.getByRole('button', { name: 'Simpan porsi' }).click();
  await expect(card(partnerPage, GOAL)).toContainText('Kamu · porsi 60%');
  await expect(card(partnerPage, GOAL)).toContainText('Novanda · porsi 40%');
  await expect(card(partnerPage, GOAL)).toContainText(
    `${rp(800_000)} dari ${rp((TARGET * 4) / 10)}`,
  );
});

test('batalkan setoran lewat Urungkan: setoran bersih kembali', async ({ page }) => {
  await page.goto(rencana);
  await setor(page, N_WALLET, 300_000);
  await expect(card(page, GOAL)).toContainText(rp(1_100_000));
  await toasts(page).getByRole('button', { name: 'Urungkan' }).click();
  await expect(card(page, GOAL)).toContainText(`${rp(800_000)} dari ${rp((TARGET * 4) / 10)}`);
});

test('saldo kurang: pesan hanya di sheet penyetor, tidak ada entri', async ({ page }) => {
  await page.goto(rencana);
  const before = await inTab();
  const sheet = await openSetor(page, N_WALLET);
  await sheet.getByRole('textbox', { name: 'Nominal' }).fill('90000000');
  await sheet.getByRole('button', { name: 'Simpan', exact: true }).click();
  await expect(sheet.getByRole('button', { name: /Tetap simpan/ })).toBeVisible();
  expect(await inTab()).toBe(before);
  await page.keyboard.press('Escape');
});

test('320 px: Setor memenuhi lebar kartu, tombol lain di baris berikutnya; axe, teks 200%, budget JS', async ({
  page,
  partnerPage,
  browser,
  ownerState,
}) => {
  test.setTimeout(180_000);
  for (const p of [page, partnerPage]) {
    await p.setViewportSize({ width: 320, height: 720 });
    await p.goto(rencana);
    const c = card(p, GOAL);
    await expect(setorButton(p)).toBeVisible();
    const [cardBox, setorBox, shareBox] = await Promise.all([
      c.boundingBox(),
      setorButton(p).boundingBox(),
      c.getByRole('button', { name: /Atur porsi/ }).boundingBox(),
    ]);
    expect(setorBox && cardBox && setorBox.width).toBeGreaterThan((cardBox?.width ?? 0) - 40);
    expect(setorBox?.height).toBeGreaterThanOrEqual(44);
    expect(shareBox?.y).toBeGreaterThan((setorBox?.y ?? 0) + (setorBox?.height ?? 0) - 1);
    await expectNoSeriousViolations(p, { tags: WCAG_TAGS });
    await noHorizontalScroll(p);
    await p.evaluate(() => {
      document.documentElement.style.fontSize = '200%';
    });
    await expectInside(c);
    const sheet = await openSetor(p, p === page ? N_WALLET : F_WALLET);
    await expectNoSeriousViolations(p, { tags: WCAG_TAGS });
    // Kontrol sheet Transfer (nominal, sumber, Simpan) tetap di dalam layar pada 200%. Chip tujuan
    // sengaja bisa digulir mendatar dan label ruang di judul sheet adalah keterbatasan Catat yang
    // sudah ada (sama di Transfer biasa), jadi tidak ikut diperiksa.
    for (const control of [
      sheet.getByRole('textbox', { name: 'Nominal' }),
      sheet.getByLabel('Dari dompet'),
      sheet.getByRole('button', { name: 'Simpan', exact: true }),
    ]) {
      await expectInside(control);
    }
    await p.keyboard.press('Escape');
  }
  for (const url of [rencana, '/bersama/dompet']) await expectRouteBudget(browser, ownerState, url);
});
