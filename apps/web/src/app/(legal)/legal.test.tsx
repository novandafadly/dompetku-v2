import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import Privasi from './privasi/page';
import Syarat from './syarat/page';

describe('halaman hukum', () => {
  it('Kebijakan Privasi: judul, penanda isian pemilik, dan hak subjek data', () => {
    render(<Privasi />);
    expect(screen.getByRole('heading', { level: 1, name: 'Kebijakan Privasi' })).toBeTruthy();
    expect(screen.getAllByText(/ISI PEMILIK/).length).toBeGreaterThan(3);
    expect(screen.getByRole('heading', { name: /Penghapusan akun/ })).toBeTruthy();
    expect(screen.getByText(/Draf ini disusun/)).toBeTruthy();
  });

  it('Syarat Layanan: judul dan penanda isian harga serta yurisdiksi', () => {
    render(<Syarat />);
    expect(screen.getByRole('heading', { level: 1, name: 'Syarat Layanan' })).toBeTruthy();
    expect(screen.getByText(/gratis atau berbayar/)).toBeTruthy();
    expect(screen.getByText(/yurisdiksi atau pengadilan/)).toBeTruthy();
  });
});
