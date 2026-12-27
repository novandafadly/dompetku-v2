import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  usePathname: () => '/pribadi/beranda',
  useSearchParams: () => new URLSearchParams(),
}));

import { SapaHeader } from '@/components/meong/sapa';
import { AppHeader } from './app-header';
import { NavProvider } from './nav-provider';

afterEach(cleanup);

function show(greeting?: React.ReactNode) {
  return render(
    <NavProvider today="2026-12-27" prototype={false}>
      <AppHeader onMenu={() => undefined} demo={false} greeting={greeting} />
    </NavProvider>,
  );
}

describe('AppHeader dengan sapaan', () => {
  it('sapaan dua baris: kata waktu kecil di atas, nama tebal terpotong', () => {
    const { container } = show(<SapaHeader name={'N'.repeat(40)} />);
    const sapa = container.querySelector('.meong-sapa');
    expect(sapa).not.toBeNull();
    expect(sapa?.textContent).toContain('N'.repeat(40));
    expect(sapa?.querySelector('.truncate')).not.toBeNull();
    // Bukan judul halaman: H1 hanya di PageHeader.
    expect(container.querySelector('h1')).toBeNull();
  });

  it('di bawah 360 px sapaan hanya untuk pembaca layar, pengalih ruang tidak menyusut', () => {
    const { container } = show(<SapaHeader name="Novan" />);
    expect(container.querySelector('.meong-sapa')?.className).toContain('max-narrow:sr-only');
    expect(screen.getByRole('navigation', { name: 'Ruang' }).className).toContain('shrink-0');
  });

  it('tanpa sapaan header tetap memuat judul ruang (halaman selain Beranda disembunyikan CSS)', () => {
    const { container } = show();
    expect(container.querySelector('.meong-sapa')).toBeNull();
    expect(container.querySelector('.meong-judul-ruang')?.textContent).toBe('Pribadi');
  });
});
