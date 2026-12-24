import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ActionResult } from '@/features/ledger/types';
import {
  lastSendText,
  WaReminderView,
  type WaReminderViewState,
  type WaReminderViewProps,
} from './wa-reminder-view';

afterEach(cleanup);

const base: WaReminderViewState = {
  linked: true,
  billsEnabled: false,
  nudgeEnabled: false,
  showAmounts: true,
  last: null,
};
const ok: ActionResult<void> = { ok: true, value: undefined };

function setup(over: Partial<WaReminderViewState> = {}, save?: WaReminderViewProps['save']) {
  const fn = vi.fn<WaReminderViewProps['save']>(save ?? (() => Promise.resolve(ok)));
  render(<WaReminderView state={{ ...base, ...over }} save={fn} />);
  return fn;
}

describe('WaReminderView', () => {
  it('bawaan: pengingat tagihan dan ajakan mencatat mati, nominal nyala', () => {
    setup();
    expect(screen.getByRole('switch', { name: 'Pengingat tagihan' })).not.toBeChecked();
    expect(screen.getByRole('switch', { name: 'Tampilkan nominal tagihan' })).toBeChecked();
    expect(screen.getByRole('switch', { name: 'Ajakan mencatat' })).not.toBeChecked();
    expect(screen.getAllByRole('switch')).toHaveLength(3);
  });

  it('menulis jam dan hari, putus nomor mematikan, dan stop', () => {
    setup();
    const text = document.body.textContent;
    expect(text).toContain('08.00 WIB');
    expect(text).toMatch(/H-1.*hari H.*H\+1.*H\+7/);
    expect(text).toContain('Memutus atau mengganti nomor mematikan pengingat');
    expect(text).toContain('Balas stop');
  });

  it('nomor belum terhubung: kedua sakelar terkunci dengan alasan', () => {
    setup({ linked: false });
    expect(screen.getByRole('switch', { name: 'Pengingat tagihan' })).toBeDisabled();
    expect(screen.getByRole('switch', { name: 'Tampilkan nominal tagihan' })).toBeDisabled();
    expect(screen.getByRole('switch', { name: 'Ajakan mencatat' })).toBeDisabled();
    expect(screen.getByText(/Hubungkan nomormu dulu/)).toBeTruthy();
  });

  it('menyalakan menyimpan hanya billsEnabled; mematikan nominal hanya showAmounts', async () => {
    const save = setup();
    fireEvent.click(screen.getByRole('switch', { name: 'Pengingat tagihan' }));
    await waitFor(() => {
      expect(save).toHaveBeenCalledWith({ billsEnabled: true });
    });
    await waitFor(() => {
      expect(screen.getByRole('switch', { name: 'Tampilkan nominal tagihan' })).toBeEnabled();
    });
    fireEvent.click(screen.getByRole('switch', { name: 'Tampilkan nominal tagihan' }));
    await waitFor(() => {
      expect(save).toHaveBeenCalledWith({ showAmounts: false });
    });
  });

  it('ajakan mencatat: menyimpan hanya nudgeEnabled', async () => {
    const save = setup();
    fireEvent.click(screen.getByRole('switch', { name: 'Ajakan mencatat' }));
    await waitFor(() => {
      expect(save).toHaveBeenCalledWith({ nudgeEnabled: true });
    });
  });

  it('gagal menyimpan: sakelar kembali dan ada pesan galat', async () => {
    setup({}, () => Promise.resolve({ ok: false, error: { code: 'unknown' } }));
    fireEvent.click(screen.getByRole('switch', { name: 'Pengingat tagihan' }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Belum bisa disimpan');
    });
    expect(screen.getByRole('switch', { name: 'Pengingat tagihan' })).not.toBeChecked();
  });

  it('status kirim: sent = diterima OpenWA (bukan pasti sampai), unknown = tidak pasti, failed = gagal', () => {
    const l = (status: 'sent' | 'failed' | 'unknown') =>
      lastSendText({ status, label: 'Kam, 24 Des, 08.01 WIB' });
    expect(l('sent')).toContain('Diterima OpenWA, belum tentu sudah sampai di HP');
    expect(l('sent')).not.toContain('Terkirim');
    expect(l('unknown')).toContain('Tidak pasti terkirim');
    expect(l('failed')).toContain('gagal terkirim');
    setup({ last: { status: 'unknown', label: 'Kam, 24 Des, 08.01 WIB' } });
    expect(screen.getByTestId('wa-last')).toHaveTextContent('Tidak pasti terkirim');
  });
});
