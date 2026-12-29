import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expectNoSeriousViolations } from '../e2e/axe';
import { adminQuery, asUser, noHorizontalScroll, spaceOf } from '../e2e-auth/helpers';
import { expect, test } from './fixtures';
import { OWNER } from './global-setup';

type Ruang = Awaited<ReturnType<typeof spaceOf>>;

async function buatDompet({ uid, sid }: Ruang) {
  const [dompet] = await asUser<{ id: string }>(
    uid,
    `select api.create_account($1, $2, $3, 'operasional', 'bank', app.today() - 50, 5000000)
            ->> 'account_id' as id`,
    [randomUUID(), sid, 'Uang belanja ' + randomUUID().slice(0, 6)],
  );
  if (!dompet?.id) throw new Error('Dompet uji gagal dibuat');
  return dompet.id;
}

async function isiToples({ uid, sid }: Ruang, dompet: string, nama: string, sekali: boolean) {
  const [kategori] = await asUser<{ id: string; bulan: string; awalLalu: string }>(
    uid,
    `with p as (select label_month from api.pay_period($2))
     select api.create_category($1, $2, 'expense', $3, 'Tag', null) ->> 'category_id' as id,
            p.label_month::text as bulan,
            (select starts_on::text from app.period_of_label($2, (p.label_month - interval '1 month')::date)) as "awalLalu"
       from p`,
    [randomUUID(), sid, nama],
  );
  if (!kategori?.id) throw new Error('Kategori uji gagal dibuat');
  // Riwayat di periode lalu agar pembanding N hari pertama dapat diuji di panel simulasi.
  if (!sekali) {
    await asUser(
      uid,
      `select api.create_entry($1, $2, $3, 'expense', $4::bigint, $5, $6::date + 2)`,
      [randomUUID(), sid, dompet, 650_000, kategori.id, kategori.awalLalu],
    );
  }
  // Dua pola mendekati batas. Hanya pengeluaran pada beberapa hari yang boleh diproyeksikan.
  for (const hari of sekali ? [1] : [5, 4, 3, 2, 1]) {
    await asUser(
      uid,
      `select api.create_entry($1, $2, $3, 'expense', $4::bigint, $5, app.today() - $6::int)`,
      [randomUUID(), sid, dompet, sekali ? 850_000 : 180_000, kategori.id, hari],
    );
  }
  await asUser(uid, 'select api.set_budget($1, $2, $3::date, 1000000, false)', [
    sid,
    kategori.id,
    kategori.bulan,
  ]);
  return () =>
    asUser(uid, 'select api.delete_budget($1, $2, $3::date)', [sid, kategori.id, kategori.bulan]);
}

function toples(page: Page, nama: string) {
  return page.locator('li').filter({ has: page.locator('[data-budget-name]', { hasText: nama }) });
}

test(
  'Perkiraan lewat batas, batas harian, dan panel simulasi sama di Beranda dan Rencana tanpa membawa data Pribadi',
  { tag: ['@B13'] },
  async ({ page, partnerPage }, info) => {
    test.setTimeout(90_000);
    const bersama = await spaceOf(OWNER, 'shared');
    const pribadi = await spaceOf(OWNER, 'personal');
    const [rumah] = await adminQuery<{ id: string; aturan: number | null }>(
      `select h.id, h.payday_rule as aturan from app.households h
       join app.spaces s on s.household_id = h.id where s.id = $1`,
      [bersama.sid],
    );
    if (!rumah) throw new Error('Rumah tangga uji tidak ditemukan');
    const sufiks = info.retry ? ' ' + String(info.retry) : '';
    const makan = 'Makan harian' + sufiks;
    const sewa = 'Sewa bulanan' + sufiks;
    const rahasia = 'Kanari Pribadi Perkiraan' + sufiks;
    const bersihkan: (() => Promise<unknown>)[] = [];
    // Gajian sekitar sepuluh hari lalu, termasuk pada awal bulan dan saat libur.
    await adminQuery(
      'update app.households set payday_rule = extract(day from app.today() - 10)::smallint where id = $1',
      [rumah.id],
    );
    try {
      const kas = await buatDompet(bersama);
      bersihkan.push(await isiToples(bersama, kas, makan, false));
      bersihkan.push(await isiToples(bersama, kas, sewa, true));
      bersihkan.push(await isiToples(pribadi, await buatDompet(pribadi), rahasia, false));

      await page.goto('/pribadi/rencana');
      await expect(toples(page, rahasia).locator('[data-perkiraan]')).toBeVisible();
      await expect(toples(page, rahasia).locator('[data-batas-harian]')).toBeVisible();
      await expect(page.getByRole('main')).not.toContainText(makan);

      let awal: string | undefined;
      for (const rute of ['beranda', 'rencana']) {
        await partnerPage.setViewportSize({ width: 390, height: 880 });
        const res = await partnerPage.goto('/bersama/' + rute);
        expect(await res?.text()).not.toContain(rahasia);
        const perkiraan = toples(partnerPage, makan).locator('[data-perkiraan]');
        await expect(perkiraan).toBeVisible();
        await expect(perkiraan).toContainText(/Perkiraan lewat batas\s*Rp\s*\d/);
        await expect(perkiraan).toContainText(/Batas belanja\s*Rp\s*[\d.]+.*\/hari/);
        await expect(perkiraan).toContainText(/\d+ hari termasuk hari ini/);
        if (awal === undefined) awal = await perkiraan.innerText();
        else expect(await perkiraan.innerText()).toBe(awal);

        await expect(toples(partnerPage, sewa)).toContainText('85% terpakai');
        await expect(toples(partnerPage, sewa).locator('[data-perkiraan]')).toHaveCount(0);
        await expect(
          toples(partnerPage, sewa).getByRole('button', { name: /Lihat simulasi/ }),
        ).toHaveCount(0);

        if (process.env.INSIGHT_DIR) {
          await partnerPage.evaluate(() => document.fonts.ready.then(() => true));
          await toples(partnerPage, makan).evaluate((el) => {
            el.scrollIntoView({ block: 'center', behavior: 'instant' });
          });
          await partnerPage.screenshot({
            path: join(process.env.INSIGHT_DIR, 'insight-' + rute + '.png'),
            animations: 'disabled',
          });
        }

        // Buka panel simulasi bersama dari toples Beranda maupun Rencana.
        const tombolSimulasi = toples(partnerPage, makan).getByRole('button', {
          name: /Lihat simulasi/,
        });
        await expect(tombolSimulasi).toBeVisible();
        await tombolSimulasi.click();

        const dialog = partnerPage.getByRole('dialog', { name: makan });
        await expect(dialog).toBeVisible();
        await expect(dialog).not.toContainText(rahasia);
        await expect(dialog).toContainText('Dibanding periode lalu');
        await expect(dialog).toContainText(/Selama \d+ hari pertama/);
        await expect(dialog).toContainText('Simulasi ini tidak mengubah anggaranmu.');
        await expect(dialog.getByRole('button', { name: /Terapkan|Simpan/i })).toHaveCount(0);

        const inputNominal = dialog.getByLabel('Coba nominal anggaran');
        await inputNominal.fill('1.200.000');
        await dialog.getByRole('button', { name: 'Simulasikan' }).click();
        const tabel = dialog.getByRole('table');
        await expect(tabel).toBeVisible();
        await expect(tabel).toContainText('Rp 1.200.000');
        await expect(dialog).toContainText('Anggaran biasa tidak mengubah Aman Dipakai.');

        await partnerPage.setViewportSize({ width: 320, height: 720 });
        await noHorizontalScroll(partnerPage);
        await expectNoSeriousViolations(partnerPage);

        // Tutup dengan keyboard Escape.
        await partnerPage.keyboard.press('Escape');
        await expect(dialog).toBeHidden();
        await noHorizontalScroll(partnerPage);
        await expect(perkiraan).toBeVisible();
        await expectNoSeriousViolations(partnerPage);
      }
    } finally {
      await adminQuery('update app.households set payday_rule = $2 where id = $1', [
        rumah.id,
        rumah.aturan,
      ]);
      for (const hapus of bersihkan) await hapus();
    }
  },
);
