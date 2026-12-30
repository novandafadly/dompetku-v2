import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Route } from 'next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountVM, CategoryVM } from '@/features/ledger/types';
import { ImporCsvClient } from './impor-csv-client';

const mocks = vi.hoisted(() => ({
  preview: vi.fn<(...a: unknown[]) => Promise<unknown>>(),
  summarize: vi.fn<(...a: unknown[]) => Promise<unknown>>(),
  commit: vi.fn<(...a: unknown[]) => Promise<unknown>>(),
  voidBatch: vi.fn<(...a: unknown[]) => Promise<unknown>>(),
  list: vi.fn<(...a: unknown[]) => Promise<unknown>>(),
}));

vi.mock('../_actions/impor-csv', () => ({
  previewCsvImportAction: (...a: unknown[]) => mocks.preview(...a),
  summarizeCsvSelectionAction: (...a: unknown[]) => mocks.summarize(...a),
  commitCsvImportAction: (...a: unknown[]) => mocks.commit(...a),
  voidCsvImportAction: (...a: unknown[]) => mocks.voidBatch(...a),
  listCsvImportsAction: (...a: unknown[]) => mocks.list(...a),
}));
vi.mock('@/features/shell/nav-provider', () => ({
  useNav: () => ({ ruang: 'pribadi', query: '' }),
}));

const ACC_MAIN = '11111111-1111-4111-8111-111111111111';
const ACC_SAVE = '22222222-2222-4222-8222-222222222222';
const CAT_EXP = '33333333-3333-4333-8333-333333333333';
const CAT_INC = '44444444-4444-4444-8444-444444444444';

const ACCOUNTS: AccountVM[] = [
  {
    id: ACC_MAIN,
    name: 'BCA Utama',
    pocket: 'operasional',
    walletType: 'bank',
    balance: 1_000_000,
    openedOn: '2026-01-01',
    archived: false,
  },
  {
    id: ACC_SAVE,
    name: 'Tabungan Mandiri',
    pocket: 'tabungan',
    walletType: 'bank',
    balance: 500_000,
    openedOn: '2026-01-01',
    archived: false,
  },
];

const CATEGORIES: CategoryVM[] = [
  {
    id: CAT_EXP,
    type: 'expense',
    name: 'Makan',
    icon: 'ForkKnife',
    parentId: null,
    archived: false,
  },
  { id: CAT_INC, type: 'income', name: 'Gaji', icon: 'Wallet', parentId: null, archived: false },
];

beforeEach(() => {
  vi.clearAllMocks();
  mocks.preview.mockResolvedValue({
    ok: true,
    value: {
      accountId: ACC_MAIN,
      accountName: 'BCA Utama',
      currentBalance: 1_000_000,
      fileHash: 'a'.repeat(64),
      sourceFormat: 'synthetic',
      fileDuplicate: null,
      rows: [
        {
          rowNumber: 2,
          occurredOn: '2026-05-01',
          description: 'Gaji Bulanan Fiktif',
          kind: 'income',
          amount: 100_000,
          reference: null,
          suggestedCategoryId: CAT_INC,
          duplicateStatus: 'none',
          duplicateNote: null,
          defaultIncluded: true,
          needsReview: false,
          transferCandidate: null,
        },
        {
          rowNumber: 3,
          occurredOn: '2026-05-02',
          description: 'Kopi Kenangan Pagi',
          kind: 'expense',
          amount: 25_000,
          reference: null,
          suggestedCategoryId: CAT_EXP,
          duplicateStatus: 'none',
          duplicateNote: null,
          defaultIncluded: true,
          needsReview: false,
          transferCandidate: null,
        },
      ],
      summary: {
        readyCount: 2,
        duplicateCount: 0,
        reviewCount: 0,
        totalDebit: 25_000,
        totalCredit: 100_000,
        netChange: 75_000,
        projectedBalance: 1_075_000,
      },
    },
  });
  mocks.summarize.mockResolvedValue({
    ok: true,
    value: {
      currentBalance: 1_000_000,
      selectedCount: 2,
      totalDebit: 25_000,
      totalCredit: 100_000,
      netChange: 75_000,
      projectedBalance: 1_075_000,
    },
  });
  mocks.commit.mockResolvedValue({
    ok: true,
    value: {
      batchId: '99999999-9999-4999-8999-999999999999',
      status: 'committed',
      createdCount: 2,
      totalDebit: 25_000,
      totalCredit: 100_000,
      replayed: false,
    },
  });
  mocks.voidBatch.mockResolvedValue({
    ok: true,
    value: {
      batchId: '99999999-9999-4999-8999-999999999999',
      status: 'voided',
      voidedCount: 2,
      alreadyVoided: false,
    },
  });
  mocks.list.mockResolvedValue({ ok: true, value: [] });
});

afterEach(cleanup);

describe('ImporCsvClient (Issue #136)', () => {
  it('memuat contoh CSV fiktif ke pratinjau tanpa menulis ledger, dan Batal tidak memanggil simpan', async () => {
    const user = userEvent.setup();
    render(
      <ImporCsvClient
        ruang="pribadi"
        today="2026-12-31"
        backHref={'/pribadi/transaksi' as Route}
        accounts={ACCOUNTS}
        categories={CATEGORIES}
        initialBatches={[]}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Coba contoh CSV fiktif' }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Pratinjau impor' })).toBeInTheDocument();
    });
    expect(screen.getByText('Gaji Bulanan Fiktif')).toBeInTheDocument();
    expect(screen.getByText('Kopi Kenangan Pagi')).toBeInTheDocument();
    expect(mocks.commit).not.toHaveBeenCalled();

    // Klik Batal kembali ke tahap Unggah tanpa pernah menyentuh commit.
    const cancelButtons = screen.getAllByRole('button', { name: 'Batal' });
    const firstCancel = cancelButtons[0];
    if (!firstCancel) throw new Error('tombol Batal tidak ditemukan');
    await user.click(firstCancel);
    expect(screen.getByRole('heading', { name: 'Unggah berkas mutasi CSV' })).toBeInTheDocument();
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it('menjalankan alur penuh 6 tahap hingga Selesai dan memungkinkan Batalkan seluruh impor', async () => {
    const user = userEvent.setup();
    render(
      <ImporCsvClient
        ruang="pribadi"
        today="2026-12-31"
        backHref={'/pribadi/transaksi' as Route}
        accounts={ACCOUNTS}
        categories={CATEGORIES}
        initialBatches={[]}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Coba contoh CSV fiktif' }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Pratinjau impor' })).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /Lanjut pilih dompet/i }));
    expect(screen.getByRole('heading', { name: 'Pilih dompet & kategori' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Tinjau & simpan/i }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Konfirmasi penyimpanan' })).toBeInTheDocument();
    });
    expect(screen.getByText(/Rp\s*1\.075\.000/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Simpan ke ledger' }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Impor berhasil disimpan' })).toBeInTheDocument();
    });
    expect(mocks.commit).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Batalkan seluruh impor' }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Impor telah dibatalkan' })).toBeInTheDocument();
    });
    expect(mocks.voidBatch).toHaveBeenCalledWith('pribadi', {
      batchId: '99999999-9999-4999-8999-999999999999',
    });
  });

  it('menampilkan alasan baris bermasalah dan menahan tombol lanjut sampai baris bermasalah dikeluarkan eksplisit', async () => {
    const user = userEvent.setup();
    render(
      <ImporCsvClient
        ruang="pribadi"
        today="2026-12-31"
        backHref={'/pribadi/transaksi' as Route}
        accounts={ACCOUNTS}
        categories={CATEGORIES}
        initialBatches={[]}
      />,
    );

    const csvText = [
      'tanggal,keterangan,debit,kredit',
      '2026-05-01,Kopi Sah,25000,',
      '2026-05-02,Dobel,10000,5000',
    ].join('\n');
    const file = new File([csvText], 'mutasi.csv', { type: 'text/csv' });
    const input = screen.getByLabelText('Pilih berkas CSV');
    await user.upload(input, file);

    await waitFor(() => {
      expect(screen.getByText(/Baris bermasalah \(1\)/i)).toBeInTheDocument();
    });
    expect(screen.getByText(/Debit dan kredit terisi bersamaan/i)).toBeInTheDocument();

    const nextBtn = screen.getByRole('button', { name: /Lanjut pilih dompet/i });
    expect(nextBtn).toBeDisabled();

    await user.click(screen.getByRole('checkbox', { name: /Keluarkan 1 baris bermasalah/i }));
    expect(nextBtn).not.toBeDisabled();
  });
});
