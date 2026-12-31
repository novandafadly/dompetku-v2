import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { adminQuery, checkScreen, lastMail } from './helpers';

async function periksaDaftar(email: string, terdaftar: boolean, seats = 2) {
  const baris = await adminQuery(
    `select source, seats, consented_at is not null and confirmed_at >= consented_at as sah,
            nullif(trim(consent_version::text), '') is not null as berversi
       from beta.waitlist where email = $1`,
    [email],
  );
  expect(baris).toEqual(terdaftar ? [{ source: 'berdua', seats, sah: true, berversi: true }] : []);
  expect(await adminQuery('select 1 from auth."user" where email = $1', [email])).toEqual([]);
}

async function mintaKode(page: Page, email: string) {
  await page.getByLabel('Alamat email').fill(email);
  await page.getByRole('button', { name: 'Kirim kode' }).click();
  await expect(page).toHaveURL(
    (url) => url.pathname === '/beta' && url.searchParams.get('tahap') === 'kode',
  );
  const surat = await lastMail(/daftar tunggu.*Sakuvo/i);
  expect(surat.to).toBe(email);
  const kode = /^[0-9a-f]{20}$/m.exec(surat.text)?.[0];
  if (!kode) throw new Error('Kode beta tidak ditemukan di email tes');
  return kode;
}

async function konfirmasi(page: Page, email: string, kode: string, tombol: string) {
  await expect(page.getByLabel('Alamat email')).toHaveValue('');
  await page.getByLabel('Alamat email').fill(email);
  await page.getByLabel('Kode dari email').fill(kode);
  await page.getByRole('button', { name: tombol }).click();
}

test('daftar minat dari Berdua dan berhenti memerlukan kode terpisah, tanpa membuat akun', async ({
  page,
}) => {
  const penanda = randomUUID();
  const email = `beta-${penanda}@example.test`;
  const navigasi: URL[] = [];
  const metode: string[] = [];
  page.on('request', (req) => {
    if (!req.isNavigationRequest()) return;
    const url = new URL(req.url());
    navigasi.push(url);
    if (url.pathname === '/api/beta') metode.push(req.method());
  });

  await page.goto('/beta?dari=berdua');
  await checkScreen(page);
  const setuju = page.getByRole('checkbox');
  await expect(setuju).not.toBeChecked();
  await setuju.check();
  // Pilihan Sendiri/Berdua wajib dan tidak punya nilai bawaan.
  await expect(page.getByRole('radio', { name: 'Sendiri' })).not.toBeChecked();
  await expect(page.getByRole('radio', { name: 'Berdua' })).not.toBeChecked();
  const sebelum = await adminQuery('select count(*)::int as n from beta.challenges');
  await page.getByLabel('Alamat email').fill(email);
  await page.getByRole('button', { name: 'Kirim kode' }).click();
  await expect(page).toHaveURL(/\/beta\?dari=berdua/);
  expect(await adminQuery('select count(*)::int as n from beta.challenges')).toEqual(sebelum);
  await page.getByRole('radio', { name: 'Berdua' }).check();
  const masuk = await mintaKode(page, email);
  await periksaDaftar(email, false);
  await checkScreen(page);
  await konfirmasi(page, email, masuk, 'Konfirmasi pendaftaran');
  await expect(page.getByRole('heading', { name: 'Kamu masuk daftar tunggu' })).toBeVisible();
  await periksaDaftar(email, true);

  await page.goto('/beta?aksi=keluar');
  const keluar = await mintaKode(page, email);
  expect(keluar).not.toBe(masuk);
  await periksaDaftar(email, true);
  await konfirmasi(page, email, keluar, 'Konfirmasi berhenti');
  await expect(page.getByRole('heading', { name: 'Kamu sudah keluar' })).toBeVisible();
  await periksaDaftar(email, false);

  expect(metode).toEqual(['POST', 'POST', 'POST', 'POST']);
  for (const rahasia of [penanda, masuk, keluar]) {
    expect(navigasi.some((url) => decodeURIComponent(url.href).includes(rahasia))).toBe(false);
  }
});
