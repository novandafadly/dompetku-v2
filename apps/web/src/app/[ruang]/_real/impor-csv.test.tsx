import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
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
      plan: {
        openingStatus: 'unchanged',
        openedOnBefore: '2026-01-01',
        openedOnAfter: '2026-01-01',
        openingBefore: 1_000_000,
        openingAfter: 1_000_000,
        badDateRow: null,
        lowRow: null,
        counterUnopened: null,
        collapsed: [],
      },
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

    await user.click(screen.getByRole('button', { name: 'Simpan ke catatan' }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Impor berhasil disimpan' })).toBeInTheDocument();
    });
    expect(mocks.commit).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Batalkan seluruh impor' }));
    // Konfirmasi dulu: sebelum dikonfirmasi tidak ada yang dibatalkan.
    expect(mocks.voidBatch).not.toHaveBeenCalled();
    await user.click(await screen.findByRole('button', { name: 'Batalkan impor' }));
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

  it('tidak menebak kategori: kolom kategori kosong sampai dipilih, dan Simpan tertahan', async () => {
    const user = userEvent.setup();
    mocks.preview.mockResolvedValueOnce({
      ok: true,
      value: {
        accountId: ACC_MAIN,
        accountName: 'BCA Utama',
        currentBalance: 1_000_000,
        fileHash: 'b'.repeat(64),
        sourceFormat: 'synthetic',
        fileDuplicate: null,
        rows: [
          {
            rowNumber: 2,
            occurredOn: '2026-05-02',
            description: 'Kopi Tanpa Saran',
            kind: 'expense',
            amount: 25_000,
            reference: null,
            suggestedCategoryId: null,
            duplicateStatus: 'ledger_exact',
            duplicateNote: 'Kemungkinan sudah tercatat di dompet ini.',
            defaultIncluded: true,
            needsReview: false,
            transferCandidate: null,
          },
        ],
        summary: {
          readyCount: 0,
          duplicateCount: 1,
          reviewCount: 0,
          totalDebit: 25_000,
          totalCredit: 0,
          netChange: -25_000,
          projectedBalance: 975_000,
        },
      },
    });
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
    await screen.findByRole('heading', { name: 'Pratinjau impor' });
    expect(
      screen.getByText(/1 baris sama persis dengan catatan yang sudah ada/),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Lanjut pilih dompet/i }));
    expect(screen.getByRole('button', { name: /Tinjau & simpan/i })).toBeDisabled();
    expect(mocks.summarize).not.toHaveBeenCalled();
  });

  it('jaringan putus di tengah simpan memberi pesan dan tidak membiarkan layar menggantung', async () => {
    const user = userEvent.setup();
    mocks.commit.mockRejectedValueOnce(new TypeError('Failed to fetch'));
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
    await screen.findByRole('heading', { name: 'Pratinjau impor' });
    await user.click(screen.getByRole('button', { name: /Lanjut pilih dompet/i }));
    await user.click(screen.getByRole('button', { name: /Tinjau & simpan/i }));
    await screen.findByRole('heading', { name: 'Konfirmasi penyimpanan' });
    await user.click(screen.getByRole('button', { name: 'Simpan ke catatan' }));
    expect(await screen.findByText(/Koneksi terputus/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Simpan ke catatan' })).not.toBeDisabled();
  });

  it('menampilkan tanggal buka dan saldo awal baru sebelum Simpan, dan menahan Simpan bila saldo minus', async () => {
    const user = userEvent.setup();
    mocks.summarize.mockResolvedValueOnce({
      ok: true,
      value: {
        currentBalance: 1_000_000,
        selectedCount: 2,
        totalDebit: 25_000,
        totalCredit: 100_000,
        netChange: 75_000,
        projectedBalance: 1_075_000,
        plan: {
          openingStatus: 'adjust',
          openedOnBefore: '2026-05-01',
          openedOnAfter: '2026-04-10',
          openingBefore: 500_000,
          openingAfter: 350_000,
          badDateRow: null,
          lowRow: {
            rowNumber: 7,
            balance: -20_000,
            accountName: 'BCA Utama',
            occurredOn: '2026-05-13',
          },
          counterUnopened: null,
          collapsed: [{ rowNumber: 4, accountName: 'Tabungan Mandiri' }],
        },
      },
    });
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
    await screen.findByRole('heading', { name: 'Pratinjau impor' });
    await user.click(screen.getByRole('button', { name: /Lanjut pilih dompet/i }));
    await user.click(screen.getByRole('button', { name: /Tinjau & simpan/i }));
    await screen.findByRole('heading', { name: 'Konfirmasi penyimpanan' });
    expect(
      screen.getByText(/mundur dari .* ke .* dan saldo awal berubah dari/),
    ).toBeInTheDocument();
    expect(screen.getByText(/Baris 7 .* membuat saldo BCA Utama menjadi/)).toBeInTheDocument();
    expect(
      screen.getByText(/Baris 4: sisi lawan transfer di Tabungan Mandiri sudah tercatat/),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Simpan ke catatan' })).toBeDisabled();
  });

  it('memakai UUID acak, bukan UUID tetap, saat crypto.randomUUID tidak ada', async () => {
    const user = userEvent.setup();
    const orig = Object.getOwnPropertyDescriptor(globalThis.crypto, 'randomUUID') ?? {
      value: globalThis.crypto.randomUUID.bind(globalThis.crypto),
      configurable: true,
    };
    Object.defineProperty(globalThis.crypto, 'randomUUID', {
      value: undefined,
      configurable: true,
    });
    try {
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
      await screen.findByRole('heading', { name: 'Pratinjau impor' });
      await user.click(screen.getByRole('button', { name: /Lanjut pilih dompet/i }));
      await user.click(screen.getByRole('button', { name: /Tinjau & simpan/i }));
      await screen.findByRole('heading', { name: 'Konfirmasi penyimpanan' });
      await user.click(screen.getByRole('button', { name: 'Simpan ke catatan' }));
      await screen.findByRole('heading', { name: 'Impor berhasil disimpan' });
      const call = mocks.commit.mock.calls[0]?.[1] as { clientId: string };
      expect(call.clientId).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      );
      expect(call.clientId).not.toBe('00000000-0000-4000-8000-000000000000');
    } finally {
      Object.defineProperty(globalThis.crypto, 'randomUUID', orig);
    }
  });

  it('Batalkan impor di daftar riwayat minta konfirmasi dulu', async () => {
    const user = userEvent.setup();
    render(
      <ImporCsvClient
        ruang="pribadi"
        today="2026-12-31"
        backHref={'/pribadi/transaksi' as Route}
        accounts={ACCOUNTS}
        categories={CATEGORIES}
        initialBatches={[
          {
            batchId: '88888888-8888-4888-8888-888888888888',
            accountId: ACC_MAIN,
            accountName: 'BCA Utama',
            fileHash: 'c'.repeat(64),
            sourceFormat: 'synthetic',
            rowCount: 2,
            totalDebit: 25_000,
            totalCredit: 100_000,
            status: 'committed',
            createdAt: '2026-05-03T00:00:00Z',
            voidedAt: null,
            modifiedCount: 0,
          },
        ]}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Batalkan impor' }));
    expect(mocks.voidBatch).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Jangan batalkan' }));
    expect(mocks.voidBatch).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Batalkan impor' }));
    const dialog = screen.getByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Batalkan impor' }));
    await waitFor(() => {
      expect(mocks.voidBatch).toHaveBeenCalledWith('pribadi', {
        batchId: '88888888-8888-4888-8888-888888888888',
      });
    });
  });
});
