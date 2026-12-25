import { createDemoStore, createSeed } from '@dompetku/demo-data';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CatatSheet } from './catat-sheet';
import { demoCatatSource } from './demo-source';
import type { CatatDraft, CatatSource } from './source';

const TODAY = '2026-10-17';

function setup(over: Partial<CatatSource>) {
  const store = createDemoStore(createSeed({ today: TODAY, variant: 'full' }), {
    clock: () => '2026-10-17T12:00:00+07:00',
  });
  const base = demoCatatSource(store.getState(), store);
  const source: CatatSource = { ...base, ...over };
  render(
    <CatatSheet
      open
      onOpenChange={() => undefined}
      ruang="pribadi"
      source={source}
      today={TODAY}
      keypad="os"
      hourWIB={12}
    />,
  );
  return source;
}

afterEach(cleanup);

describe('Catat: rilis lama dan isian cadangan (FE-01)', () => {
  it('aplikasi lama: pesan "DompetKu baru diperbarui" dan tombol Muat ulang', async () => {
    const user = userEvent.setup();
    const reload = vi.fn();
    vi.stubGlobal('location', { reload });
    setup({ save: () => Promise.resolve({ ok: false, code: 'network', stale: true }) });
    await user.type(screen.getByRole('textbox', { name: 'Nominal' }), '25000');
    const chip = (await screen.findAllByRole('radio'))[0];
    if (chip === undefined) throw new Error('tidak ada chip');
    await user.click(chip);
    await user.click(screen.getByRole('button', { name: 'Simpan' }));
    expect(await screen.findByText(/DompetKu baru diperbarui/)).toBeTruthy();
    const muat = screen.getByRole('button', { name: 'Muat ulang' });
    await user.click(muat);
    expect(reload).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });

  it('isian cadangan ditawarkan, Lanjutkan memulihkannya dan membuang cadangan', async () => {
    const user = userEvent.setup();
    const store = createDemoStore(createSeed({ today: TODAY, variant: 'full' }), {
      clock: () => '2026-10-17T12:00:00+07:00',
    });
    const first = demoCatatSource(store.getState(), store).options('pribadi');
    const accountId = (first as { accounts: { id: string }[] }).accounts[0]?.id ?? '';
    const saved: CatatDraft = {
      type: 'expense',
      amount: 42000,
      accountId,
      date: TODAY,
      dateChosen: false,
      ruang: 'pribadi',
      clientId: 'cid-lama',
      description: 'bensin',
    };
    const drop = vi.fn();
    setup({ recoverDraft: () => saved, dropDraft: drop });
    expect(screen.getByText(/catatan yang belum tersimpan/i)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Lanjutkan' }));
    await waitFor(() => {
      expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Nominal' }).value).toMatch(
        /42/,
      );
    });
    expect(drop).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/catatan yang belum tersimpan/i)).toBeNull();
  });

  it('Buang menghapus cadangan tanpa mengubah isian', async () => {
    const user = userEvent.setup();
    const drop = vi.fn();
    setup({
      recoverDraft: () => ({
        type: 'expense',
        amount: 1000,
        accountId: 'x',
        date: TODAY,
        dateChosen: false,
        ruang: 'pribadi',
        clientId: 'c',
      }),
      dropDraft: drop,
    });
    await user.click(screen.getByRole('button', { name: 'Buang' }));
    expect(drop).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/catatan yang belum tersimpan/i)).toBeNull();
  });
});
