import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  updateProfileNameAction: vi.fn(),
  updateSettingsAction: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock('../_actions/pengaturan', () => ({
  updateProfileNameAction: m.updateProfileNameAction,
  updateSettingsAction: m.updateSettingsAction,
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: m.refresh, push: vi.fn(), back: vi.fn() }),
}));
vi.mock('@/features/shell/nav-provider', () => ({ useNav: () => ({ query: '' }) }));

import { FUR_CHOICES } from '@/components/ui/meong-fur';
import { FurForm, NameForm } from './profil-client';
import { ProfilReal } from './profil';

afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
});

const profile = { displayName: 'Novanda', initial: 'N' };

describe('NameForm', () => {
  it('Simpan nonaktif sampai nama berubah; menyimpan nama yang dirapikan lalu menyegarkan halaman', async () => {
    m.updateProfileNameAction.mockResolvedValue({
      ok: true,
      value: { displayName: 'Nova', initial: 'N' },
    });
    const user = userEvent.setup();
    render(<NameForm initial={profile} />);
    const save = screen.getByRole('button', { name: 'Simpan nama' });
    expect(save).toBeDisabled();
    const input = screen.getByRole('textbox', { name: 'Nama panggilan' });
    await user.clear(input);
    await user.type(input, '  Nova ');
    expect(save).toBeEnabled();
    await user.click(save);
    await waitFor(() => {
      expect(m.updateProfileNameAction).toHaveBeenCalledWith({ name: '  Nova ' });
    });
    expect(await screen.findByRole('status')).toHaveTextContent('Nama panggilan tersimpan.');
    expect(m.refresh).toHaveBeenCalled();
    expect(save).toBeDisabled();
  });

  it('nama kosong ditolak di klien dengan pesan jelas, tanpa memanggil server', async () => {
    const user = userEvent.setup();
    render(<NameForm initial={profile} />);
    const input = screen.getByRole('textbox', { name: 'Nama panggilan' });
    await user.clear(input);
    await user.type(input, '   ');
    await user.click(screen.getByRole('button', { name: 'Simpan nama' }));
    expect(screen.getByText('Isi nama panggilanmu.')).toBeInTheDocument();
    expect(m.updateProfileNameAction).not.toHaveBeenCalled();
  });

  it('nama 41 karakter ditolak di klien', async () => {
    const user = userEvent.setup();
    render(<NameForm initial={profile} />);
    const input = screen.getByRole('textbox', { name: 'Nama panggilan' });
    await user.clear(input);
    await user.type(input, 'a'.repeat(41));
    await user.click(screen.getByRole('button', { name: 'Simpan nama' }));
    expect(screen.getByText(/paling panjang 40 karakter/)).toBeInTheDocument();
    expect(m.updateProfileNameAction).not.toHaveBeenCalled();
  });

  it('galat server tampil sebagai pesan, nama di kolom tidak hilang', async () => {
    m.updateProfileNameAction.mockResolvedValue({ ok: false, error: { code: 'unknown' } });
    const user = userEvent.setup();
    render(<NameForm initial={profile} />);
    const input = screen.getByRole('textbox', { name: 'Nama panggilan' });
    await user.clear(input);
    await user.type(input, 'Nova');
    await user.click(screen.getByRole('button', { name: 'Simpan nama' }));
    expect(await screen.findByText('Belum tersimpan. Coba lagi.')).toBeInTheDocument();
    expect(input).toHaveValue('Nova');
    expect(m.refresh).not.toHaveBeenCalled();
  });

  it('huruf avatar mengikuti nama yang diketik (emoji tetap utuh)', async () => {
    const user = userEvent.setup();
    const { container } = render(<NameForm initial={profile} />);
    const input = screen.getByRole('textbox', { name: 'Nama panggilan' });
    await user.clear(input);
    await user.type(input, '🦊 Rubah');
    expect(container.querySelector('[data-initial]')).toHaveTextContent('🦊');
  });
});

describe('FurForm', () => {
  it('memilih warna menyimpan lewat updateSettingsAction dan menyegarkan halaman', async () => {
    m.updateSettingsAction.mockResolvedValue({ ok: true, value: { fur: 'abu' } });
    const user = userEvent.setup();
    render(<FurForm initial={FUR_CHOICES[0].id} />);
    await user.click(screen.getByRole('radio', { name: 'Abu' }));
    expect(m.updateSettingsAction).toHaveBeenCalledWith({ fur: 'abu' });
    await waitFor(() => {
      expect(m.refresh).toHaveBeenCalled();
    });
  });
});

describe('ProfilReal', () => {
  it('judul Profil, email hanya dibaca (bukan kolom isian), nama dan warna ada', async () => {
    render(<ProfilReal ruang="pribadi" profile={profile} email="n@example.com" fur="jahe" />);
    expect(screen.getByRole('heading', { level: 1, name: 'Profil' })).toBeInTheDocument();
    const email = await screen.findByText('n@example.com');
    expect(email.closest('input')).toBeNull();
    expect(screen.queryByRole('textbox', { name: /email/i })).toBeNull();
    expect(await screen.findByRole('textbox', { name: 'Nama panggilan' })).toHaveValue('Novanda');
    expect(await screen.findByRole('group', { name: 'Warna Meong' })).toBeInTheDocument();
  });
});
