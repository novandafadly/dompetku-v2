import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expectNoSeriousViolations } from '../e2e/axe';
import { adminQuery, asUser, noHorizontalScroll, spaceOf } from '../e2e-auth/helpers';
import { expect, test } from './fixtures';
import { OWNER, PARTNER } from './global-setup';

const kategori = 'Belanja pasar';
const pribadi = 'Kanari Pribadi Pemetaan';

async function buatKategori(email: string, ruang: 'personal' | 'shared', nama: string) {
  const { uid, sid } = await spaceOf(email, ruang);
  const [row] = await asUser<{ id: string }>(
    uid,
    `select api.create_category($1, $2, 'expense', $3, 'Tag', null) ->> 'category_id' as id`,
    [randomUUID(), sid, nama],
  );
  if (!row?.id) throw new Error('Kategori uji gagal dibuat');
  return { uid, sid, id: row.id };
}

// Seluruh data di luar kategori baru harus tetap sama, termasuk versi baris lama.
const versiLain = (id: string) =>
  adminQuery(
    `select
       (select array_agg(xmin::text order by id) from app.entries) as entri,
       (select array_agg(xmin::text order by space_id, category_id, month)
          from app.budgets where category_id <> $1) as anggaran,
       (select array_agg(xmin::text order by id) from app.goals) as tujuan`,
    [id],
  );

// Sesudah konfirmasi, anggaran induk lain di ruang yang sama yang sudah punya saran pos (mis.
// "Belanja Dapur" dari spec lain) ikut terisi di dialog dan ikut dikonfirmasi: pos-nya boleh terisi,
// nominal dan wajibnya tetap. Ruang lain, entri, dan tujuan tidak boleh berubah sama sekali.
const versiSesudahKonfirmasi = (id: string, sid: string) =>
  adminQuery(
    `select
       (select array_agg(xmin::text order by id) from app.entries) as entri,
       (select array_agg(xmin::text order by space_id, category_id, month)
          from app.budgets where space_id <> $2) as anggaran_ruang_lain,
       (select array_agg(category_id::text || ':' || month::text || ':' || amount::text || ':' || wajib::text
                         order by category_id, month)
          from app.budgets where space_id = $2 and category_id <> $1) as nilai_ruang_ini,
       (select array_agg(xmin::text order by id) from app.goals) as tujuan`,
    [id, sid],
  );

async function bukaPemetaan(page: Page) {
  const bagi = page.getByRole('dialog', { name: 'Bagi pendapatan' });
  await expect(async () => {
    if (!(await bagi.isVisible())) {
      await page.getByRole('button', { name: /^Bagi pendapatan/ }).click();
    }
    await expect(bagi).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 8_000 });
  const input = bagi.getByLabel('Pendapatan bersih');
  await expect(input).toHaveValue('');
  await input.fill('10jt');
  await bagi.getByRole('button', { name: 'Lihat pembagian' }).click();
  await bagi.getByRole('button', { name: 'Petakan kategori' }).click();
  const pemetaan = page.getByRole('dialog', { name: 'Petakan kategori' });
  await expect(pemetaan.getByLabel(`Pos ${kategori}`, { exact: true })).toBeVisible();
  await expect(pemetaan).not.toContainText(pribadi);
  return pemetaan;
}

async function tangkap(page: Page, file: string) {
  const dir = process.env.PEMETAAN_DIR;
  if (dir) await page.screenshot({ path: join(dir, file), animations: 'disabled' });
}

test(
  'Anggaran Bersama hanya berubah sesudah konfirmasi dan tersimpan untuk kedua anggota',
  { tag: ['@B13'] },
  async ({ page: pemilik, partnerPage: page }) => {
    await buatKategori(OWNER, 'personal', pribadi);
    const { id, sid, uid } = await buatKategori(PARTNER, 'shared', kategori);
    const [periode] = await asUser<{ bulan: string }>(
      uid,
      'select label_month::text as bulan from api.pay_period($1)',
      [sid],
    );
    if (!periode) throw new Error('Periode uji tidak ditemukan');
    const anggaran = () =>
      adminQuery(
        `select space_id, month::text as bulan, amount::text as nominal, allocation_group as pos
           from app.budgets where category_id = $1`,
        [id],
      );
    expect(await anggaran()).toEqual([]);
    const awal = await versiLain(id);
    const awalKonfirmasi = await versiSesudahKonfirmasi(id, sid);
    await page.setViewportSize({ width: 390, height: 900 });
    await page.goto('/bersama/rencana');
    const peta = await bukaPemetaan(page);
    const pos = peta.getByLabel(`Pos ${kategori}`, { exact: true });
    const nominal = peta.getByLabel(`Nominal ${kategori}`, { exact: true });
    await pos.selectOption({ label: 'Kebutuhan' });
    const sebelumSisa = await peta.getByText(/^Kebutuhan (Sisa|Lebih) /).textContent();
    await nominal.fill('1200000');
    await expect(peta.getByText(/^Kebutuhan (Sisa|Lebih) /)).not.toHaveText(sebelumSisa ?? '');
    await expect(peta.getByText(/Perkiraan\. Angka pasti/)).toBeVisible();
    await noHorizontalScroll(page);
    await tangkap(page, 'pemetaan.png');
    await page.setViewportSize({ width: 320, height: 640 });
    await noHorizontalScroll(page);
    await expectNoSeriousViolations(page);

    const periksa = peta.getByRole('button', { name: 'Periksa anggaran' });
    await periksa.click();
    const tinjau = page.getByRole('dialog', { name: 'Periksa anggaran' });
    await expect(tinjau).toContainText(kategori);
    await expect(tinjau).toContainText('Rp 1.200.000');
    await expect(tinjau).not.toContainText(pribadi);
    await noHorizontalScroll(page);
    await expectNoSeriousViolations(page);
    await page.setViewportSize({ width: 390, height: 900 });
    await tangkap(page, 'periksa-anggaran.png');
    await tinjau.getByRole('button', { name: 'Kembali' }).click();
    await expect(pos).toHaveValue('kebutuhan');
    await periksa.click();
    await expect(tinjau).toContainText('Rp 1.200.000');
    expect(await anggaran()).toEqual([]);
    expect(await versiLain(id)).toEqual(awal);

    await tinjau.getByRole('button', { name: 'Terapkan anggaran' }).click();
    await expect(tinjau).toBeHidden();
    const toples = (p: Page) =>
      p
        .getByRole('region', { name: 'Dianggarkan', exact: true })
        .getByRole('button')
        .filter({ hasText: kategori });
    await expect(toples(page)).toContainText('Rp 1.200.000');
    expect(await anggaran()).toEqual([
      { space_id: sid, bulan: periode.bulan, nominal: '1200000', pos: 'kebutuhan' },
    ]);
    expect(await versiSesudahKonfirmasi(id, sid)).toEqual(awalKonfirmasi);
    await pemilik.goto('/bersama/rencana');
    await expect(toples(pemilik)).toContainText('Rp 1.200.000');
    await page.reload();
    await bukaPemetaan(page);
    await expect(pos).toHaveValue('kebutuhan');
    const tersimpan = await anggaran();
    await pos.selectOption({ label: 'Keinginan' });
    await peta.getByRole('button', { name: 'Batal' }).click();
    await expect(peta).toBeHidden();
    expect(await anggaran()).toEqual(tersimpan);
  },
);
