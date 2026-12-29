import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ActionResult } from '@/features/ledger/types';
import type { BudgetInsightSnapshotVM, BudgetSimulationResultVM } from '@/features/rencana/types';
import SimulasiAnggaranSheet from './simulasi-anggaran-sheet';

afterEach(cleanup);

function makeSnapshot(overrides: Partial<BudgetInsightSnapshotVM> = {}): BudgetInsightSnapshotVM {
  return {
    versi: 'a'.repeat(64),
    categoryId: '11111111-1111-4111-8111-111111111111',
    name: 'Makan harian',
    wajib: true,
    budget: 2_500_000,
    spent: 2_049_993,
    remaining: 450_007,
    pct: 81,
    subAllocated: 0,
    dailyLimit: 45_000,
    daysLeft: 10,
    periodFrom: '2026-10-25',
    periodTo: '2026-11-24',
    periodLabel: 'November 2026 · 25 Okt – 24 Nov',
    projectedSpend: 800_007,
    perkiraanLewat: 350_000,
    amanAktual: 1_200_000,
    comparison: {
      days: 20,
      currentFrom: '2026-10-25',
      currentTo: '2026-11-13',
      currentSpent: 2_000_000,
      previousFrom: '2026-09-25',
      previousTo: '2026-10-14',
      previousSpent: 1_750_000,
      delta: 250_000,
    },
    ...overrides,
  };
}

describe('SimulasiAnggaranSheet', () => {
  it('menampilkan batas harian, perbandingan naik, simulasi Wajib dengan dampak Aman Dipakai, dan tanpa tombol Terapkan', async () => {
    const user = userEvent.setup();
    const snap = makeSnapshot();
    const onLoad = vi.fn((): Promise<ActionResult<BudgetInsightSnapshotVM | null>> =>
      Promise.resolve({ ok: true, value: snap }),
    );
    const onSimulate = vi.fn((): Promise<ActionResult<BudgetSimulationResultVM | null>> =>
      Promise.resolve({
        ok: true,
        value: {
          snapshot: snap,
          stale: false,
          simulation: {
            budget: 2_600_000,
            remaining: 550_007,
            pct: 78,
            status: 'ok',
            dailyLimit: 55_000,
            perkiraanLewat: 250_000,
            covered: false,
            amanSimulasi: 1_100_000,
          },
        },
      }),
    );

    render(
      <SimulasiAnggaranSheet
        open
        onOpenChange={vi.fn()}
        ruang="pribadi"
        categoryId={snap.categoryId}
        categoryName={snap.name}
        onLoad={onLoad}
        onSimulate={onSimulate}
      />,
    );

    const dialog = await screen.findByRole('dialog', { name: 'Makan harian' });
    expect(within(dialog).getByText(/Batas belanja/)).toHaveTextContent(
      /Batas belanja Rp\s*45\.000.*\/hari · 10 hari termasuk hari ini/,
    );
    expect(within(dialog).getByText(/Selama 20 hari pertama, pengeluaran naik/)).toHaveTextContent(
      /Rp\s*250\.000/,
    );
    expect(within(dialog).getByText(/Simulasi ini tidak mengubah anggaranmu\./)).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: /Terapkan|Simpan/i })).toBeNull();

    const input = within(dialog).getByLabelText('Coba nominal anggaran');
    expect((input as HTMLInputElement).value).toBe('2.500.000');

    await user.clear(input);
    await user.type(input, '2.600.000');
    await user.click(within(dialog).getByRole('button', { name: 'Simulasikan' }));

    await waitFor(() => {
      expect(onSimulate).toHaveBeenCalledWith({
        categoryId: snap.categoryId,
        nominal: '2.600.000',
        versi: snap.versi,
      });
    });

    const table = await within(dialog).findByRole('table');
    expect(table).toHaveTextContent(/Anggaran.*Rp\s*2\.500\.000.*Rp\s*2\.600\.000/);
    expect(table).toHaveTextContent(/Sisa.*Rp\s*450\.007.*Rp\s*550\.007/);
    expect(table).toHaveTextContent(/Batas per hari.*Rp\s*45\.000.*Rp\s*55\.000/);
    expect(table).toHaveTextContent(/Perkiraan lewat batas.*Rp\s*350\.000.*Rp\s*250\.000/);
    expect(table).toHaveTextContent(/Aman Dipakai jika Wajib.*Rp\s*1\.200\.000.*Rp\s*1\.100\.000/);

    await user.click(within(dialog).getByRole('button', { name: 'Atur ulang' }));
    expect((input as HTMLInputElement).value).toBe('2.500.000');
    expect(within(dialog).queryByRole('table')).toBeNull();
  });

  it('anggaran biasa menyembunyikan baris Aman Dipakai dan menampilkan keterangan tidak berubah; tanpa riwayat menampilkan Belum ada data pembanding', async () => {
    const user = userEvent.setup();
    const snap = makeSnapshot({ wajib: false, comparison: null });
    const onLoad = vi.fn((): Promise<ActionResult<BudgetInsightSnapshotVM | null>> =>
      Promise.resolve({ ok: true, value: snap }),
    );
    const onSimulate = vi.fn((): Promise<ActionResult<BudgetSimulationResultVM | null>> =>
      Promise.resolve({
        ok: true,
        value: {
          snapshot: snap,
          stale: false,
          simulation: {
            budget: 3_000_000,
            remaining: 950_007,
            pct: 68,
            status: 'ok',
            dailyLimit: 95_000,
            perkiraanLewat: null,
            covered: true,
            amanSimulasi: 1_200_000,
          },
        },
      }),
    );

    render(
      <SimulasiAnggaranSheet
        open
        onOpenChange={vi.fn()}
        ruang="bersama"
        categoryId={snap.categoryId}
        categoryName={snap.name}
        onLoad={onLoad}
        onSimulate={onSimulate}
      />,
    );

    const dialog = await screen.findByRole('dialog', { name: 'Makan harian' });
    expect(within(dialog).getByText('Belum ada data pembanding')).toBeTruthy();

    await user.click(within(dialog).getByRole('button', { name: 'Simulasikan' }));
    const table = await within(dialog).findByRole('table');
    expect(table).not.toHaveTextContent(/Aman Dipakai/);
    expect(table).toHaveTextContent(/Tertutup/);
    expect(within(dialog).getByText('Anggaran biasa tidak mengubah Aman Dipakai.')).toBeTruthy();
  });

  it('menangani nominal di bawah rincian, status lewat batas, dan data usang saat berubah', async () => {
    const user = userEvent.setup();
    const snap = makeSnapshot({ subAllocated: 1_000_000 });
    const snapBaru = makeSnapshot({
      versi: 'b'.repeat(64),
      budget: 2_800_000,
      remaining: 750_007,
      dailyLimit: 75_000,
      subAllocated: 1_000_000,
    });
    const onLoad = vi.fn((): Promise<ActionResult<BudgetInsightSnapshotVM | null>> =>
      Promise.resolve({ ok: true, value: snap }),
    );
    const onSimulate = vi
      .fn<
        (input: {
          categoryId: string;
          nominal: string;
          versi?: string;
        }) => Promise<ActionResult<BudgetSimulationResultVM | null>>
      >()
      .mockResolvedValueOnce({
        ok: true,
        value: {
          snapshot: snap,
          stale: false,
          simulation: null,
          validationError: 'sub_exceeds_parent',
        },
      })
      .mockResolvedValueOnce({
        ok: true,
        value: {
          snapshot: snapBaru,
          stale: true,
          simulation: null,
        },
      })
      .mockResolvedValueOnce({
        ok: true,
        value: {
          snapshot: snapBaru,
          stale: false,
          simulation: {
            budget: 1_800_000,
            remaining: -249_993,
            pct: 113,
            status: 'over',
            dailyLimit: 0,
            perkiraanLewat: null,
            covered: false,
            amanSimulasi: 1_950_007,
          },
        },
      });

    render(
      <SimulasiAnggaranSheet
        open
        onOpenChange={vi.fn()}
        ruang="pribadi"
        categoryId={snap.categoryId}
        categoryName={snap.name}
        onLoad={onLoad}
        onSimulate={onSimulate}
      />,
    );

    const dialog = await screen.findByRole('dialog', { name: 'Makan harian' });
    const input = within(dialog).getByLabelText('Coba nominal anggaran');
    const submit = within(dialog).getByRole('button', { name: 'Simulasikan' });

    // 1. Nominal di bawah rincian ditolak dengan alasan jelas.
    await user.clear(input);
    await user.type(input, '900.000');
    await user.click(submit);
    expect(
      await within(dialog).findByText(
        /Nominal tidak boleh lebih kecil dari total anggaran rincian \(Rp\s*1\.000\.000\)/,
      ),
    ).toBeTruthy();

    // 2. Data berubah -> tampilkan pesan tinjau ulang dan perbarui angka Sekarang.
    await user.clear(input);
    await user.type(input, '1.800.000');
    await user.click(submit);
    expect(
      await within(dialog).findByText(/Data anggaran, pengeluaran, atau periode berubah/),
    ).toBeTruthy();
    expect(dialog).toHaveTextContent(/Rp\s*750\.007/);

    // 3. Tekan Simulasikan lagi dengan versi baru -> tampilkan status Sudah lewat terpisah dari perkiraan.
    await user.click(submit);
    const table = await within(dialog).findByRole('table');
    expect(table).toHaveTextContent(/Sudah lewat/);
    expect(within(dialog).getByText(/Nominal ini berada di bawah pengeluaran aktual/)).toBeTruthy();
  });
});
