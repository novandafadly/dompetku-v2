import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { expectNoSeriousViolations, WCAG_TAGS } from '../e2e/axe';
import { asUser, noHorizontalScroll, spaceOf } from '../e2e-auth/helpers';
import { adminQuery } from '../e2e-ledger/fixtures';
import { expectRouteBudget } from '../e2e-ledger/helpers';
import { expect, KANARI, test } from './fixtures';
import { BERDUA_COPY } from '../../src/features/review-berdua/copy';
import { OWNER, PARTNER } from './global-setup';

/**
 * Review berdua (0170) dua akun: ajakan, uang bersama, usulan N, persetujuan F, kartu Kontribusi,
 * Laporan Bersama, privasi Pribadi, layar 320/390 terang/gelap dengan nominal 11 digit dan nama 40
 * huruf, axe, dan budget JS. Jalan paling akhir: menambah data periode lalu di ruang Bersama.
 */
test.describe.configure({ mode: 'serial' });

const BIG = 12_345_678_900;
const LONG_NAME = 'Farida Kusumawardhani Pramestiningrum AB';
const WALLET = 'Kas Review Berdua';
const NOTE = 'Belanja naik bulan ini, kita tambah sedikit';
const PAGE = '/bersama/rencana/review';
const OUT = 'test-results/review-berdua';

const main = (page: Page) => page.getByRole('main');

async function seed(): Promise<void> {
  const shared = await spaceOf(OWNER, 'shared');
  const mine = await spaceOf(OWNER, 'personal');
  // Gajian 3 hari lalu: ajakan (10 hari pertama periode) selalu terbuka, tanpa bergantung tanggal CI.
  await adminQuery(
    `update app.spaces set payday_rule = least(extract(day from app.today() - 3)::int, 28)
      where household_id = (select household_id from app.spaces where id = $1)`,
    [shared.sid],
  );
  const [p] = await adminQuery<{ prev_end: string }>(
    `select to_char(p.starts_on - 1, 'YYYY-MM-DD') as prev_end
       from app.pay_period($1, app.today()) p`,
    [shared.sid],
  );
  if (!p) throw new Error('periode');
  await adminQuery(
    `update app.space_members set joined_at = now() - interval '120 days' where space_id = $1`,
    [shared.sid],
  );
  await asUser(
    shared.uid,
    `select api.create_account(p_client_id => $1, p_space_id => $2, p_name => $3,
       p_pocket => 'operasional', p_wallet_type => 'bank', p_opening_balance => 0::bigint)`,
    [randomUUID(), shared.sid, WALLET],
  );
  const account = async (sid: string, name: string) => {
    const [r] = await adminQuery<{ id: string }>(
      'select id::text from app.accounts where space_id = $1 and name = $2',
      [sid, name],
    );
    if (!r) throw new Error(`dompet ${name}`);
    return r.id;
  };
  const to = await account(shared.sid, WALLET);
  const from = await account(mine.sid, KANARI.n.wallet);
  await adminQuery(`update app.accounts set opened_on = $1::date - 200 where id in ($2, $3)`, [
    p.prev_end,
    to,
    from,
  ]);
  await asUser(
    mine.uid,
    `select api.create_transfer(p_client_id => $1, p_space_id => $2, p_from_account => $3,
       p_to_account => $4, p_amount => 3000000::bigint, p_fee => 0::bigint,
       p_occurred_on => $5::date, p_allow_negative => true)`,
    [randomUUID(), mine.sid, from, to, p.prev_end],
  );
  const [cat] = await adminQuery<{ id: string }>(
    `select id::text from app.categories where space_id = $1 and type = 'income'
      and archived_at is null order by name limit 1`,
    [shared.sid],
  );
  await asUser(
    shared.uid,
    `select api.create_entry(p_client_id => $1, p_space_id => $2, p_account_id => $3,
       p_kind => 'income', p_amount => $4::bigint, p_category_id => $5, p_occurred_on => $6::date)`,
    [randomUUID(), shared.sid, to, BIG, cat?.id, p.prev_end],
  );
  const partner = await spaceOf(PARTNER, 'personal');
  await asUser(partner.uid, 'select api.update_profile_name($1::text)', [LONG_NAME]);
}

async function screens(page: Page, path: string, name: string) {
  await mkdir(OUT, { recursive: true });
  for (const theme of ['light', 'dark']) {
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto(`${path}?theme=${theme}`);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await expect(main(page)).toBeVisible();
      await page.waitForLoadState('networkidle');
      await noHorizontalScroll(page);
      await expectNoSeriousViolations(page, { tags: WCAG_TAGS });
      await page.screenshot({
        path: `${OUT}/${name}-${String(width)}-${theme}.png`,
        fullPage: true,
      });
    }
  }
}

test('ajakan, uang bersama, usulan, persetujuan, kartu Kontribusi', async ({
  page,
  partnerPage,
  kanari,
}) => {
  test.setTimeout(120_000); // dua akun, screenshot 320/390 dua tema, dan axe
  await seed();

  await page.goto('/pribadi/beranda');
  await expect(main(page).getByRole('link', { name: /^Review berdua .+ siap$/ })).toBeVisible();
  await page.goto('/bersama/beranda');
  await expect(main(page).getByRole('link', { name: 'Buka review' })).toBeVisible();
  await screens(page, '/bersama/beranda', 'beranda-ajakan');

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(PAGE);
  await expect(main(page).getByRole('heading', { name: '1. Uang bersama kita' })).toBeVisible();
  await expect(main(page)).toContainText(`Setoran ${LONG_NAME}`.slice(0, 8));
  // Spec lain mencatat di ruang Bersama dengan tanggal relatif ke hari ini, jadi awal periode dan
  // belanja bergeser menurut tanggal CI. Yang dijaga: angka seed persis ada, dan akhir periode =
  // awal + setoran + pemasukan - belanja dari angka yang tampil.
  await expect(main(page)).toContainText('Rp 3.000.000');
  await expect(main(page)).toContainText('Rp 12.345.678.900');
  const teks = (await main(page).innerText()).replace(/\u00a0/g, ' ');
  const rp = (label: RegExp, boleh0 = false): number => {
    const m = label.exec(teks);
    if (!m?.[1]) {
      if (boleh0) return 0;
      throw new Error(`baris tidak ada: ${String(label)}`);
    }
    return Number(m[1].replace(/\./g, ''));
  };
  const awal = rp(/Awal periode\s*Rp\s?([\d.]+)/, true);
  const setoran = rp(/Setoran Novanda\s*\+Rp\s?([\d.]+)/);
  const pemasukan = rp(/Pemasukan\s*\+Rp\s?([\d.]+)/);
  const belanja = rp(/Belanja dari uang bersama\s*[−-]Rp\s?([\d.]+)/, true);
  const akhir = rp(/Akhir periode\s*Rp\s?([\d.]+)/);
  expect(setoran).toBe(3_000_000);
  expect(pemasukan).toBe(BIG);
  expect(akhir).toBe(awal + setoran + pemasukan - belanja);
  // Privasi: Pribadi pasangan tidak ikut.
  const html = await page.content();
  for (const bocor of [kanari.f.wallet, kanari.f.description, kanari.n.wallet]) {
    expect(html).not.toContain(bocor);
  }

  await page.getByLabel('Setoran kamu').fill('3000000');
  await page.getByLabel(`Setoran ${LONG_NAME}`).fill(String(BIG));
  await page.getByLabel('Catatan (boleh kosong)').fill(NOTE);
  await expect(main(page)).toContainText(
    `${LONG_NAME} akan melihat angka dan catatan ini. Tidak ada uang yang berpindah.`,
  );
  await screens(page, PAGE, 'formulir');
  await page.goto(PAGE);
  await page.getByLabel('Setoran kamu').fill('3000000');
  await page.getByLabel(`Setoran ${LONG_NAME}`).fill(String(BIG));
  await page.getByLabel('Catatan (boleh kosong)').fill(NOTE);
  await page.getByRole('button', { name: `Ajukan ke ${LONG_NAME}` }).click();
  await expect(main(page).getByRole('heading', { name: `Menunggu ${LONG_NAME}` })).toBeVisible();
  await expect(main(page).getByRole('button', { name: 'Setuju' })).toHaveCount(0);

  await partnerPage.goto(PAGE);
  await expect(main(partnerPage).getByText(NOTE)).toBeVisible();
  await screens(partnerPage, PAGE, 'usulan-pasangan');
  await partnerPage.goto(PAGE);
  await partnerPage.getByRole('button', { name: 'Setuju' }).click();
  await expect(main(partnerPage).getByText(/^Disepakati berdua /)).toBeVisible();

  await page.goto(PAGE);
  await expect(main(page).getByText(/^Disepakati berdua /)).toBeVisible();
  await page.goto('/bersama/beranda');
  await expect(main(page).getByText('Sisa bagianmu bulan ini')).toBeVisible();
  await expect(main(page).getByRole('link', { name: 'Buka review' })).toHaveCount(0);
  await screens(page, '/bersama/beranda', 'beranda-sepakat');
  await page.goto('/pribadi/beranda');
  await expect(main(page).getByRole('link', { name: /^Review berdua/ })).toHaveCount(0);
});

test('Laporan Bersama memakai "Uang bersama", Pribadi tidak berubah', async ({ page }) => {
  // Periode sebelumnya = yang berisi data (periode berjalan masih kosong).
  await page.goto('/bersama/laporan');
  await page.getByRole('link', { name: /^Periode sebelumnya/ }).click();
  await expect(main(page)).toContainText(/Uang bersama (naik|turun|tetap)/);
  await expect(main(page)).not.toContainText('Defisit');
  await page.goto('/pribadi/laporan');
  await page.getByRole('link', { name: /^Periode sebelumnya/ }).click();
  await expect(main(page)).toContainText('Selisih');
  await expect(main(page)).not.toContainText('Uang bersama naik');
});

test('budget JS rute Review berdua dan Beranda', async ({ browser, ownerState }) => {
  for (const path of [PAGE, '/bersama/beranda']) {
    const kb = await expectRouteBudget(browser, ownerState, path);
    console.log(`[budget] ${path}: ${kb.toFixed(1)} kB`);
  }
});

test('mode Sendiri dengan pasangan: Review bulanan lama dengan penjelasan', async ({ page }) => {
  const [shared] = await adminQuery<{ uid: string }>(
    `select m.user_id::text as uid from app.space_members m
       join app.spaces s on s.id = m.space_id where s.kind = 'shared' limit 1`,
  );
  if (!shared) throw new Error('anggota');
  await adminQuery(
    `insert into app.user_settings (user_id, space_mode, kas_terpisah_aktif)
     values ($1, 'sendiri', false)
     on conflict (user_id) do update set space_mode = 'sendiri'`,
    [shared.uid],
  );
  try {
    await page.goto(PAGE);
    await expect(main(page).getByText(BERDUA_COPY.sendiriMode)).toBeVisible();
    await expect(main(page).getByRole('heading', { name: '1. Uang bersama kita' })).toHaveCount(0);
  } finally {
    await adminQuery(`delete from app.user_settings where user_id = $1`, [shared.uid]);
  }
});
