import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ErrorBoundaryView } from '@/app/_errors/boundary';
import NotFound from '@/app/not-found';
import { ERROR_COPY, ErrorView } from './error-view';

afterEach(cleanup);

describe('layar galat berbahasa Indonesia', () => {
  it('ErrorView: judul, penjelasan, kode rujukan, Muat ulang dan tautan', async () => {
    const onRetry = vi.fn();
    render(
      <ErrorView
        title="Judul"
        description="Isi penjelasan"
        reference="abc123"
        onRetry={onRetry}
        home={{ href: '/pribadi/beranda', label: 'Ke Beranda' }}
      />,
    );
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.getByText('Kode: abc123')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Ke Beranda' }).getAttribute('href')).toBe(
      '/pribadi/beranda',
    );
    await userEvent.setup().click(screen.getByRole('button', { name: 'Muat ulang' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('batas galat: tidak menampilkan isi galat asli, reset dipanggil', async () => {
    const reset = vi.fn();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const error = Object.assign(new Error('nominal Rp 25.000 rahasia'), { digest: 'd1' });
    render(
      <ErrorBoundaryView
        error={error}
        reset={reset}
        home={{ href: '/masuk', label: 'Ke masuk' }}
      />,
    );
    expect(screen.getByText(ERROR_COPY.title)).toBeTruthy();
    expect(screen.queryByText(/rahasia/)).toBeNull();
    expect(screen.getByText('Kode: d1')).toBeTruthy();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Muat ulang' }));
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it('halaman tidak ditemukan: Indonesia, tautan ke beranda, tanpa Muat ulang', () => {
    render(<NotFound />);
    expect(screen.getByText('Halaman tidak ditemukan')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Ke beranda' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Muat ulang' })).toBeNull();
  });
});
