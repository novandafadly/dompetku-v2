import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ detail: vi.fn() }));
vi.mock('@/server/env', () => ({ isPrototype: () => false }));
vi.mock('@/server/ledger/arsip', () => ({ getArsipDetail: m.detail }));
vi.mock('../../_real/context', () => ({
  ruangContext: () => Promise.resolve({ ruang: 'bersama' }),
}));

import Page from './page';

const base = {
  spaceId: '11111111-1111-4111-8111-111111111111',
  closedAt: '2026-12-01T03:00:00Z',
  reason: 'left',
  closedByMe: true,
  members: ['Pia', 'Qori'],
  accounts: [],
  total: 0,
  recent: [],
  patungan: null,
  pendingOnly: [],
};

async function show(over: Record<string, unknown>) {
  m.detail.mockResolvedValue({ ...base, ...over });
  render(await Page({ params: Promise.resolve({ ruang: 'bersama', id: base.spaceId }) }));
}

describe('halaman arsip Bersama', () => {
  it('orang yang keluar sendiri membaca "kamu keluar", bukan "pasanganmu keluar"', async () => {
    await show({ closedByMe: true });
    expect(screen.getByText('kamu keluar')).toBeTruthy();
    expect(screen.queryByText('pasanganmu keluar')).toBeNull();
  });

  it('pasangan yang ditinggal membaca "pasanganmu keluar"', async () => {
    await show({ closedByMe: false });
    expect(screen.getByText('pasanganmu keluar')).toBeTruthy();
  });

  it('menampilkan sisa patungan dan pelunasan yang belum diterima', async () => {
    await show({
      patungan: {
        debtorName: 'Qori',
        creditorName: 'Pia',
        amount: 125000,
        pending: [{ fromName: 'Qori', toName: 'Pia', amount: 50000 }],
      },
    });
    expect(screen.getByText(/Qori masih berutang Rp\s?125\.000 kepada Pia/)).toBeTruthy();
    expect(screen.getByText(/Pelunasan Rp\s?50\.000 dari Qori ke Pia belum diterima/)).toBeTruthy();
  });

  it('patungan lunas dinyatakan lunas', async () => {
    await show({});
    expect(screen.getByText('Tidak ada patungan yang belum lunas.')).toBeTruthy();
  });
});
