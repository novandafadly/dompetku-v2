import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { KategoriPemetaan, ReviewPemetaan } from '@/features/rencana/pemetaan';
import TemplateAnggaran from './template-anggaran';

const aksi = vi.hoisted(() => ({
  muatPemetaanAction: vi.fn(),
  periksaPemetaanAction: vi.fn(),
  terapkanPemetaanAction: vi.fn(),
}));
vi.mock('../_actions/rencana', () => aksi);
const toast = vi.hoisted(() => vi.fn());
vi.mock('@/components/ui/toast', () => ({ toast }));

const makan: KategoriPemetaan = {
  categoryId: 'm',
  nama: 'Makan',
  lama: 300_000,
  kelompok: 'kebutuhan',
  saran: null,
  wajib: true,
  tagihan: false,
  rincian: 150_000,
  terpakai: 100_000,
  riwayat: 400_000,
};
const buku: KategoriPemetaan = {
  categoryId: 'b',
  nama: 'Buku',
  lama: null,
  kelompok: null,
  saran: 'keinginan',
  wajib: false,
  tagihan: false,
  rincian: 0,
  terpakai: 0,
  riwayat: null,
};
const hasil = { pendapatan: 1_000_000, kebutuhan: 500_000, keinginan: 300_000, tabungan: 200_000 };
const review: ReviewPemetaan = {
  kebutuhan: { target: 500_000, dialokasikan: 400_000, sisa: 100_000 },
  keinginan: { target: 300_000, dialokasikan: 0, sisa: 300_000 },
  diLuar: 0,
  tagihan: { baris: [], total: 0 },
  tabungan: 200_000,
  sisaTotal: 400_000,
  baris: [{ ...makan, baru: 400_000, tujuan: 'kebutuhan' }],
  konflik: [],
};
const tombol = (name: string) => screen.getByRole('button', { name });
const klik = (name: string) => fireEvent.click(tombol(name));
const isi = (nama: string, value: string) =>
  fireEvent.change(screen.getByLabelText(nama), { target: { value } });

beforeEach(() => {
  vi.clearAllMocks();
  aksi.muatPemetaanAction.mockResolvedValue({
    ok: true,
    value: {
      versi: 'awal',
      kategori: [makan, buku],
      sumber: 'September – November 2026',
      tagihan: [],
    },
  });
  aksi.periksaPemetaanAction.mockResolvedValue({ ok: true, value: review });
  aksi.terapkanPemetaanAction.mockResolvedValue({ ok: true });
});

async function buka() {
  const tutup = vi.fn();
  render(
    <TemplateAnggaran
      ruang="bersama"
      month="2026-12"
      periode="25 Nov – 22 Des"
      hitung={() => Promise.resolve({ ok: true, value: hasil })}
      tutup={tutup}
    />,
  );
  isi('Pendapatan bersih', '1jt');
  klik('Lihat pembagian');
  const lanjut = await screen.findByRole('button', { name: 'Petakan kategori' });
  expect(aksi.muatPemetaanAction).not.toHaveBeenCalled();
  fireEvent.click(lanjut);
  return tutup;
}

describe('Pemetaan kategori', () => {
  it('meninjau saran yang dipilih lalu menerapkan persis usulan yang telah diperiksa', async () => {
    const tutup = await buka();
    expect(await screen.findByLabelText('Pos Makan')).toHaveValue('kebutuhan');
    expect(aksi.muatPemetaanAction).toHaveBeenCalledWith('bersama', { month: '2026-12' });
    expect(screen.getByLabelText('Pos Buku')).toHaveValue('keinginan');
    expect(screen.getByLabelText('Nominal Buku')).toHaveValue('');
    expect(screen.getByText(/September – November 2026/)).toBeVisible();
    klik('Pakai riwayat Makan');
    klik('Periksa anggaran');
    await screen.findByRole('button', { name: 'Terapkan anggaran' });
    expect(aksi.terapkanPemetaanAction).not.toHaveBeenCalled();
    // Ketukan ganda pada posisi tombol Periksa tidak boleh langsung menyimpan.
    expect(tombol('Terapkan anggaran')).toBeDisabled();
    klik('Terapkan anggaran');
    expect(aksi.terapkanPemetaanAction).not.toHaveBeenCalled();
    const input = {
      month: '2026-12',
      versi: 'awal',
      pendapatan: '1jt',
      kebutuhan: 50,
      keinginan: 30,
      tabungan: 20,
      pilihan: [{ categoryId: 'm', kelompok: 'kebutuhan', nominal: '400000' }],
    };
    expect(aksi.periksaPemetaanAction).toHaveBeenCalledWith('bersama', input);
    expect(screen.getByRole('dialog')).toHaveTextContent('Rp 400.000');
    await waitFor(() => expect(tombol('Terapkan anggaran')).toBeEnabled());
    klik('Terapkan anggaran');
    await waitFor(() => {
      expect(tutup).toHaveBeenCalledOnce();
    });
    expect(aksi.terapkanPemetaanAction).toHaveBeenCalledWith('bersama', input);
    expect(toast).toHaveBeenCalledOnce();
  });

  it('menampilkan perkiraan sisa per pos yang ikut berubah saat mengetik', async () => {
    await buka();
    await screen.findByLabelText('Nominal Makan');
    const sisa = () =>
      (document.querySelector('.sticky')?.textContent ?? '').replaceAll(/\s/g, ' ');
    // Makan lama 300rb di Kebutuhan, Buku belum diisi: sisa Kebutuhan 200rb, Keinginan 300rb.
    expect(sisa()).toContain('Kebutuhan Sisa Rp 200.000 · Keinginan Sisa Rp 300.000');
    isi('Nominal Makan', '600rb');
    expect(sisa()).toContain('Kebutuhan Lebih Rp 100.000');
    isi('Nominal Buku', '100rb');
    expect(sisa()).toContain('Keinginan Sisa Rp 200.000');
    // Nominal tidak sah tidak dihitung: kembali ke nominal lama.
    isi('Nominal Buku', 'abc');
    expect(sisa()).toContain('Keinginan Sisa Rp 300.000');
    expect(screen.getByRole('status')).toHaveClass('sr-only');
  });

  it('menampilkan tagihan periode ini di tinjauan', async () => {
    await buka();
    await screen.findByLabelText('Nominal Makan');
    aksi.periksaPemetaanAction.mockResolvedValueOnce({
      ok: true,
      value: {
        ...review,
        tagihan: {
          baris: [{ categoryId: 'k', nama: 'Kontrakan', jumlah: 4_000_000 }],
          total: 4_000_000,
        },
        sisaTotal: -3_600_000,
        konflik: ['Total anggaran, tagihan periode ini, dan target tabungan melebihi pendapatan.'],
      },
    });
    klik('Periksa anggaran');
    await screen.findByText('Tagihan periode ini Rp 4.000.000');
    expect(screen.getByText('Kontrakan')).toBeVisible();
    expect(screen.getByText(/tagihan periode ini, dan target/)).toBeVisible();
  });

  it('memblokir benturan, mengembalikan isian saat diedit, dan bisa dibatalkan tanpa tulis', async () => {
    const tutup = await buka();
    await screen.findByLabelText('Nominal Makan');
    isi('Nominal Makan', '100rb');
    aksi.periksaPemetaanAction.mockResolvedValueOnce({
      ok: true,
      value: { ...review, konflik: ['Rincian melebihi induk.'] },
    });
    klik('Periksa anggaran');
    await screen.findByText('Rincian melebihi induk.');
    expect(tombol('Terapkan anggaran')).toBeDisabled();
    klik('Kembali');
    expect(screen.getByLabelText('Nominal Makan')).toHaveValue('100rb');
    isi('Nominal Makan', '');
    isi('Nominal Buku', '25rb');
    klik('Periksa anggaran');
    await screen.findByRole('button', { name: 'Terapkan anggaran' });
    expect(aksi.periksaPemetaanAction).toHaveBeenLastCalledWith(
      'bersama',
      expect.objectContaining({
        pilihan: [{ categoryId: 'b', kelompok: 'keinginan', nominal: '25rb' }],
      }),
    );
    klik('Batal');
    expect(tutup).toHaveBeenCalledOnce();
    expect(aksi.terapkanPemetaanAction).not.toHaveBeenCalled();
  });

  it('menjaga fokus ketika nominal diperbaiki dan memperjelas perpindahan pos', async () => {
    await buka();
    const input = await screen.findByLabelText('Nominal Makan');
    isi('Nominal Makan', '0');
    klik('Periksa anggaran');
    await screen.findByText(/Periksa nominal Makan/);
    input.focus();
    isi('Nominal Makan', '300000');
    expect(input).toHaveFocus();
    isi('Pos Makan', 'keinginan');
    aksi.periksaPemetaanAction.mockResolvedValueOnce({
      ok: true,
      value: { ...review, baris: [{ ...makan, baru: 300_000, tujuan: 'keinginan' }] },
    });
    klik('Periksa anggaran');
    expect(await screen.findByText(/Kebutuhan → Keinginan/)).toBeVisible();
  });

  it('meminta buka ulang saat versi berubah, tanpa menulis ulang secara otomatis', async () => {
    const tutup = await buka();
    await screen.findByLabelText('Nominal Makan');
    klik('Periksa anggaran');
    await screen.findByRole('button', { name: 'Terapkan anggaran' });
    aksi.terapkanPemetaanAction.mockResolvedValueOnce({ ok: false, error: { code: 'conflict' } });
    await waitFor(() => expect(tombol('Terapkan anggaran')).toBeEnabled());
    klik('Terapkan anggaran');
    await screen.findByText(/buka ulang/i);
    expect(aksi.terapkanPemetaanAction).toHaveBeenCalledOnce();
    expect(tutup).not.toHaveBeenCalled();
  });
});
