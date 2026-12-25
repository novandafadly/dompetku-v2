import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ requestResetAction: vi.fn(), resetPasswordAction: vi.fn() }));
vi.mock('@/server/auth/actions', () => m);

import { ACTION_NETWORK_MESSAGE } from '@/lib/safe-action';
import { LupaSandiReal } from './lupa-sandi-real';

afterEach(cleanup);

describe('form auth saat jaringan putus (BE-05, FE-02)', () => {
  it('Lupa kata sandi: pesan di form, isian email tetap, tidak ada lemparan ke batas galat', async () => {
    m.requestResetAction.mockRejectedValue(new TypeError('fetch failed'));
    const user = userEvent.setup();
    render(<LupaSandiReal />);
    const email = screen.getByLabelText('Email');
    await user.type(email, 'nama@email.com');
    await user.click(screen.getByRole('button', { name: 'Kirim tautan' }));
    expect(await screen.findByText(ACTION_NETWORK_MESSAGE)).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>('Email').value).toBe('nama@email.com');
  });
});
