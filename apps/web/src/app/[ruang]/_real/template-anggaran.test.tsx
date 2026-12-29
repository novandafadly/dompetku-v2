import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import TemplateAnggaran from './template-anggaran';

const hasil = {
  pendapatan: 10_000_000,
  kebutuhan: 5_000_000,
  keinginan: 3_000_000,
  tabungan: 2_000_000,
};

function buka() {
  const hitung = vi.fn().mockResolvedValue({ ok: true, value: hasil });
  const tutup = vi.fn();
  render(
    <TemplateAnggaran
      ruang="pribadi"
      month="2026-12"
      periode="25 Nov – 22 Des"
      hitung={hitung}
      tutup={tutup}
    />,
  );
  const isi = (nama: string, value: string) =>
    fireEvent.change(screen.getByLabelText(nama), { target: { value } });
  const klik = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
  return { hitung, tutup, isi, klik };
}

describe('Template anggaran', () => {
  it('sukarela dan tanpa kueri saat dilewati', () => {
    const { tutup, hitung, klik } = buka();
    expect(screen.getByText(/25 Nov – 22 Des/)).toBeVisible();
    klik('Lewati');
    expect(tutup).toHaveBeenCalledOnce();
    expect(hitung).not.toHaveBeenCalled();
  });
  it('menampilkan hasil server dan menghapusnya saat pendapatan diedit', async () => {
    const { hitung, isi, klik } = buka();
    isi('Pendapatan bersih', '10jt');
    klik('Lihat pembagian');
    await screen.findByRole('button', { name: 'Selesai' });
    expect(hitung).toHaveBeenCalledWith({
      pendapatan: '10jt',
      kebutuhan: 50,
      keinginan: 30,
      tabungan: 20,
    });
    expect(screen.getByRole('status')).toHaveTextContent('Rp 5.000.000');
    isi('Pendapatan bersih', '9jt');
    expect(screen.getByRole('status')).not.toHaveTextContent('Rp 5.000.000');
  });
  it('menolak persentase kosong, pecahan atau total selain 100 lalu menerima 60/40/0', async () => {
    const { isi, klik, hitung } = buka();
    isi('Pendapatan bersih', '10jt');
    fireEvent.click(screen.getByRole('radio', { name: 'Kustom' }));
    for (const value of ['', '49.5', '60']) {
      isi('Kebutuhan (%)', value);
      klik('Lihat pembagian');
      expect(hitung).not.toHaveBeenCalled();
      expect(screen.getByText(/total 100%/i)).toBeVisible();
    }
    isi('Keinginan (%)', '40');
    isi('Tabungan (%)', '0');
    hitung.mockResolvedValueOnce({
      ok: true,
      value: { ...hasil, kebutuhan: 6_000_000, keinginan: 4_000_000, tabungan: 0 },
    });
    klik('Lihat pembagian');
    await screen.findByRole('button', { name: 'Selesai' });
    expect(hitung).toHaveBeenCalledWith({
      pendapatan: '10jt',
      kebutuhan: 60,
      keinginan: 40,
      tabungan: 0,
    });
    fireEvent.click(screen.getByRole('radio', { name: '50/30/20' }));
    expect(screen.getByRole('status')).not.toHaveTextContent('Rp 6.000.000');
  });
  it('tetap bisa dilewati saat tidak ada pendapatan atau koneksi gagal', async () => {
    const { hitung, isi, klik, tutup } = buka();
    hitung.mockResolvedValueOnce({ ok: false, error: { code: 'invalid', field: 'pendapatan' } });
    klik('Lihat pembagian');
    expect(await screen.findByText(/Masukkan pendapatan/)).toBeVisible();
    expect(screen.getByLabelText('Pendapatan bersih')).toHaveFocus();
    isi('Pendapatan bersih', '1jt');
    hitung.mockRejectedValueOnce(new Error());
    klik('Lihat pembagian');
    expect(await screen.findByText(/Coba lagi/)).toBeVisible();
    klik('Lewati');
    expect(tutup).toHaveBeenCalledOnce();
  });
});
