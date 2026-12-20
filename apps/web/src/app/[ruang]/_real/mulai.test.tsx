import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { MulaiReal } from './mulai';

afterEach(cleanup);

describe('MulaiReal (Panduan)', () => {
  it('judul, tujuh langkah berurutan, tautan kembali ke Beranda ruang', () => {
    render(<MulaiReal ruang="pribadi" />);
    expect(screen.getByRole('heading', { level: 1, name: 'Mulai pakai DompetKu' })).toBeTruthy();
    expect(screen.getAllByRole('listitem')).toHaveLength(7);
    expect(screen.getAllByRole('heading', { level: 2 })[0]).toHaveTextContent('1. Tambah dompet');
    expect(screen.getByRole('link', { name: 'Beranda' })).toHaveAttribute(
      'href',
      '/pribadi/beranda',
    );
  });
});
