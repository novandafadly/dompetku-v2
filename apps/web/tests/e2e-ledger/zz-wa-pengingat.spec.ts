import { expectNoSeriousViolations } from '../e2e/axe';
import { adminQuery, expect, test } from './fixtures';
import { OWNER } from './global-setup';
import { asUser, noHorizontalScroll, spaceOf } from '../e2e-auth/helpers';
import { expectRouteBudget } from './helpers';

/**
 * Pengingat WhatsApp (PR 4): sakelar di Menu > WhatsApp mode nyata. Halaman WhatsApp aktif di e2e
 * (variabel WA_* di playwright.ledger.config.ts, OpenWA tiruan di port mati: tidak ada pesan
 * terkirim). Nomor belum terhubung: sakelar terkunci dengan penjelasan; setelah terhubung
 * (disiapkan lewat SQL superuser) sakelar tersimpan di DB dan bertahan sesudah muat ulang; status
 * kirim terakhir tampil dari baris app.wa_outbox milik sendiri.
 */
test.describe.configure({ mode: 'serial' });

test('belum terhubung: sakelar terkunci + penjelasan jam; 320/390/1280 bebas gulir + axe; JS <= 162 kB', async ({
  page,
  browser,
  ownerState,
}) => {
  await expectRouteBudget(browser, ownerState, '/pribadi/whatsapp');
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/pribadi/whatsapp');
    await expect(page.getByRole('heading', { name: 'Pengingat', level: 2 })).toBeVisible();
    await expect(
      page.getByText('Hubungkan nomormu dulu untuk menyalakan pengingat.'),
    ).toBeVisible();
    await expect(page.getByText(/pukul 08\.00 WIB/)).toBeVisible();
    await expect(page.getByText(/H-1.*H\+1.*H\+7/)).toBeVisible();
    await expect(page.getByRole('switch', { name: 'Pengingat tagihan' })).toBeDisabled();
    await expect(page.getByRole('switch', { name: 'Tampilkan nominal tagihan' })).toBeDisabled();
    await expect(page.getByRole('switch', { name: 'Ajakan mencatat' })).toBeDisabled();
    await expect(page.getByTestId('wa-last')).toHaveCount(0);
    await noHorizontalScroll(page);
    await expectNoSeriousViolations(page);
  }
});

test('terhubung: sakelar tersimpan, bertahan, dan status kirim terakhir jujur', async ({
  page,
}) => {
  const { uid } = await spaceOf(OWNER, 'personal');
  // Hubungkan lewat fungsi nyata (kode hubung lalu konfirmasi dari "WhatsApp").
  const [code] = await asUser<{ r: { code: string } }>(
    uid,
    'select api.wa_create_link_code() as r',
    [],
  );
  await asUser(uid, 'select api.wa_confirm_link($1, $2)', [code?.r.code, '+6281234500001']);
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto('/pribadi/whatsapp');
  // Daftar perintah dan nomor bot (OP-09): sama dengan balasan `bantuan` di WhatsApp.
  const bot = page.getByRole('region', { name: 'Bot WhatsApp' });
  await expect(bot.getByText('+62 812-0000-0000')).toBeVisible();
  await expect(bot.getByRole('link', { name: 'Buka WhatsApp' })).toHaveAttribute(
    'href',
    'https://wa.me/6281200000000',
  );
  await expect(bot.getByText('25rb makan siang', { exact: true })).toBeVisible();
  await expect(bot.getByText('batal', { exact: true })).toBeVisible();
  await noHorizontalScroll(page);
  const bills = page.getByRole('switch', { name: 'Pengingat tagihan' });
  const amounts = page.getByRole('switch', { name: 'Tampilkan nominal tagihan' });
  const nudge = page.getByRole('switch', { name: 'Ajakan mencatat' });
  await expect(bills).toBeEnabled();
  // Bawaan: pengingat mati, nominal menyala.
  await expect(bills).not.toBeChecked();
  await expect(amounts).toBeChecked();
  await expect(nudge).not.toBeChecked();

  await bills.check();
  await expect
    .poll(async () => {
      const rows = await adminQuery<{ b: boolean }>(
        'select bills_enabled as b from app.wa_reminder_prefs where user_id = $1',
        [uid],
      );
      return rows[0]?.b ?? false;
    })
    .toBe(true);
  await nudge.check();
  await expect
    .poll(async () => {
      const rows = await adminQuery<{ n: boolean }>(
        'select nudge_enabled as n from app.wa_reminder_prefs where user_id = $1',
        [uid],
      );
      return rows[0]?.n ?? false;
    })
    .toBe(true);
  await amounts.uncheck();
  await expect
    .poll(async () => {
      const rows = await adminQuery<{ a: boolean }>(
        'select show_amounts as a from app.wa_reminder_prefs where user_id = $1',
        [uid],
      );
      return rows[0]?.a ?? true;
    })
    .toBe(false);

  await page.reload();
  await expect(page.getByRole('switch', { name: 'Pengingat tagihan' })).toBeChecked();
  await expect(page.getByRole('switch', { name: 'Ajakan mencatat' })).toBeChecked();
  await expect(page.getByRole('switch', { name: 'Tampilkan nominal tagihan' })).not.toBeChecked();

  // Status kirim terakhir: `sent` = diterima OpenWA, bukan pasti sampai; `unknown` = tidak pasti.
  // Baris antrean hanya bisa ditulis worker/pengirim, jadi disimulasikan lewat superuser.
  await adminQuery(
    `insert into app.wa_outbox (user_id, kind, for_date, send_after, expires_at, status, claimed_at)
     values ($1, 'bills', current_date, now(), now() + interval '1 hour', 'sent', now())`,
    [uid],
  );
  await page.reload();
  await expect(page.getByTestId('wa-last')).toContainText(
    'Diterima OpenWA, belum tentu sudah sampai di HP',
  );
  await adminQuery(
    `update app.wa_outbox set status = 'unknown', last_code = 'send_unclear' where user_id = $1`,
    [uid],
  );
  await page.reload();
  await expect(page.getByTestId('wa-last')).toContainText('Tidak pasti terkirim');
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await noHorizontalScroll(page);
    await expectNoSeriousViolations(page);
  }

  // Bersihkan agar spec lain tidak terpengaruh; memutus nomor juga mematikan pengingat.
  await adminQuery('delete from app.wa_outbox where user_id = $1', [uid]);
  await asUser(uid, 'select api.wa_unlink()', []);
  const left = await adminQuery<{ n: number }>(
    'select count(*)::int as n from app.wa_reminder_prefs where user_id = $1 and (bills_enabled or nudge_enabled)',
    [uid],
  );
  expect(left[0]?.n).toBe(0);
});
