import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import Berdua from '../berdua/layout';
import Sakuvo from '../sakuvo/layout';

beforeEach(() => {
  vi.stubEnv('SAKUVO_BETA_URL', 'https://sakuvo.id');
  vi.stubEnv('SAKUVO_BETA_PAUSED', '');
  vi.stubEnv('NEXT_PUBLIC_PROTOTYPE', '');
  vi.stubEnv('DATABASE_URL', 'tes');
  vi.stubEnv('BETTER_AUTH_URL', 'https://sakuvo.id');
  vi.stubEnv('RESEND_API_KEY', 'tes');
  vi.stubEnv('BETTER_AUTH_SECRET', 'hanya-pengujian-lokal-123456789abcdef');
});
afterEach(() => vi.unstubAllEnvs());

it.each([
  ['sakuvo', Sakuvo],
  ['berdua', Berdua],
] as const)('ajakan di %s membawa sumber dan tetap menampilkan halaman', (nama, Layout) => {
  render(<Layout>Isi halaman</Layout>);
  expect(screen.getByText('Isi halaman')).toBeTruthy();
  expect(screen.getByRole('link', { name: /Ikut daftar tunggu/ }).getAttribute('href')).toBe(
    `https://sakuvo.id/beta?dari=${nama}`,
  );
});
it('sembunyikan ajakan selama jeda', () => {
  vi.stubEnv('SAKUVO_BETA_PAUSED', '1');
  render(<Berdua>Halaman</Berdua>);
  expect(screen.queryByRole('link')).toBeNull();
});
