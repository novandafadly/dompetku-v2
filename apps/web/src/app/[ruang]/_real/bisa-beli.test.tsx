import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { HasilBeli } from '../_actions/beranda';
import FormBeli from './bisa-beli';

async function coba(data: NonNullable<HasilBeli>) {
  render(<FormBeli onSimulasi={() => Promise.resolve({ ok: true, value: data })} />);
  const harga = screen.getByLabelText('Harga barang');
  fireEvent.change(harga, { target: { value: '1500000' } });
  fireEvent.click(screen.getByRole('button', { name: 'Simulasikan' }));
  await screen.findByText('Setelah pembelian');
  return harga;
}

const dasar = {
  sebelum: 1_500_000,
  sesudah: 0,
  perHari: 0,
  kurang: 0,
  hari: 10,
  sampai: '2026-11-24',
  reason: null,
};

describe('Hasil Bisa Beli', () => {
  it('memberi peringatan saat uang tepat habis, lalu membersihkan hasil saat harga diubah', async () => {
    const harga = await coba(dasar);
    // Jawaban langsung di baris pertama, peringatan tetap tampil.
    expect(screen.getByRole('status').textContent).toMatch(/^Bisa/);
    expect(screen.getByTestId('jawaban-beli')).toHaveTextContent(/^Bisa$/);
    expect(screen.getByRole('status')).toHaveTextContent('Dana aman habis');
    fireEvent.change(harga, { target: { value: '1' } });
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('menyebut defisit dan tunggakan bersamaan tanpa menampilkan sisa harian', async () => {
    await coba({
      ...dasar,
      sebelum: 1_000_000,
      sesudah: -500_000,
      kurang: 500_000,
      reason: { kind: 'overdue', count: 2 },
    });
    const hasil = screen.getByRole('status');
    expect(hasil.textContent).toMatch(/^Belum bisa/);
    expect(hasil).toHaveTextContent(/Kekurangan.*Rp 500.000/);
    expect(hasil).toHaveTextContent('2 tagihan lewat jatuh tempo');
    expect(hasil).not.toHaveTextContent('Sisa per hari');
  });

  it('tetap mengingatkan laju belanja saat sisa harian turun', async () => {
    await coba({
      ...dasar,
      sebelum: 2_500_000,
      sesudah: 1_000_000,
      perHari: 100_000,
      reason: { kind: 'pace', avgDaily: 120_000 },
    });
    const hasil = screen.getByRole('status');
    expect(hasil.textContent).toMatch(/^Bisa/);
    expect(hasil).toHaveTextContent(/Sisa per hari.*Rp 100.000/);
    expect(hasil).toHaveTextContent('rata-rata pengeluaran 30 hari terakhir');
  });
});
