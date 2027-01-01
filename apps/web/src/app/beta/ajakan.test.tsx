import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Berdua from '../berdua/page';
import Sakuvo from '../sakuvo/page';
import { alamatBeta, AjakanSimulasi, PenutupBeta, TombolMenempel } from '@/features/beta/ajakan';

beforeEach(() => {
  vi.stubEnv('SAKUVO_BETA_URL', 'https://sakuvo.id');
  vi.stubEnv('SAKUVO_BETA_PAUSED', '');
  vi.stubEnv('NEXT_PUBLIC_PROTOTYPE', '');
  vi.stubEnv('DATABASE_URL', 'tes');
  vi.stubEnv('BETTER_AUTH_URL', 'https://sakuvo.id');
  vi.stubEnv('RESEND_API_KEY', 'tes');
  vi.stubEnv('BETTER_AUTH_SECRET', 'x'.repeat(32));
});
afterEach(() => vi.unstubAllEnvs());

it.each(['sakuvo', 'berdua'] as const)('alamat beta membawa sumber %s', (nama) => {
  expect(alamatBeta(nama)).toBe(`https://sakuvo.id/beta?dari=${nama}`);
});
it('alamat beta kosong selama jeda', () => {
  vi.stubEnv('SAKUVO_BETA_PAUSED', '1');
  expect(alamatBeta('sakuvo')).toBeNull();
});
it('alamat beta kosong tanpa konfigurasi', () => {
  vi.stubEnv('SAKUVO_BETA_URL', '');
  expect(alamatBeta('berdua')).toBeNull();
});
it('alamat beta kosong di prototipe', () => {
  vi.stubEnv('NEXT_PUBLIC_PROTOTYPE', '1');
  expect(alamatBeta('sakuvo')).toBeNull();
});
it('tiga ajakan memakai alamat yang sama dan janji yang jujur', () => {
  const href = 'https://sakuvo.id/beta?dari=sakuvo';
  render(
    <>
      <AjakanSimulasi href={href} teks="Suka?" />
      <PenutupBeta href={href} judul="Coba" />
      <TombolMenempel href={href} />
    </>,
  );
  const tautan = screen.getAllByRole('link', { name: /Ikut beta gratis/ });
  expect(tautan).toHaveLength(3);
  for (const a of tautan) expect(a.getAttribute('href')).toBe(href);
  expect(screen.getByText(/Gratis selama beta. Akses lewat undangan/)).toBeTruthy();
});

// Halaman utuh, tiga keadaan konfigurasi.
describe.each([
  ['sakuvo', Sakuvo, 'Coba simulasi'],
  ['berdua', Berdua, 'Coba bagi porsi'],
] as const)('halaman %s', (nama, Halaman, kedua) => {
  it('terbuka: tombol utama Ikut beta gratis, simulasi kedua, tiga ajakan + tombol menempel', () => {
    render(<Halaman />);
    const tautan = screen.getAllByRole('link', { name: /Ikut beta gratis/ });
    expect(tautan).toHaveLength(4);
    for (const a of tautan)
      expect(a.getAttribute('href')).toBe(`https://sakuvo.id/beta?dari=${nama}`);
    expect(screen.getByRole('link', { name: new RegExp(kedua) }).getAttribute('href')).toBe(
      '#simulasi',
    );
    expect(screen.getByText(/Gratis selama beta/, { selector: 'small' })).toBeTruthy();
  });
  it.each([
    ['dijeda', { SAKUVO_BETA_PAUSED: '1' }],
    ['kosong', { SAKUVO_BETA_URL: '' }],
  ])('%s: semua ajakan hilang, simulasi jadi tombol utama', (_, env) => {
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
    const { container } = render(<Halaman />);
    expect(screen.queryByRole('link', { name: /Ikut beta gratis/ })).toBeNull();
    expect(container.querySelector('[data-menempel]')).toBeNull();
    expect(screen.getByRole('link', { name: new RegExp(kedua) })).toBeTruthy();
    expect(screen.getByText('Tanpa daftar · Pakai data contoh')).toBeTruthy();
  });
});
