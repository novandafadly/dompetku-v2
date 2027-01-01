import { fireEvent, render, screen, within } from '@testing-library/react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SimulasiBeli } from './simulasi-beli';
import { SimulasiPorsi } from './simulasi-porsi';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const isi = (label: string, nilai: string) => {
  fireEvent.change(screen.getByLabelText(label, { exact: true }), { target: { value: nilai } });
};
const hasil = () => screen.getByTestId('hasil-beli');
const live = () => screen.getByRole('status');

describe('SimulasiBeli', () => {
  it('contoh awal dari server: Bisa, aman Rp2.500.000, Rp100.000 per hari', () => {
    render(<SimulasiBeli />);
    expect(screen.getByTestId('jawaban-beli').textContent).toBe('Bisa');
    expect(hasil().textContent).toMatch(/2\.500\.000/);
    expect(hasil().textContent).toMatch(/100\.000/);
    expect(screen.getByRole('radio', { name: /Tiket konser/ })).toHaveProperty('checked', true);
  });

  it('contoh barang mengisi harga: ponsel belum bisa, kurang Rp500.000', () => {
    render(<SimulasiBeli />);
    fireEvent.click(screen.getByRole('radio', { name: /Ponsel/ }));
    expect(screen.getByTestId('jawaban-beli').textContent).toBe('Belum bisa');
    expect(hasil().textContent).toMatch(/Kekurangan.*500\.000/);
  });

  it('mengetik memformat titik dan menghitung ulang', () => {
    render(<SimulasiBeli />);
    isi('Saldo dompet', '10000000');
    expect(screen.getByLabelText<HTMLInputElement>('Saldo dompet', { exact: true }).value).toBe(
      '10.000.000',
    );
    isi('Tagihan belum dibayar', '');
    isi('Sisa anggaran wajib', '');
    isi('Hari sampai gajian', '4');
    isi('Harga barang', '2000000');
    // aman 10jt, sesudah 8jt, per hari 2jt
    expect(hasil().textContent).toMatch(/2\.000\.000/);
  });

  it('hari 0 dan kosong: pesan, bukan angka', () => {
    render(<SimulasiBeli />);
    isi('Hari sampai gajian', '0');
    expect(screen.getByText('Isi 1 sampai 366 hari.')).toBeTruthy();
    expect(screen.queryByTestId('jawaban-beli')).toBeNull();
    isi('Hari sampai gajian', '');
    expect(screen.queryByTestId('jawaban-beli')).toBeNull();
  });

  it('angka sangat besar dibatasi Rp10 triliun tanpa NaN', () => {
    const { container } = render(<SimulasiBeli />);
    isi('Saldo dompet', '90000000000000');
    expect(screen.getByLabelText<HTMLInputElement>('Saldo dompet', { exact: true }).value).toBe(
      '10.000.000.000.000',
    );
    expect(container.textContent).not.toMatch(/NaN|Infinity/);
  });

  it('aria-live menunggu berhenti mengetik, nilai awal tidak berubah seketika', () => {
    render(<SimulasiBeli />);
    const awal = live().textContent;
    isi('Harga barang', '3000000');
    expect(live().textContent).toBe(awal);
    act(() => {
      vi.advanceTimersByTime(900);
    });
    expect(live().textContent).toMatch(/Belum bisa\. Kurang/);
  });

  it('tidak melakukan permintaan jaringan', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    render(<SimulasiBeli />);
    isi('Harga barang', '1');
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});

describe('SimulasiPorsi', () => {
  it('contoh awal: 60:40, sisa kamu Rp4.000.000, pasangan Rp3.000.000, progres 30%', () => {
    render(<SimulasiPorsi />);
    expect(screen.getByTestId('sisa-kamu').textContent).toMatch(/4\.000\.000/);
    expect(screen.getByTestId('sisa-pasangan').textContent).toMatch(/3\.000\.000/);
    expect(screen.getByRole('progressbar', { name: /Progres/ })).toHaveProperty('value', 30);
  });

  it('isian persen saling menyesuaikan dan contoh 70:30 terpilih', () => {
    render(<SimulasiPorsi />);
    isi('Porsi kamu (%)', '70');
    expect(
      screen.getByLabelText<HTMLInputElement>('Porsi pasangan (%)', { exact: true }).value,
    ).toBe('30');
    expect(screen.getByRole('radio', { name: /^70:30/ })).toHaveProperty('checked', true);
    expect(screen.getByTestId('sisa-kamu').textContent).toMatch(/5\.000\.000/);
  });

  it('setoran melebihi porsi: sisa 0 dan keterangan di atas porsi', () => {
    render(<SimulasiPorsi />);
    isi('Sudah disetor kamu', '7000000');
    const kamu = within(screen.getByTestId('sisa-kamu'));
    expect(kamu.getByText(/1\.000\.000.*di atas porsi/)).toBeTruthy();
  });

  it('porsi tidak sah: pesan, bukan angka', () => {
    render(<SimulasiPorsi />);
    isi('Porsi kamu (%)', '101');
    expect(screen.getAllByText('Isi 0 sampai 100.').length).toBeGreaterThan(0);
    expect(screen.queryByTestId('hasil-porsi')).toBeNull();
  });
});
