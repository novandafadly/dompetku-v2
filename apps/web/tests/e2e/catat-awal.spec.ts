import { expect, test } from '@playwright/test';

for (const [width, ruang] of [
  [390, 'pribadi'],
  [1280, 'bersama'],
] as const) {
  test(`Catat sebelum hidrasi di ${ruang} ${String(width)} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    // HTML server tetap terlihat. Tahan kode React agar klik pertama pasti mendahului hidrasi.
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route('**/*.js*', async (route) => {
      await gate;
      await route.continue();
    });
    const trigger = page
      .getByRole('button', { name: 'Catat', exact: true })
      .filter({ visible: true });
    try {
      await page.goto(`/${ruang}/beranda?today=2026-10-17`, { waitUntil: 'commit' });
      await trigger.click({ timeout: 5000 });
      await expect(page.getByRole('dialog')).toHaveCount(0);
    } finally {
      release();
    }
    const dialog = page.getByRole('dialog');
    await expect(dialog).toHaveCount(1);
    await expect(dialog).toHaveAccessibleName(
      ruang === 'pribadi' ? 'Pengeluaran · Pribadi' : 'Pengeluaran · Bersama',
    );
    await expect(dialog.getByLabel('Tanggal')).toHaveAttribute('data-date', '2026-10-17');
    await expect(dialog.getByLabel('Nominal', { exact: true })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();
    // Setelah pendengar awal dilepas, klik biasa tetap ditangani React.
    await trigger.click();
    await expect(dialog.getByLabel('Tanggal')).toBeVisible();
    await expect(dialog).toHaveCount(1);
  });
}
