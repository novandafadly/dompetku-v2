import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  updateReminderPrefsAction: vi.fn(),
  updateSettingsAction: vi.fn(),
  cancelAccountDeletionAction: vi.fn(),
  dismissInAppReminderAction: vi.fn(),
}));
vi.mock('../_actions/pengaturan', () => ({
  updateReminderPrefsAction: m.updateReminderPrefsAction,
  updateSettingsAction: m.updateSettingsAction,
  cancelAccountDeletionAction: m.cancelAccountDeletionAction,
  dismissInAppReminderAction: m.dismissInAppReminderAction,
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock('@/server/auth/actions', () => ({
  changePasswordAction: vi.fn(),
  deleteAccountAction: vi.fn(),
}));
vi.mock('./beranda-islands', () => ({
  DismissReminderIsland: ({ deliveryId, billName }: { deliveryId: string; billName: string }) => (
    <button type="button" data-delivery-id={deliveryId} aria-label={`Tutup pengingat ${billName}`}>
      Tutup
    </button>
  ),
}));

import {
  updateReminderChannelSchema,
  updateReminderPrefsSchema,
  type InAppBillReminderVM,
  type ReminderPrefsVM,
} from '@/features/pengaturan/pengingat-aturan';
import { buildReminderHref } from '@/server/ledger/reminders';
import { ReminderSettingsForm } from './pengaturan-client';
import { PengingatTagihanCard } from './pengingat-tagihan-view';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const defaultPrefs: ReminderPrefsVM = {
  timezone: 'Asia/Jakarta',
  quietStart: '21:00',
  quietEnd: '08:00',
  maxPerDay: 3,
  showAmounts: true,
  inAppBillsH1: true,
  channels: {
    email: { enabled: false, showSensitiveDetails: false, consentedAt: null, revokedAt: null },
    web_push: { enabled: false, showSensitiveDetails: false, consentedAt: null, revokedAt: null },
  },
};

const sampleReminder: InAppBillReminderVM = {
  deliveryId: '11111111-1111-4111-8111-111111111111',
  spaceId: '22222222-2222-4222-8222-222222222222',
  spaceKind: 'personal',
  billId: '33333333-3333-4333-8333-333333333333',
  occurrenceId: '44444444-4444-4444-8444-444444444444',
  name: 'Listrik Kos Fiktif',
  amount: 175000,
  dueOn: '2027-04-16',
  deliveredAt: '2027-04-15T01:05:00Z',
};

describe('PengingatTagihanCard (Issue #138)', () => {
  it('tidak merender apa pun saat daftar pengingat kosong', () => {
    const { container } = render(<PengingatTagihanCard ruang="pribadi" query="" items={[]} />);
    expect(container.firstChild).toBeNull();
  });

  it('menampilkan nama tagihan, nominal, tombol tutup, dan tautan aman tanpa nominal di URL', () => {
    render(<PengingatTagihanCard ruang="pribadi" query="?theme=dark" items={[sampleReminder]} />);
    expect(screen.getByText('Pengingat tagihan besok')).not.toBeNull();
    expect(screen.getByText('Listrik Kos Fiktif')).not.toBeNull();
    expect(screen.getByText(/Rp 175\.000/)).not.toBeNull();
    const link = screen.getByRole('link', { name: 'Buka tagihan' });
    const href = link.getAttribute('href') ?? '';
    expect(href).toBe('/pribadi/rencana?theme=dark&bagian=tagihan');
    expect(href).not.toContain('175000');
    expect(href).not.toContain('Listrik');
    expect(
      screen.getByRole('button', { name: 'Tutup pengingat Listrik Kos Fiktif' }),
    ).not.toBeNull();
  });

  it('menyembunyikan nominal saat amount null (opsi privasi aktif)', () => {
    render(
      <PengingatTagihanCard
        ruang="bersama"
        query=""
        items={[{ ...sampleReminder, spaceKind: 'shared', amount: null }]}
      />,
    );
    expect(screen.getByText('Nominal disembunyikan')).not.toBeNull();
    expect(screen.queryByText(/Rp 175/)).toBeNull();
    expect(screen.getByRole('link', { name: 'Buka tagihan' }).getAttribute('href')).toBe(
      '/bersama/rencana?bagian=tagihan',
    );
  });

  it('buildReminderHref hanya mengarah ke path ruang tanpa detail sensitif', () => {
    expect(buildReminderHref('personal')).toBe('/pribadi/rencana?bagian=tagihan');
    expect(buildReminderHref('shared', '?theme=light')).toBe(
      '/bersama/rencana?theme=light&bagian=tagihan',
    );
  });
});

describe('ReminderSettingsForm & skema validasi (Issue #138)', () => {
  it('mematikan pengingat H-1 dan mengganti zona waktu memanggil action dengan payload benar', async () => {
    m.updateReminderPrefsAction.mockResolvedValue({
      ok: true,
      value: { ...defaultPrefs, inAppBillsH1: false },
    });
    const user = userEvent.setup();
    render(<ReminderSettingsForm initial={defaultPrefs} />);
    const sw = screen.getByRole('switch', { name: /Pengingat tagihan H-1 di aplikasi/ });
    await user.click(sw);
    expect(m.updateReminderPrefsAction).toHaveBeenCalledWith({ inAppBillsH1: false });

    m.updateReminderPrefsAction.mockResolvedValue({
      ok: true,
      value: { ...defaultPrefs, inAppBillsH1: false, timezone: 'Asia/Makassar' },
    });
    await user.selectOptions(screen.getByLabelText('Zona waktu'), 'Asia/Makassar');
    expect(m.updateReminderPrefsAction).toHaveBeenCalledWith({ timezone: 'Asia/Makassar' });
    expect(screen.getByRole('status').textContent).toContain('Preferensi pengingat tersimpan');
  });

  it('menampilkan galat saat jam tenang ditolak', async () => {
    m.updateReminderPrefsAction.mockResolvedValue({
      ok: false,
      error: { code: 'invalid_quiet_hours' },
    });
    const user = userEvent.setup();
    render(<ReminderSettingsForm initial={defaultPrefs} />);
    await user.click(screen.getByRole('switch', { name: /Tampilkan nominal di pengingat/ }));
    expect(screen.getByRole('alert').textContent).toContain('Jam mulai dan selesai jam tenang');
  });

  it('skema validasi menolak OpenWA dan jam tenang identik', () => {
    expect(updateReminderChannelSchema.safeParse({ channel: 'wa', enabled: true }).success).toBe(
      false,
    );
    expect(
      updateReminderChannelSchema.safeParse({ channel: 'email', enabled: true, consent: true })
        .success,
    ).toBe(true);
    expect(
      updateReminderPrefsSchema.safeParse({ quietStart: '08:00', quietEnd: '08:00' }).success,
    ).toBe(false);
  });
});
