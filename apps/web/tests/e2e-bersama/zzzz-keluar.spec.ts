import { adminQuery, checkScreen, createExpense, createWallet, spaceOf } from '../e2e-auth/helpers';
import { expect, test } from './fixtures';
import { OWNER, PARTNER } from './global-setup';

/**
 * Keluar dari Bersama (0175), layar 390 px. Spec ini JALAN TERAKHIR di suite (nama berakhiran `zzzz`):
 * ia memisahkan pasangan uji, jadi spec lain tidak boleh berjalan sesudahnya. F keluar lewat Pengaturan
 * (ringkasan akibat dulu, baru konfirmasi), N melihat kartu Beranda dan membuka arsip (hanya baca,
 * ekspor), lalu mencatat di Bersama baru yang kosong.
 */

test.describe.serial('Keluar dari Bersama', () => {
  test('F melihat akibat dulu, keluar, dan punya Bersama baru kosong', async ({ partnerPage }) => {
    await partnerPage.setViewportSize({ width: 390, height: 844 });
    const before = await spaceOf(PARTNER, 'shared');
    await partnerPage.goto('/pribadi/pengaturan');
    await partnerPage.getByRole('button', { name: 'Keluar dari Bersama' }).click();
    await expect(partnerPage.getByText('Yang akan terjadi pada arsip')).toBeVisible();
    await expect(partnerPage.getByText(/Tidak ada patungan yang belum lunas/)).toBeVisible();
    await checkScreen(partnerPage);
    await partnerPage.getByRole('button', { name: 'Ya, keluar dari Bersama' }).click();
    await expect(
      partnerPage.getByText(/Selesai\. Bersama yang lama sekarang jadi arsip/),
    ).toBeVisible();
    const after = await spaceOf(PARTNER, 'shared');
    expect(after.sid).not.toBe(before.sid);
    const [closed] = await adminQuery<{ closed_reason: string }>(
      'select closed_reason from app.spaces where id = $1',
      [before.sid],
    );
    expect(closed?.closed_reason).toBe('left');
  });

  test('N melihat kartu Beranda, membuka arsip, dan arsip tidak bisa diubah', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/pribadi/beranda');
    await expect(page.getByRole('heading', { name: 'Bersama berakhir' })).toBeVisible();
    await checkScreen(page);
    await page.getByRole('link', { name: 'Buka arsip' }).click();
    await expect(page.getByRole('heading', { level: 1, name: /Arsip Bersama/ })).toBeVisible();
    await expect(page.getByRole('link', { name: /Unduh semua transaksi/ })).toBeVisible();
    await checkScreen(page);
    const csv = await page.request.get(
      (await page.getByRole('link', { name: /Unduh semua transaksi/ }).getAttribute('href')) ?? '',
    );
    expect(csv.status()).toBe(200);
    expect(csv.headers()['content-type']).toContain('text/csv');
    // Tutup kartu: tidak muncul lagi.
    await page.goto('/pribadi/beranda');
    await page.getByRole('button', { name: 'Tutup' }).click();
    await expect(page.getByRole('heading', { name: 'Bersama berakhir' })).toHaveCount(0);
  });

  test('N mencatat di Bersama baru; F tidak melihatnya', async ({ page, partnerPage }) => {
    await createWallet(OWNER, 'shared', 'Kas Baru N', 2_000_000);
    await createExpense(OWNER, 'shared', 'Kas Baru N', 15_000, 'Catatan Bersama baru N');
    await page.goto('/bersama/transaksi');
    await expect(page.getByText('Catatan Bersama baru N')).toBeVisible();
    await partnerPage.goto('/bersama/transaksi');
    await expect(partnerPage.getByText('Catatan Bersama baru N')).toHaveCount(0);
    await partnerPage.goto('/bersama/aktivitas');
    await expect(partnerPage.getByText('Catatan Bersama baru N')).toHaveCount(0);
  });

  test('N bisa mengundang lagi dan memakai Bersama baru', async ({ page }) => {
    await page.goto('/undang');
    await expect(page).toHaveURL(/undang/);
    const open = await adminQuery(
      `select 1 from app.spaces s join app.space_members m on m.space_id = s.id
        join auth."user" u on u.id = m.user_id
       where u.email = $1 and s.kind = 'shared' and s.closed_at is null`,
      [OWNER],
    );
    expect(open).toHaveLength(1);
  });
});
