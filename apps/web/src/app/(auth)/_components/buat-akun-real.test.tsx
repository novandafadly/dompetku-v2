import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ signUpAction: vi.fn() }));
vi.mock('@/server/auth/actions', () => m);

import { BuatAkunReal } from './buat-akun-real';

afterEach(cleanup);

describe('Buat akun: galat kolom (AX-04)', () => {
  it('fokus pindah ke kolom tidak valid pertama, bukan tetap di tombol', async () => {
    m.signUpAction.mockResolvedValue({
      kind: 'error',
      field: 'password',
      message: 'Kata sandi minimal 12 karakter.',
    });
    const user = userEvent.setup();
    render(<BuatAkunReal token="" invitedEmail={null} />);
    await user.type(screen.getByLabelText('Email'), 'nama@email.com');
    await user.type(screen.getByLabelText('Nama panggilan'), 'Raka');
    await user.type(screen.getByLabelText(/Kata sandi baru/), 'pendek');
    await user.click(screen.getByRole('button', { name: 'Buat akun' }));
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByLabelText(/Kata sandi baru/));
    });
    expect(screen.getByLabelText(/Kata sandi baru/).getAttribute('aria-invalid')).toBe('true');
  });

  it('beberapa kolom salah: fokus ke yang pertama di halaman', async () => {
    m.signUpAction.mockResolvedValue({ kind: 'error', field: 'name', message: 'Isi nama.' });
    const user = userEvent.setup();
    render(<BuatAkunReal token="" invitedEmail={null} />);
    await user.click(screen.getByRole('button', { name: 'Buat akun' }));
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByLabelText('Nama panggilan'));
    });
  });
});
