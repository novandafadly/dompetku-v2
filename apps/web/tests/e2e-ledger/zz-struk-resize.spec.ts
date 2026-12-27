import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import { asUser, spaceOf } from '../e2e-auth/helpers';
import { expect, test } from './fixtures';
import { OWNER } from './global-setup';
import { expectRouteBudget } from './helpers';

/**
 * Foto struk disiapkan di browser (e2e:ledger): digambar ulang tanpa EXIF/GPS, orientasi benar,
 * di atas 2 MB tetap berhasil, struk panjang tidak diburamkan, PNG transparan berlatar putih,
 * berkas rusak berawalan byte JPEG ditolak dan tidak dikirim.
 */
test.describe.configure({ mode: 'serial' });
test.setTimeout(120_000);

function wibToday(): string {
  return new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
}

/** Sisipkan segmen APP1 EXIF (Make, Orientation, GPS lintang) tepat sesudah SOI. */
function withExif(jpeg: Buffer, orientation: number): Buffer {
  const make = Buffer.from('RahasiaPhone\0', 'latin1');
  const be16 = (n: number) => Buffer.from([(n >> 8) & 255, n & 255]);
  const be32 = (n: number) =>
    Buffer.from([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
  const entry = (tag: number, type: number, count: number, val: Buffer) =>
    Buffer.concat([be16(tag), be16(type), be32(count), val]);
  // Tata letak: header(8) + IFD0(2 + 3*12 + 4 = 42) + make(13) + GPS IFD(2 + 2*12 + 4 = 30) + lintang(24)
  const ifd0At = 8;
  const makeAt = ifd0At + 42;
  const gpsAt = makeAt + make.length;
  const latAt = gpsAt + 30;
  const ifd0 = Buffer.concat([
    be16(3),
    entry(0x010f, 2, make.length, be32(makeAt)),
    entry(0x0112, 3, 1, Buffer.concat([be16(orientation), be16(0)])),
    entry(0x8825, 4, 1, be32(gpsAt)),
    be32(0),
  ]);
  const gps = Buffer.concat([
    be16(2),
    entry(0x0001, 2, 2, Buffer.from('S\0\0\0', 'latin1')),
    entry(0x0002, 5, 3, be32(latAt)),
    be32(0),
  ]);
  const lat = Buffer.concat([be32(6), be32(1), be32(12), be32(1), be32(0), be32(1)]);
  const tiff = Buffer.concat([Buffer.from('MM\0*', 'latin1'), be32(8), ifd0, make, gps, lat]);
  const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
  const seg = Buffer.concat([Buffer.from([0xff, 0xe1]), be16(body.length + 2), body]);
  return Buffer.concat([jpeg.subarray(0, 2), seg, jpeg.subarray(2)]);
}

/** Buat gambar di browser: 'noise' (JPEG berat), 'orient' (kiri merah kanan biru), 'panjang', 'transparan'. */
async function buat(page: Page, jenis: string, w: number, h: number): Promise<Buffer> {
  const b64 = await page.evaluate(
    async ([jenis, w, h]) => {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d');
      if (!ctx) throw new Error('no ctx');
      let mime = 'image/jpeg';
      if (jenis === 'noise') {
        const img = ctx.createImageData(c.width, c.height);
        for (let i = 0; i < img.data.length; i += 4) {
          img.data[i] = Math.random() * 255;
          img.data[i + 1] = Math.random() * 255;
          img.data[i + 2] = Math.random() * 255;
          img.data[i + 3] = 255;
        }
        ctx.putImageData(img, 0, 0);
      } else if (jenis === 'orient') {
        ctx.fillStyle = '#d00';
        ctx.fillRect(0, 0, c.width / 2, c.height);
        ctx.fillStyle = '#00d';
        ctx.fillRect(c.width / 2, 0, c.width / 2, c.height);
      } else if (jenis === 'panjang') {
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, c.width, c.height);
        ctx.fillStyle = '#000';
        ctx.font = '28px monospace';
        for (let y = 40, n = 1; y < c.height - 20; y += 44, n++) {
          ctx.fillText(
            `BARIS ${String(n).padStart(3, '0')}  Nasi goreng   Rp ${String(n * 1250)}`,
            24,
            y,
          );
        }
      } else {
        mime = 'image/png';
        ctx.clearRect(0, 0, c.width, c.height);
        ctx.fillStyle = '#e00';
        ctx.fillRect(c.width / 2, c.height / 2, c.width / 2, c.height / 2);
      }
      const blob: Blob = await new Promise((r) => {
        c.toBlob(
          (b) => {
            r(b ?? new Blob());
          },
          mime,
          0.95,
        );
      });
      const buf = new Uint8Array(await blob.arrayBuffer());
      let s = '';
      for (let i = 0; i < buf.length; i += 0x8000)
        s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
      return btoa(s);
    },
    [jenis, w, h] as const,
  );
  return Buffer.from(b64, 'base64');
}

async function dimensi(page: Page, buf: Buffer) {
  return page.evaluate(async (b64) => {
    const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
    const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
    const c = document.createElement('canvas');
    c.width = bmp.width;
    c.height = bmp.height;
    const ctx = c.getContext('2d');
    if (!ctx) throw new Error('no ctx');
    ctx.drawImage(bmp, 0, 0);
    const px = (x: number, y: number) => Array.from(ctx.getImageData(x, y, 1, 1).data);
    return {
      w: bmp.width,
      h: bmp.height,
      kiri: px(2, 2),
      kanan: px(bmp.width - 3, 2),
      kiriBawah: px(2, bmp.height - 3),
    };
  }, buf.toString('base64'));
}

let entryId = '';

test.beforeEach(async ({ page }) => {
  if (entryId !== '') await page.goto(`/pribadi/transaksi/${entryId}`);
});

test('siapkan transaksi', async ({ page }) => {
  const { uid, sid } = await spaceOf(OWNER, 'personal');
  const [acc] = await asUser<{ r: { account_id: string } }>(
    uid,
    `select api.create_account($1, $2, $3, 'operasional', 'bank', $4::date, 2000000) as r`,
    [randomUUID(), sid, 'BCA Resize', wibToday()],
  );
  const [e] = await asUser<{ r: { entry_id: string } }>(
    uid,
    `select api.create_entry(p_client_id => $1, p_space_id => $2, p_account_id => $3,
       p_kind => 'expense', p_amount => 21000, p_description => 'Makan Resize') as r`,
    [randomUUID(), sid, acc?.r.account_id],
  );
  entryId = e?.r.entry_id ?? '';
  expect(entryId).toBeTruthy();
  await page.goto(`/pribadi/transaksi/${entryId}`);
  await expect(page.getByRole('region', { name: 'Foto struk' })).toContainText('0 dari 3');
});

async function unggah(
  page: Page,
  file: { name: string; mimeType: string; buffer: Buffer },
  jumlahSesudah: number,
): Promise<Buffer> {
  const section = page.getByRole('region', { name: 'Foto struk' });
  await section.locator('input[type="file"]').setInputFiles(file);
  await expect(section).toContainText(`${String(jumlahSesudah)} dari 3`);
  const href = await section
    .getByRole('link', { name: `Struk ${String(jumlahSesudah)}`, exact: true })
    .getAttribute('href');
  const res = await page.request.get(href ?? '');
  expect(res.status()).toBe(200);
  expect(res.headers()['content-type']).toBe('image/jpeg');
  return Buffer.from(await res.body());
}

test('JPEG 3,6 MB+ berisi EXIF/GPS/orientasi 6: berhasil, tanpa EXIF, tegak, di bawah 2 MiB', async ({
  page,
}) => {
  const raw = await buat(page, 'orient', 3000, 2000);
  // Noise berat supaya foto asli jelas > 2 MiB: gabungkan dengan JPEG noise lewat ukuran saja.
  const berat = withExif(await buat(page, 'noise', 3200, 2400), 6);
  expect(berat.length).toBeGreaterThan(2 * 1024 * 1024);
  const asli = withExif(raw, 6);
  expect(asli.toString('latin1')).toContain('RahasiaPhone');

  // 1) Berat: lolos lewat pengecilan.
  const keluarBerat = await unggah(
    page,
    { name: 'berat.jpg', mimeType: 'image/jpeg', buffer: berat },
    1,
  );
  expect(keluarBerat.length).toBeLessThanOrEqual(1_800_000);
  expect(keluarBerat.toString('latin1')).not.toContain('Exif');
  expect(keluarBerat.toString('latin1')).not.toContain('RahasiaPhone');

  // 2) Orientasi 6 (landscape + tag) jadi potret; kiri merah dulu menjadi ... atas; tanpa EXIF.
  const keluar = await unggah(
    page,
    { name: 'orient.jpg', mimeType: 'image/jpeg', buffer: asli },
    2,
  );
  expect(keluar.toString('latin1')).not.toContain('Exif');
  expect(keluar.toString('latin1')).not.toContain('RahasiaPhone');
  expect(keluar.includes(Buffer.from([0xff, 0xe1]))).toBe(false);
  const d = await dimensi(page, keluar);
  expect(d.h).toBeGreaterThan(d.w); // orientasi diterapkan: potret
  // Orientasi 6 = putar 90° searah jarum jam: sisi kiri asli (merah) berada di ATAS.
  expect(d.kiri[0]).toBeGreaterThan(150);
  expect(d.kiriBawah[2]).toBeGreaterThan(150);
});

test('struk panjang 1080x6000 tetap 1080 lebar dan terbaca (dilihat sendiri)', async ({ page }) => {
  const panjang = await buat(page, 'panjang', 1080, 6000);
  const keluar = await unggah(
    page,
    { name: 'panjang.jpg', mimeType: 'image/jpeg', buffer: panjang },
    3,
  );
  const d = await dimensi(page, keluar);
  expect(d.w).toBe(1080);
  expect(d.h).toBe(6000);
  expect(keluar.length).toBeLessThanOrEqual(1_800_000);
  if (process.env.SHOTS_DIR !== undefined) {
    const { writeFile, mkdir } = await import('node:fs/promises');
    await mkdir(process.env.SHOTS_DIR, { recursive: true });
    await writeFile(`${process.env.SHOTS_DIR}/struk-panjang-hasil.jpg`, keluar);
  }
});

test('PNG transparan: latar putih (bukan hitam); berkas rusak ditolak dan tidak terkirim', async ({
  page,
}) => {
  const section = page.getByRole('region', { name: 'Foto struk' });
  // Hapus foto pertama.
  await section.getByRole('button', { name: 'Hapus foto struk 1' }).click();
  await section.getByRole('button', { name: 'Hapus', exact: true }).click();
  await expect(section).toContainText('2 dari 3');

  const png = await buat(page, 'transparan', 400, 300);
  const keluar = await unggah(
    page,
    { name: 'transparan.png', mimeType: 'image/png', buffer: png },
    3,
  );
  const d = await dimensi(page, keluar);
  expect(d.kiri.slice(0, 3).every((v) => v > 240)).toBe(true); // putih, bukan hitam

  // Berkas rusak: awalan byte JPEG sah, isinya sampah. Slot penuh? hapus satu dulu.
  await section.getByRole('button', { name: 'Hapus foto struk 1' }).click();
  await section.getByRole('button', { name: 'Hapus', exact: true }).click();
  await expect(section).toContainText('2 dari 3');
  const rusak = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2000, 7)]);
  let dikirim = 0;
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().includes('/struk')) dikirim++;
  });
  await section.locator('input[type="file"]').setInputFiles({
    name: 'rusak.jpg',
    mimeType: 'image/jpeg',
    buffer: rusak,
  });
  await expect(section.getByRole('alert')).toContainText('Foto tidak bisa dibuka');
  await expect(section).toContainText('2 dari 3');
  expect(dikirim).toBe(0);

  // Memilih berkas yang sama lagi tetap berjalan (input direset).
  await section.locator('input[type="file"]').setInputFiles({
    name: 'rusak.jpg',
    mimeType: 'image/jpeg',
    buffer: rusak,
  });
  await expect(section.getByRole('alert')).toContainText('Foto tidak bisa dibuka');
});

test('budget JS Detail transaksi tetap <= 162 kB', async ({ browser, ownerState }) => {
  await expectRouteBudget(browser, ownerState, `/pribadi/transaksi/${entryId}`);
});
