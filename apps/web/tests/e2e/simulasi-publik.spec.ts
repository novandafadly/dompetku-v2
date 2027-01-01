import { expect, test, type Page } from '@playwright/test';
import { expectNoSeriousViolations, WCAG_TAGS } from './axe';

/**
 * Simulasi publik yang bisa diisi sendiri di `/sakuvo` dan `/berdua`. Semua hitungan di perangkat:
 * mengisi tidak boleh membuat permintaan jaringan, menulis penyimpanan, atau mengubah alamat halaman.
 */

const UKURAN = [
  { nama: 'HP 360 px', lebar: 360, tinggi: 740 },
  { nama: 'desktop', lebar: 1280, tinggi: 800 },
] as const;

/** Pantau permintaan sesudah halaman siap; kembalikan fungsi untuk membaca hasilnya. */
async function pantau(page: Page) {
  await page.waitForLoadState('networkidle');
  const permintaan: string[] = [];
  // Aset statis same-origin (ikon galat dimuat saat pertama dipakai) bukan permintaan data. Yang
  // dihitung: metode selain GET, asal lain, atau alamat dengan parameter.
  const aset = /^\/(meong|brand|icons|_next\/static)\//;
  page.on('request', (r) => {
    const u = new URL(r.url());
    const statis =
      r.method() === 'GET' &&
      u.origin === new URL(page.url()).origin &&
      u.search === '' &&
      aset.test(u.pathname);
    if (!statis) permintaan.push(`${r.method()} ${r.url()}`);
  });
  const url = page.url();
  return async () => {
    expect(permintaan).toEqual([]);
    expect(page.url()).toBe(url);
    expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
    expect(await page.evaluate(() => document.cookie)).toBe('');
  };
}

const ketik = async (page: Page, label: string, nilai: string) => {
  const kolom = page.locator('#simulasi').getByLabel(label, { exact: true });
  await kolom.fill(nilai);
};

for (const { nama, lebar, tinggi } of UKURAN) {
  test.describe(`Bisa beli, ${nama}`, () => {
    test.use({ viewport: { width: lebar, height: tinggi } });

    test('contoh awal, isi sendiri, tanpa permintaan jaringan', async ({ page }) => {
      await page.goto('/sakuvo');
      const sim = page.locator('#simulasi');
      await expect(sim.getByTestId('jawaban-beli')).toHaveText('Bisa');
      await expect(sim.getByTestId('hasil-beli')).toContainText(/Rp\s*2\.500\.000/);
      await expect(sim.getByTestId('hasil-beli')).toContainText(/Rp\s*100\.000/);
      const periksa = await pantau(page);

      // Contoh barang: ponsel, kurang Rp500.000.
      await sim.getByRole('radio', { name: /Ponsel/ }).check();
      await expect(sim.getByTestId('jawaban-beli')).toHaveText('Belum bisa');
      await expect(sim.getByTestId('hasil-beli')).toContainText(/Kekurangan\s*Rp\s*500\.000/);
      await sim.getByRole('radio', { name: /Jaket/ }).check();
      await expect(sim.getByTestId('hasil-beli')).toContainText(/Rp\s*200\.000/);

      // Isi sendiri, format titik saat mengetik.
      await ketik(page, 'Saldo dompet', '10000000');
      await expect(sim.getByLabel('Saldo dompet', { exact: true })).toHaveValue('10.000.000');
      await ketik(page, 'Tagihan belum dibayar', '0');
      await ketik(page, 'Sisa anggaran wajib', '');
      await ketik(page, 'Hari sampai gajian', '3');
      await ketik(page, 'Harga barang', '4000000');
      // aman 10.000.000; sesudah 6.000.000; per hari 2.000.000.
      await expect(sim.getByTestId('hasil-beli')).toContainText(/Rp\s*2\.000\.000/);
      // Harga di luar contoh: tidak ada contoh yang terpilih.
      await expect(sim.getByRole('radio', { name: /Jaket/ })).not.toBeChecked();

      // Kasus tepi: kosong, nol, hari 0, terlalu besar: tanpa NaN atau Infinity.
      await ketik(page, 'Harga barang', '');
      await expect(sim).toContainText('Isi harga barang');
      await ketik(page, 'Harga barang', '1');
      await ketik(page, 'Hari sampai gajian', '0');
      await expect(sim).toContainText('Isi 1 sampai 366 hari.');
      await ketik(page, 'Hari sampai gajian', '1');
      await ketik(page, 'Saldo dompet', '90000000000000');
      const teks = await sim.innerText();
      expect(teks).not.toMatch(/NaN|Infinity|undefined/);
      await ketik(page, 'Saldo dompet', '');
      await expect(sim).toContainText('Isi saldo dompet');

      // Saldo kurang dari kewajiban: jawaban Belum bisa, tanpa angka minus yang membingungkan.
      await ketik(page, 'Saldo dompet', '500000');
      await ketik(page, 'Tagihan belum dibayar', '1200000');
      await expect(sim.getByTestId('jawaban-beli')).toHaveText('Belum bisa');
      await expect(sim).toContainText('Saldo belum menutup tagihan dan anggaran wajib');
      await periksa();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        lebar,
      );
    });

    test('aksesibilitas dan hasil diumumkan dengan aria-live tenang', async ({ page }) => {
      await page.goto('/sakuvo');
      await expectNoSeriousViolations(page, { tags: WCAG_TAGS, include: '#simulasi' });
      const live = page.locator('#simulasi [aria-live="polite"]');
      await expect(live).toHaveCount(1);
      const sebelum = await live.innerText();
      await ketik(page, 'Harga barang', '3000000');
      // Tidak diumumkan tiap ketikan: isi wilayah live menunggu pengguna berhenti mengetik.
      expect(await live.innerText()).toBe(sebelum);
      await expect(live).toContainText('Belum bisa', { timeout: 3_000 });
    });
  });

  test.describe(`Berapa bagianku, ${nama}`, () => {
    test.use({ viewport: { width: lebar, height: tinggi } });

    test('contoh awal, isi sendiri, tanpa permintaan jaringan', async ({ page }) => {
      await page.goto('/berdua');
      const sim = page.locator('#simulasi');
      await expect(sim.getByTestId('sisa-kamu')).toContainText(/Rp\s*4\.000\.000/);
      await expect(sim.getByTestId('sisa-pasangan')).toContainText(/Rp\s*3\.000\.000/);
      const periksa = await pantau(page);

      await sim.getByRole('radio', { name: /^50:50/ }).check();
      await expect(sim.getByTestId('sisa-kamu')).toContainText(/Rp\s*3\.000\.000/);
      await expect(sim.getByTestId('sisa-pasangan')).toContainText(/Rp\s*4\.000\.000/);

      // Ubah satu persen, yang lain menyesuaikan.
      await ketik(page, 'Porsi kamu (%)', '25');
      await expect(sim.getByLabel('Porsi pasangan (%)', { exact: true })).toHaveValue('75');
      await ketik(page, 'Porsi pasangan (%)', '10');
      await expect(sim.getByLabel('Porsi kamu (%)', { exact: true })).toHaveValue('90');

      // Setoran melebihi porsi: sisa 0 dan keterangan di atas porsi.
      await ketik(page, 'Target tabungan bersama', '1000000');
      await ketik(page, 'Sudah disetor kamu', '950000');
      await expect(sim.getByTestId('sisa-kamu')).toContainText(/Rp\s*0/);
      await expect(sim.getByTestId('sisa-kamu')).toContainText(/Rp\s*50\.000\s+di atas porsi/);
      await expect(sim.getByTestId('sisa-pasangan')).toContainText(/Rp\s*100\.000/);

      // Kasus tepi: porsi di luar 0..100, target kosong, target sangat besar.
      await ketik(page, 'Porsi kamu (%)', '101');
      await expect(sim.getByLabel('Porsi kamu (%)', { exact: true })).toHaveValue('101');
      await expect(sim).toContainText('Isi 0 sampai 100.');
      await ketik(page, 'Porsi kamu (%)', '100');
      await expect(sim.getByLabel('Porsi pasangan (%)', { exact: true })).toHaveValue('0');
      await ketik(page, 'Target tabungan bersama', '');
      await expect(sim).toContainText('Isi target lebih dari Rp 0');
      await ketik(page, 'Target tabungan bersama', '90000000000000');
      expect(await sim.innerText()).not.toMatch(/NaN|Infinity|undefined/);
      await periksa();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        lebar,
      );
    });

    test('aksesibilitas', async ({ page }) => {
      await page.goto('/berdua');
      await expectNoSeriousViolations(page, { tags: WCAG_TAGS, include: '#simulasi' });
      await expect(page.locator('#simulasi [aria-live="polite"]')).toHaveCount(1);
    });
  });
}

for (const lebar of [320, 360, 390]) {
  test(`contoh barang: isi tiap kotak tidak melebihi kotaknya di ${String(lebar)} px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: lebar, height: 740 });
    for (const rute of ['/sakuvo', '/berdua']) {
      await page.goto(rute);
      const kotak = await page
        .locator('#simulasi label:has(input[type="radio"])')
        .evaluateAll((els) =>
          els.map((el) => {
            const luar = el.getBoundingClientRect();
            const anak = [...el.querySelectorAll('span, b, :scope > *')].filter(
              (c) => c instanceof HTMLElement && c.tagName !== 'INPUT',
            );
            const kanan = Math.max(...anak.map((c) => c.getBoundingClientRect().right));
            const kiri = Math.min(...anak.map((c) => c.getBoundingClientRect().left));
            return {
              teks: el.textContent,
              luber: el.scrollWidth - el.clientWidth,
              keluarKanan: kanan - luar.right,
              keluarKiri: luar.left - kiri,
            };
          }),
        );
      expect(kotak.length).toBe(3);
      for (const k of kotak) {
        expect(k.luber, `${rute} ${k.teks}`).toBeLessThanOrEqual(0);
        expect(k.keluarKanan, `${rute} ${k.teks}`).toBeLessThanOrEqual(0);
        expect(k.keluarKiri, `${rute} ${k.teks}`).toBeLessThanOrEqual(0);
      }
    }
  });
}
