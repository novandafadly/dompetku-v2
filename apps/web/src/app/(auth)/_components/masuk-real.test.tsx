import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  signInPasswordAction: vi.fn(),
  verifyTotpAction: vi.fn(),
  recoverySignInAction: vi.fn(),
  passkeySignInAction: vi.fn(),
  passkeySignInOptionsAction: vi.fn(),
}));
vi.mock('@/server/auth/actions', () => m);
vi.mock('@/features/shell/pwa-cache', () => ({ clearClientCaches: vi.fn() }));

import { MasukReal } from './masuk-real';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('Masuk: kirim ganda saat memuat (AX-04)', () => {
  it('langkah kode 6 digit: Enter berulang selagi memuat hanya mengirim satu percobaan', async () => {
    m.signInPasswordAction.mockResolvedValue({ kind: 'totp' });
    let release: (v: { kind: 'idle' }) => void = () => undefined;
    m.verifyTotpAction.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const user = userEvent.setup();
    render(<MasukReal notice={null} />);
    await user.type(screen.getByLabelText('Email'), 'nama@email.com');
    await user.type(screen.getByLabelText('Kata sandi'), 'kata-sandi-panjang-1');
    await user.click(screen.getByRole('button', { name: 'Masuk' }));
    const code = await screen.findByLabelText('Kode 6 angka');
    await user.type(code, '123456');
    await user.keyboard('{Enter}');
    await waitFor(() => {
      expect(m.verifyTotpAction).toHaveBeenCalledTimes(1);
    });
    const button = screen.getByRole('button', { name: 'Verifikasi' });
    expect(button.getAttribute('aria-disabled')).toBe('true');
    await user.keyboard('{Enter}{Enter}{Enter}');
    await user.click(button);
    // Lepaskan semua percobaan yang sempat antre: useActionState menjalankan kirim kedua dan
    // seterusnya sesudah yang pertama selesai.
    for (let i = 0; i < 5; i += 1) {
      release({ kind: 'idle' });
      await new Promise((r) => setTimeout(r, 20));
    }
    // useActionState mengantre kirim kedua dan menjalankannya sesudah yang pertama selesai.
    expect(m.verifyTotpAction).toHaveBeenCalledTimes(1);
  });
});
