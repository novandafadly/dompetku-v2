import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountVM } from '@/features/ledger/types';
import { SetorSheet } from './setor-sheet';

const m = vi.hoisted(() => ({
  saveCatat: vi.fn(),
  catatOptions: vi.fn(),
  suggestFor: vi.fn(),
  logCatatEvent: vi.fn(),
  moveTargetsAction: vi.fn(),
  voidEntryAction: vi.fn(),
  push: vi.fn(),
  toast: vi.fn(),
}));

vi.mock('../_actions/catat', () => ({
  saveCatat: m.saveCatat,
  catatOptions: m.catatOptions,
  suggestFor: m.suggestFor,
  logCatatEvent: m.logCatatEvent,
}));
vi.mock('../_actions/catat-ai', () => ({ parseFreeTextAction: vi.fn() }));
vi.mock('../_actions/entri', () => ({
  voidEntryAction: m.voidEntryAction,
  moveTargetsAction: m.moveTargetsAction,
}));
vi.mock('../_actions/patungan', () => ({ createSplitAction: vi.fn(), voidSplitAction: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: m.push, refresh: vi.fn() }),
}));
vi.mock('@/features/shell/nav-provider', () => ({ useNav: () => ({ query: '' }) }));
vi.mock('@/components/ui/toast', () => ({ toast: m.toast }));

const NYATA = 'Dompet Pribadi Nova';
const GOAL_WALLET = 'Tabungan Rumah';
const GOAL_ACCOUNT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const acc = (id: string, name: string, pocket: AccountVM['pocket'] = 'operasional'): AccountVM => ({
  id,
  name,
  pocket,
  walletType: 'bank',
  openedOn: '2026-01-01',
  archived: false,
  balance: 5_000_000,
});
const PRIBADI = {
  accounts: [
    acc('p-kantor', 'Kas Kantor', 'kantor'),
    acc('p-tab', 'Tabungan Pribadi', 'tabungan'),
    acc('p-op', NYATA),
  ],
  categories: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  m.catatOptions.mockResolvedValue({ ok: true, value: PRIBADI });
  m.suggestFor.mockResolvedValue({ ok: true, value: [] });
  m.moveTargetsAction.mockResolvedValue({
    ok: true,
    value: {
      accounts: [acc(GOAL_ACCOUNT, GOAL_WALLET, 'tabungan'), acc('b-kas', 'Kas Rumah')],
      categories: [],
    },
  });
  m.saveCatat.mockResolvedValue({
    ok: true,
    value: { entryId: 'e1', version: 1, replayed: false },
  });
});
afterEach(cleanup);

function open(onOpenChange = vi.fn()) {
  render(
    <SetorSheet
      open
      onOpenChange={onOpenChange}
      today="2026-12-26"
      accountId={GOAL_ACCOUNT}
      returnFocus={null}
    />,
  );
  return onOpenChange;
}

describe('Setor di kartu Tujuan Bersama (PR 3)', () => {
  it('membuka Transfer Pribadi → Bersama: sumber dompet Pribadi biasa pertama, tujuan dompet tujuan', async () => {
    open();
    // Judul memuat kedua ruang; tujuan memuat nama dompet tujuan dan ruangnya.
    await screen.findByText(`${GOAL_WALLET} · Bersama`);
    expect(await screen.findByText(`${GOAL_WALLET} · Bersama`)).toBeTruthy();
    expect(m.catatOptions).toHaveBeenCalledWith('pribadi');
    expect(m.moveTargetsAction).toHaveBeenCalledWith('pribadi', 'bersama', true);
    // Nominal tidak terisi; belum bisa disimpan.
    expect(screen.getByRole('button', { name: /Simpan/ })).toHaveAttribute('aria-disabled', 'true');
  });

  it('simpan: space_transfer dari dompet Pribadi ke dompet tujuan lewat ruang Pribadi; ketuk ganda = satu panggilan', async () => {
    const user = userEvent.setup();
    const onOpenChange = open();
    await screen.findByText(`${GOAL_WALLET} · Bersama`);
    await user.type(screen.getByRole('textbox', { name: 'Nominal' }), '250000');
    const save = screen.getByRole('button', { name: /Simpan/ });
    // Jawaban server ditahan: dua ketukan beruntun dalam satu pengiriman.
    let answer: (v: unknown) => void = () => undefined;
    m.saveCatat.mockReturnValueOnce(
      new Promise((r) => {
        answer = r;
      }),
    );
    await user.dblClick(save);
    expect(m.saveCatat).toHaveBeenCalledTimes(1);
    answer({ ok: true, value: { entryId: 'e1', version: 1, replayed: false } });
    await waitFor(() => {
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });
    expect(m.saveCatat).toHaveBeenCalledTimes(1);
    const [ruang, input] = m.saveCatat.mock.calls[0] as [string, Record<string, unknown>];
    expect(ruang).toBe('pribadi');
    expect(input).toMatchObject({
      kind: 'space_transfer',
      toRuang: 'bersama',
      fromAccountId: 'p-op',
      toAccountId: GOAL_ACCOUNT,
      amount: 250_000,
    });
    // Bukan alur Catat: tanpa metrik `catat_*`.
    expect(m.logCatatEvent).not.toHaveBeenCalled();
  });

  it('saldo kurang: pesannya muncul di sheet pemencet (bukan di Bersama) dan tidak menyimpan', async () => {
    const user = userEvent.setup();
    m.saveCatat.mockResolvedValue({ ok: false, error: { code: 'saldo_negatif' } });
    const onOpenChange = open();
    await screen.findByText(`${GOAL_WALLET} · Bersama`);
    await user.type(screen.getByRole('textbox', { name: 'Nominal' }), '9000000');
    await user.click(screen.getByRole('button', { name: /Simpan/ }));
    await waitFor(() => {
      expect(m.saveCatat).toHaveBeenCalledTimes(1);
    });
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
    expect(await screen.findByRole('button', { name: /Tetap simpan/ })).toBeTruthy();
  });

  it('jaringan putus: galat jaringan dengan Coba lagi memakai kunci yang sama', async () => {
    const user = userEvent.setup();
    m.saveCatat.mockRejectedValueOnce(new TypeError('fetch failed'));
    open();
    await screen.findByText(`${GOAL_WALLET} · Bersama`);
    await user.type(screen.getByRole('textbox', { name: 'Nominal' }), '100000');
    await user.click(screen.getByRole('button', { name: /Simpan/ }));
    const retry = await screen.findByRole('button', { name: /Coba lagi/ });
    await user.click(retry);
    await waitFor(() => {
      expect(m.saveCatat).toHaveBeenCalledTimes(2);
    });
    const ids = m.saveCatat.mock.calls.map((c) => (c[1] as { clientId: string }).clientId);
    expect(ids[0]).toBe(ids[1]);
  });

  it('belum punya dompet Pribadi yang bisa dipakai: ajakan Tambah dompet, bukan formulir kosong', async () => {
    m.catatOptions.mockResolvedValue({ ok: true, value: { accounts: [], categories: [] } });
    open();
    expect((await screen.findAllByText(/Tambah dompet/)).length).toBeGreaterThan(0);
  });

  it('A1: ganti ke Pengeluaran lalu Pindah ke Bersama memuat dompet Bersama (bukan "Belum ada dompet")', async () => {
    const user = userEvent.setup();
    m.catatOptions.mockImplementation((r: string) =>
      Promise.resolve({
        ok: true,
        value:
          r === 'bersama' ? { accounts: [acc('b-kas', 'Kas Rumah')], categories: [] } : PRIBADI,
      }),
    );
    open();
    await screen.findByText(`${GOAL_WALLET} · Bersama`);
    await user.click(screen.getByRole('button', { name: 'Transfer · Pribadi → Bersama' }));
    await user.click(screen.getByRole('menuitemradio', { name: 'Pengeluaran' }));
    await user.click(await screen.findByRole('button', { name: /Pindah ke Bersama/ }));
    await waitFor(() => {
      expect(m.catatOptions).toHaveBeenCalledWith('bersama');
    });
    expect(await screen.findByRole('dialog', { name: 'Pengeluaran · Bersama' })).toBeTruthy();
    expect(screen.queryByText(/Belum ada dompet di Bersama/)).toBeNull();
    expect(await screen.findByLabelText('Dari dompet')).toBeTruthy();
  });

  it('A2: Pribadi hanya punya dompet Kantor: ada penjelasan dan jalan keluar Tambah dompet', async () => {
    const user = userEvent.setup();
    m.catatOptions.mockResolvedValue({
      ok: true,
      value: { accounts: [acc('p-kantor', 'Kas Kantor', 'kantor')], categories: [] },
    });
    const onOpenChange = open();
    expect(await screen.findByText(/Belum ada dompet biasa di Pribadi/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Tambah dompet' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(m.push).toHaveBeenCalledTimes(1);
  });
});
