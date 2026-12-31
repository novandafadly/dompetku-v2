import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  updateSettingsAction: vi.fn(),
  cancelAccountDeletionAction: vi.fn(),
}));
vi.mock('../_actions/pengaturan', () => m);
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock('@/server/auth/actions', () => ({
  changePasswordAction: vi.fn(),
  deleteAccountAction: vi.fn(),
}));

import { FUR_CHOICES } from '@/components/ui/meong-fur';
import type { UserSettingsVM } from '@/server/ledger/settings';
import { LeaveSharedForm, RuangSettingsForm } from './pengaturan-client';

afterEach(cleanup);

const initial: UserSettingsVM = { spaceMode: 'berdua', kasAktif: false, fur: FUR_CHOICES[0].id };

describe('RuangSettingsForm (UX-A05, UI-A04)', () => {
  it('pilihan mode adalah label: klik teks memilih radio; nama aksesibel tanpa aria-label ganda', async () => {
    m.updateSettingsAction.mockResolvedValue({
      ok: true,
      value: { ...initial, spaceMode: 'sendiri' },
    });
    const user = userEvent.setup();
    render(<RuangSettingsForm initial={initial} />);
    const radio = screen.getByRole('radio', { name: /^Sendiri/ });
    expect(radio.getAttribute('aria-label')).toBeNull();
    expect(radio.closest('label')).not.toBeNull();
    await user.click(screen.getByText('Hanya ruang Pribadi.'));
    expect(m.updateSettingsAction).toHaveBeenCalledWith({ spaceMode: 'sendiri' });
  });

  it('galat pasangan masih ada tampil tepat di bawah pilihan mode', async () => {
    m.updateSettingsAction.mockResolvedValue({ ok: false, error: { code: 'partner_exists' } });
    const user = userEvent.setup();
    render(<RuangSettingsForm initial={initial} />);
    await user.click(screen.getByRole('radio', { name: /^Sendiri/ }));
    const fieldset = screen.getByRole('group', { name: 'Cara kamu memakai DompetKu' });
    expect(within(fieldset).getByRole('alert').textContent).toContain('Pasanganmu masih tergabung');
  });

  it('warna Meong tidak lagi di Pengaturan (pindah ke Profil): tidak ada di dua tempat', () => {
    render(<RuangSettingsForm initial={initial} />);
    expect(screen.queryByRole('group', { name: /Warna/ })).toBeNull();
    expect(screen.queryByRole('radio', { name: 'Jahe' })).toBeNull();
  });

  it('galat Kas Terpisah tidak masuk ke grup mode', async () => {
    m.updateSettingsAction.mockResolvedValue({ ok: false, error: { code: 'kas_in_use' } });
    const user = userEvent.setup();
    render(<RuangSettingsForm initial={{ ...initial, kasAktif: true }} />);
    await user.click(screen.getByRole('switch', { name: /Kas Terpisah/ }));
    const fieldset = screen.getByRole('group', { name: 'Cara kamu memakai DompetKu' });
    expect(within(fieldset).queryByRole('alert')).toBeNull();
    expect(screen.getByRole('alert').textContent).toContain('Masih ada Kas Terpisah');
  });
});

describe('LeaveSharedForm: unduh sebelum keluar', () => {
  it('ringkasan sebelum konfirmasi punya tautan ekspor transaksi Bersama', async () => {
    const user = userEvent.setup();
    render(
      <LeaveSharedForm
        overview={{
          paired: true,
          isOwner: false,
          partnerName: 'Pia',
          accounts: [],
          totalBalance: 0,
          unsettledAmount: 0,
          pendingSettlements: 0,
        }}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Keluar dari Bersama' }));
    const link = screen.getByRole('link', { name: /Unduh transaksi Bersama periode ini/ });
    expect(link.getAttribute('href')).toBe('/bersama/laporan/ekspor');
  });
});
