import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MenuSheet } from './menu-sheet';

let ruangNow = 'bersama';
vi.mock('./nav-provider', () => ({
  useNav: () => ({
    ruang: ruangNow,
    query: '',
    sampahHref: (r: string) => `/${r}/sampah`,
    kategoriHref: (r: string) => `/${r}/kategori`,
  }),
}));

vi.mock('@/server/auth/actions', () => ({ signOutAction: vi.fn() }));

afterEach(() => {
  cleanup();
  ruangNow = 'bersama';
});

describe('MenuSheet: Kategori', () => {
  it('mode nyata: Kategori adalah tautan ke /{ruang}/kategori, tanpa "Segera"', () => {
    render(<MenuSheet open onOpenChange={vi.fn()} real />);
    expect(screen.getByRole('link', { name: 'Kategori' })).toHaveAttribute(
      'href',
      '/bersama/kategori',
    );
    // Tidak ada butir "Segera" lagi di mode nyata; Kontak tidak dirender di Bersama (S11-MN1).
    expect(screen.queryAllByText('Segera')).toHaveLength(0);
    expect(screen.getByRole('link', { name: 'Ekspor data' })).toHaveAttribute(
      'href',
      '/bersama/laporan',
    );
    expect(screen.queryByText('Kontak')).toBeNull();
    // Analisis diganti Laporan (S9 K8).
    expect(screen.getByRole('link', { name: 'Laporan' })).toHaveAttribute(
      'href',
      '/bersama/laporan',
    );
  });

  it('prototipe (bawaan): Kategori tetap nonaktif dengan "Segera"', () => {
    render(<MenuSheet open onOpenChange={vi.fn()} />);
    expect(screen.queryByRole('link', { name: 'Kategori' })).toBeNull();
    const item = screen.getByRole('button', { name: /Kategori/ });
    expect(item).toHaveAttribute('aria-disabled', 'true');
    expect(item).toHaveTextContent('Segera');
    expect(screen.getAllByText('Segera')).toHaveLength(6);
  });

  it('Sampah aktif di kedua mode', () => {
    render(<MenuSheet open onOpenChange={vi.fn()} />);
    expect(screen.getByRole('link', { name: 'Sampah' })).toHaveAttribute('href', '/bersama/sampah');
  });
});

describe('MenuSheet: Trip (S15)', () => {
  it('mode nyata Pribadi dan Bersama: tautan ke /{ruang}/trip, tanpa "Segera"', () => {
    render(<MenuSheet open onOpenChange={vi.fn()} real />);
    const bersamaLink = screen.getByRole('link', { name: 'Trip' });
    expect(bersamaLink).toHaveAttribute('href', '/bersama/trip');
    expect(bersamaLink).not.toHaveTextContent('Segera');
    cleanup();
    ruangNow = 'pribadi';
    render(<MenuSheet open onOpenChange={vi.fn()} real />);
    const pribadiLink = screen.getByRole('link', { name: 'Trip' });
    expect(pribadiLink).toHaveAttribute('href', '/pribadi/trip');
    expect(pribadiLink).not.toHaveTextContent('Segera');
  });

  it('prototipe (bawaan): Trip tetap nonaktif dengan "Segera"', () => {
    ruangNow = 'pribadi';
    render(<MenuSheet open onOpenChange={vi.fn()} />);
    expect(screen.queryByRole('link', { name: 'Trip' })).toBeNull();
    const btn = screen.getByRole('button', { name: /Trip/ });
    expect(btn).toHaveAttribute('aria-disabled', 'true');
    expect(btn).toHaveTextContent('Segera');
  });
});

describe('MenuSheet: Kontak (S11)', () => {
  it('mode nyata Pribadi: tautan ke /pribadi/kontak, bukan "Segera"', () => {
    ruangNow = 'pribadi';
    render(<MenuSheet open onOpenChange={vi.fn()} real />);
    const link = screen.getByRole('link', { name: 'Kontak' });
    expect(link).toHaveAttribute('href', '/pribadi/kontak');
    expect(link).not.toHaveTextContent('Segera');
    expect(screen.queryAllByText('Segera')).toHaveLength(0);
  });

  it('mode nyata Bersama: butir Kontak tidak dirender sama sekali', () => {
    render(<MenuSheet open onOpenChange={vi.fn()} real />);
    expect(screen.queryByRole('link', { name: 'Kontak' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Kontak/ })).toBeNull();
  });

  it('prototipe: Kontak tetap "Segera" di kedua ruang', () => {
    ruangNow = 'pribadi';
    render(<MenuSheet open onOpenChange={vi.fn()} />);
    expect(screen.getByRole('button', { name: /Kontak/ })).toHaveTextContent('Segera');
  });
});

describe('MenuSheet: Patungan (S12)', () => {
  it('mode nyata Bersama: tautan ke /bersama/patungan', () => {
    render(<MenuSheet open onOpenChange={vi.fn()} real />);
    expect(screen.getByRole('link', { name: 'Patungan' })).toHaveAttribute(
      'href',
      '/bersama/patungan',
    );
  });

  it('Pribadi dan prototipe: butir Patungan tidak dirender', () => {
    ruangNow = 'pribadi';
    render(<MenuSheet open onOpenChange={vi.fn()} real />);
    expect(screen.queryByText('Patungan')).toBeNull();
    cleanup();
    ruangNow = 'bersama';
    render(<MenuSheet open onOpenChange={vi.fn()} />);
    expect(screen.queryByText('Patungan')).toBeNull();
  });
});

describe('MenuSheet: Keluar', () => {
  it('mode nyata: Keluar adalah tombol submit dalam form, baris terakhir daftar', () => {
    render(<MenuSheet open onOpenChange={vi.fn()} real />);
    const btn = screen.getByRole('button', { name: 'Keluar' });
    expect(btn).toHaveAttribute('type', 'submit');
    expect(btn.closest('form')).not.toBeNull();
    const items = screen.getAllByRole('listitem');
    expect(items[items.length - 1]).toContainElement(btn);
    // Bukan butir "Segera": tidak dinonaktifkan.
    expect(btn).not.toHaveAttribute('aria-disabled');
  });

  it('prototipe (bawaan): Keluar tidak ditampilkan', () => {
    render(<MenuSheet open onOpenChange={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Keluar' })).toBeNull();
  });
});

describe('MenuSheet: WhatsApp', () => {
  it('mode nyata: tautan ke /{ruang}/pengaturan, bukan "Segera"', () => {
    render(<MenuSheet open onOpenChange={vi.fn()} real />);
    const link = screen.getByRole('link', { name: /Pengaturan/ });
    expect(link).toHaveAttribute('href', '/bersama/pengaturan');
    expect(link).not.toHaveTextContent('Segera');
  });

  it('mode nyata: tautan ke /{ruang}/whatsapp, bukan "Segera"', () => {
    render(<MenuSheet open onOpenChange={vi.fn()} real />);
    const link = screen.getByRole('link', { name: 'WhatsApp' });
    expect(link).toHaveAttribute('href', '/bersama/whatsapp');
    expect(link).not.toHaveTextContent('Segera');
  });

  it('prototipe (bawaan): tidak ada butir WhatsApp sama sekali', () => {
    render(<MenuSheet open onOpenChange={vi.fn()} />);
    expect(screen.queryByText('WhatsApp')).toBeNull();
    expect(screen.queryByRole('link', { name: 'WhatsApp' })).toBeNull();
  });
});

describe('MenuSheet: Profil', () => {
  it('mode nyata: tautan ke /{ruang}/profil, bukan "Segera"', () => {
    render(<MenuSheet open onOpenChange={vi.fn()} real />);
    const link = screen.getByRole('link', { name: 'Profil' });
    expect(link).toHaveAttribute('href', '/bersama/profil');
    expect(link).not.toHaveTextContent('Segera');
  });

  it('prototipe (bawaan): tidak ada butir Profil', () => {
    render(<MenuSheet open onOpenChange={vi.fn()} />);
    expect(screen.queryByText('Profil')).toBeNull();
  });
});

describe('MenuSheet: Analisis AI (S18)', () => {
  it('mode nyata: tautan ke /{ruang}/analisis, bukan "Segera"', () => {
    render(<MenuSheet open onOpenChange={vi.fn()} real />);
    const link = screen.getByRole('link', { name: 'Analisis AI' });
    expect(link).toHaveAttribute('href', '/bersama/analisis');
    expect(link).not.toHaveTextContent('Segera');
  });

  it('prototipe (bawaan): tidak ada butir Analisis AI', () => {
    render(<MenuSheet open onOpenChange={vi.fn()} />);
    expect(screen.queryByRole('link', { name: 'Analisis AI' })).toBeNull();
  });
});

describe('MenuSheet: Panduan dan ubin kucing', () => {
  it('mode nyata: Panduan ke /{ruang}/mulai; prototipe tidak punya butir Panduan', () => {
    const { unmount } = render(<MenuSheet open onOpenChange={vi.fn()} real />);
    expect(screen.getByRole('link', { name: 'Panduan' })).toHaveAttribute('href', '/bersama/mulai');
    unmount();
    render(<MenuSheet open onOpenChange={vi.fn()} />);
    expect(screen.queryByText('Panduan')).toBeNull();
  });

  it('setiap butir memakai ubin kucing fitur-* (bukan ikon garis)', () => {
    ruangNow = 'pribadi';
    const { container } = render(<MenuSheet open onOpenChange={vi.fn()} real />);
    const srcs = [...container.ownerDocument.querySelectorAll('img')].map((i) =>
      i.getAttribute('src'),
    );
    for (const k of [
      'sampah',
      'trip',
      'kategori',
      'kontak',
      'ekspor',
      'laporan',
      'profil',
      'pengaturan',
      'analisis-ai',
      'whatsapp',
      'mulai',
      'keluar',
    ])
      expect(srcs, k).toContain(`/meong/fitur-${k}.svg`);
  });
});
