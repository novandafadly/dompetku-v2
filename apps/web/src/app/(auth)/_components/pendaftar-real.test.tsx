import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  adminInviteWaitlistAction: vi.fn(),
  adminResendBetaAction: vi.fn(),
}));
vi.mock('@/server/auth/admin-actions', () => m);

import { PendaftarReal, type PendaftarView } from './pendaftar-real';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const rows: PendaftarView[] = [
  { email: 'lama@example.test', seats: 2, status: 'ready', confirmedLabel: 'Sen, 1 Des 2026' },
  { email: 'baru@example.test', seats: 1, status: 'ready', confirmedLabel: 'Sel, 2 Des 2026' },
  { email: 'akun@example.test', seats: 1, status: 'registered', confirmedLabel: 'Sel, 2 Des 2026' },
  { email: 'buka@example.test', seats: 1, status: 'invited', confirmedLabel: 'Rab, 3 Des 2026' },
];

function show(free = 3) {
  return render(<PendaftarReal rows={rows} total={4} free={free} open back={'/pengelola'} />);
}

describe('Pilih pendaftar', () => {
  it('yang sudah punya akun atau undangan terbuka tidak bisa dipilih dan keterangannya terlihat', () => {
    show();
    expect(screen.getByLabelText<HTMLInputElement>(/akun@example\.test/).disabled).toBe(true);
    expect(screen.getByLabelText<HTMLInputElement>(/buka@example\.test/).disabled).toBe(true);
    expect(screen.getByText('Sudah punya akun')).toBeTruthy();
    expect(screen.getByText('Undangan masih terbuka')).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>(/lama@example\.test/).disabled).toBe(false);
  });

  it('menampilkan tempat yang dipakai pilihan dibanding sisa (Berdua = 2)', async () => {
    const user = userEvent.setup();
    show(3);
    await user.click(screen.getByLabelText(/lama@example\.test/));
    expect(screen.getByText(/Pilihanmu memakai/).textContent).toContain('2');
    await user.click(screen.getByLabelText(/baru@example\.test/));
    const text = screen.getByText(/Pilihanmu memakai/).textContent;
    expect(text).toMatch(/memakai 3 tempat dari 3 yang tersisa/);
  });

  it('melebihi sisa tempat: peringatan dan tombol periksa mati', async () => {
    const user = userEvent.setup();
    show(2);
    await user.click(screen.getByLabelText(/lama@example\.test/));
    await user.click(screen.getByLabelText(/baru@example\.test/));
    expect(screen.getByText(/Tempat tidak cukup, kurangi pilihan/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Periksa pilihan/ }).hasAttribute('disabled')).toBe(
      true,
    );
  });

  it('lebih dari batas sekali kirim: peringatan jelas sebelum periksa, tombol mati', async () => {
    const user = userEvent.setup();
    const many: PendaftarView[] = Array.from({ length: 21 }, (_, i) => ({
      email: `n${String(i)}@example.test`,
      seats: 1 as const,
      status: 'ready' as const,
      confirmedLabel: 'Sen, 1 Des 2026',
    }));
    render(<PendaftarReal rows={many} total={21} free={40} open back={'/pengelola'} />);
    for (let i = 0; i < 20; i++)
      await user.click(screen.getByLabelText(`n${String(i)}@example.test`, { exact: false }));
    expect(screen.queryByText(/sekali kirim/)).toBeNull();
    expect(screen.getByRole('button', { name: /Periksa pilihan/ }).hasAttribute('disabled')).toBe(
      false,
    );
    await user.click(screen.getByLabelText('n20@example.test', { exact: false }));
    expect(screen.getByText(/Paling banyak 20 orang sekali kirim, kamu memilih 21/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Periksa pilihan/ }).hasAttribute('disabled')).toBe(
      true,
    );
  });

  it('satu langkah konfirmasi: form hanya membawa alamat, bukan jumlah tempat', async () => {
    const user = userEvent.setup();
    const { container } = show(5);
    await user.click(screen.getByLabelText(/lama@example\.test/));
    expect(m.adminInviteWaitlistAction).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Periksa pilihan (1)' }));
    expect(screen.getByRole('heading', { name: 'Periksa sebelum mengirim' })).toBeTruthy();
    const names = Array.from(container.querySelectorAll('form input')).map((i) =>
      i.getAttribute('name'),
    );
    expect(names).toEqual(['email']);
    expect(m.adminInviteWaitlistAction).not.toHaveBeenCalled();
  });

  it('hasil per orang: yang belum terkirim dijelaskan, email gagal bisa dikirim ulang', async () => {
    const user = userEvent.setup();
    m.adminInviteWaitlistAction.mockResolvedValue({
      kind: 'done',
      results: [
        { email: 'lama@example.test', outcome: 'sent', inviteId: 'i1' },
        { email: 'baru@example.test', outcome: 'email_failed', inviteId: 'i2' },
        { email: 'akun@example.test', outcome: 'user_limit' },
      ],
    });
    show(5);
    await user.click(screen.getByLabelText(/lama@example\.test/));
    await user.click(screen.getByRole('button', { name: 'Periksa pilihan (1)' }));
    await user.click(screen.getByRole('button', { name: 'Kirim 1 undangan' }));
    expect(await screen.findByRole('heading', { name: 'Hasil pengiriman' })).toBeTruthy();
    expect(screen.getByText(/1 dari 3 undangan terkirim/)).toBeTruthy();
    const list = screen.getByRole('list');
    expect(within(list).getByText('Terkirim.')).toBeTruthy();
    expect(within(list).getByText(/tempat tidak cukup/)).toBeTruthy();
    expect(within(list).getAllByRole('button', { name: 'Kirim ulang' })).toHaveLength(1);
  });
});
