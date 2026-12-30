import { expect, test, type Page } from '@playwright/test';
import pg from 'pg';
import { OWNER } from './global-setup';
import { checkScreen, lastMail, linkIn, resetData, totp } from './helpers';

/**
 * Undangan beta ujung ke ujung di layar HP (390 px): pengelola mengundang, tamu membuat akun dan
 * rumah tangganya sendiri (tanggal gajian + Berdua), tamu mengundang satu pasangan, pasangan
 * bergabung. Juga: layar pengelola 404 untuk akun biasa, tautan buruk satu tampilan, dan
 * pendaftaran ditutup tidak menghabiskan tautan. Berjalan sesudah `auth.spec.ts`, jadi mulai dari
 * data kosong.
 */

const GUEST = 'tamu@example.test';
const PARTNER = 'pasangan@example.test';
const PASSWORD = 'kuda-lari-di-sawah-42';

test.use({ viewport: { width: 390, height: 844 } });
test.describe.configure({ mode: 'serial' });

let adminPage: Page;
let guestPage: Page;
let partnerPage: Page;

async function sql(query: string): Promise<void> {
  const url = process.env.AUTH_E2E_ADMIN_URL;
  if (!url) throw new Error('AUTH_E2E_ADMIN_URL wajib');
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    await c.query(query);
  } finally {
    await c.end();
  }
}

async function secureWithAuthenticator(page: Page): Promise<string> {
  await page.getByRole('button', { name: 'Pakai aplikasi autentikator' }).click();
  await page.getByLabel('Kata sandi', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Lanjut' }).click();
  await expect(
    page.getByRole('img', { name: 'Kode QR untuk aplikasi autentikator' }),
  ).toBeVisible();
  const secret = (await page.locator('code').first().innerText()).replace(/\s/g, '');
  await page.getByLabel('Kode 6 angka').fill(totp(secret));
  await page.getByRole('button', { name: 'Verifikasi' }).click();
  await expect(page.getByRole('heading', { name: 'Simpan kode pemulihan' })).toBeVisible();
  await page.getByRole('button', { name: 'Buat kode pemulihan' }).click();
  return secret;
}

test.beforeAll(async ({ browser }) => {
  const url = process.env.AUTH_E2E_ADMIN_URL;
  if (!url) throw new Error('AUTH_E2E_ADMIN_URL wajib');
  await resetData(url, OWNER);
  await sql(`update app.settings set value = '10' where key = 'max_accounts'`);
  adminPage = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  guestPage = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  partnerPage = await (
    await browser.newContext({ viewport: { width: 390, height: 844 } })
  ).newPage();
});

test('pengelola: daftar, konfirmasi email, amankan, layar Pengelola terbuka', async () => {
  const page = adminPage;
  await page.goto('/buat-akun');
  await page.getByLabel('Email').fill(OWNER);
  await page.getByLabel('Nama panggilan').fill('Novanda');
  await page.getByLabel('Kata sandi baru').fill(PASSWORD);
  await page.getByRole('button', { name: 'Buat akun' }).click();
  await expect(page.getByRole('heading', { name: 'Periksa email' })).toBeVisible();
  await page.goto(linkIn((await lastMail(/Konfirmasi email/)).text));
  await page.getByRole('button', { name: 'Konfirmasi email' }).click();
  await expect(page.getByText('Email terkonfirmasi.')).toBeVisible();
  await page.getByLabel('Email').fill(OWNER);
  await page.getByLabel('Kata sandi', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Masuk', exact: true }).click();
  await expect(page).toHaveURL(/\/amankan$/);
  await secureWithAuthenticator(page);
  await page.getByLabel('Saya sudah menyimpan kode ini di tempat yang aman.').check();
  await page.getByRole('button', { name: 'Selesai' }).click();
  await expect(page).toHaveURL(/\/pribadi\/beranda$/);

  await page.goto('/pengelola');
  await expect(page.getByRole('heading', { name: 'Pengelola' })).toBeVisible();
  await expect(page.getByText('Belum ada undangan.')).toBeVisible();
  await checkScreen(page);
});

test('pengelola: kirim undangan Berdua, tampil di daftar dengan status Menunggu', async () => {
  const page = adminPage;
  await page.goto('/pengelola');
  await page.getByLabel('Email', { exact: true }).fill(GUEST);
  await page.getByLabel('Berdua').check();
  await page.getByRole('button', { name: 'Kirim undangan' }).click();
  await expect(page.getByText(GUEST, { exact: true })).toBeVisible();
  await expect(page.getByText(/Menunggu · Berdua/)).toBeVisible();
  await checkScreen(page);
});

test('tautan buruk: satu tampilan untuk token salah dan acak', async () => {
  for (const t of ['salah', 'a'.repeat(43), '']) {
    await guestPage.goto(`/gabung?t=${t}`);
    await expect(
      guestPage.getByRole('heading', { name: 'Undangan ini tidak berlaku' }),
    ).toBeVisible();
  }
  await checkScreen(guestPage);
});

test('pendaftaran ditutup: tamu ditolak dan tautan tetap utuh', async () => {
  const mail = await lastMail(/Undangan membuat akun/);
  expect(mail.to).toBe(GUEST);
  const link = linkIn(mail.text);
  await sql(`update app.settings set value = 'tutup' where key = 'signup_mode'`);
  await guestPage.goto(link);
  await expect(
    guestPage.getByRole('heading', { name: 'Pendaftaran sedang ditutup' }),
  ).toBeVisible();
  await sql(`update app.settings set value = 'undangan' where key = 'signup_mode'`);
  await guestPage.goto(link);
  await expect(
    guestPage.getByRole('heading', { name: 'Kamu diundang membuat akun DompetKu' }),
  ).toBeVisible();
  await checkScreen(guestPage);
});

test('tamu: buat akun, amankan, pilih tanggal gajian + Berdua, rumah tangga jadi', async ({
  browser,
}) => {
  const page = guestPage;
  await page.getByRole('link', { name: 'Buat akun' }).click();
  await expect(page.getByText(GUEST)).toBeVisible();
  await page.getByLabel('Nama panggilan').fill('Tamu');
  await page.getByLabel('Kata sandi baru').fill(PASSWORD);
  await page.getByRole('button', { name: 'Buat akun' }).click();
  await expect(page).toHaveURL(/\/amankan$/);
  await secureWithAuthenticator(page);
  // Langkah rumah tangga: tanggal gajian dan Sendiri/Berdua (terisi dari undangan).
  await page.getByLabel('Tanggal gajian').selectOption('25');
  await expect(page.getByLabel('Berdua')).toBeChecked();
  await checkScreen(page);
  await page.getByLabel('Saya sudah menyimpan kode ini di tempat yang aman.').check();
  await page.getByRole('button', { name: 'Selesai' }).click();
  await expect(page).toHaveURL(/\/pribadi\/beranda$/);

  // Tautan sekali pakai: sudah habis.
  const link = linkIn((await lastMail(/Undangan membuat akun/)).text);
  const other = await browser.newContext();
  const fresh = await other.newPage();
  await fresh.goto(link);
  await expect(fresh.getByRole('heading', { name: 'Undangan ini tidak berlaku' })).toBeVisible();
  await other.close();

  // Pengelola melihat Dipakai, tamu tidak punya layar Pengelola (404 yang sama dengan halaman lain).
  await adminPage.goto('/pengelola');
  await expect(adminPage.getByText(/Dipakai · Berdua/)).toBeVisible();
  // Status stream sudah 200 saat page melempar notFound; isinya halaman 404 tanpa data pengelola.
  const body = await (await page.request.get('/pengelola')).text();
  expect(body).toContain('Halaman tidak ditemukan');
  expect(body).not.toContain('Kirim undangan');
  expect(body).not.toContain(OWNER);
});

test('tamu: mengundang satu pasangan; pasangan bergabung ke Bersama', async () => {
  const page = guestPage;
  await page.goto('/undang');
  await page.getByLabel('Email pasangan').fill(PARTNER);
  await page.getByRole('button', { name: 'Kirim undangan' }).click();
  await expect(page.getByText(`Undangan terkirim ke ${PARTNER}.`)).toBeVisible();

  const mail = await lastMail(/mengundangmu/);
  expect(mail.to).toBe(PARTNER);
  const p = partnerPage;
  await p.goto(linkIn(mail.text));
  await p.getByRole('link', { name: 'Terima undangan' }).click();
  await p.getByLabel('Nama panggilan').fill('Pasangan');
  await p.getByLabel('Kata sandi baru').fill(PASSWORD);
  await p.getByRole('button', { name: 'Buat akun' }).click();
  await expect(p).toHaveURL(/\/amankan$/);
  await secureWithAuthenticator(p);
  await p.getByLabel('Saya sudah menyimpan kode ini di tempat yang aman.').check();
  await p.getByRole('button', { name: 'Selesai' }).click();
  await expect(p).toHaveURL(/\/pribadi\/beranda$/);

  await page.goto('/undang');
  await expect(page.getByText('Ruang Bersama sudah berisi dua orang.')).toBeVisible();
  await checkScreen(page);
});

test('Pengaturan: tanggal gajian tampil dan bisa diubah (tanpa data berarti = langsung)', async () => {
  const page = guestPage;
  await page.goto('/pribadi/pengaturan');
  await expect(page.getByRole('heading', { name: 'Tanggal gajian' })).toBeVisible();
  await expect(page.getByText(/tanggal 25/)).toBeVisible();
  await page.getByLabel('Tanggal gajian').selectOption('1');
  await page.getByRole('button', { name: 'Simpan tanggal gajian' }).click();
  await expect(page.getByText(/Tersimpan/)).toBeVisible();
  await checkScreen(page);
});
