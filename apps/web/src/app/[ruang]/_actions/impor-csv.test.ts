import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const mocks = vi.hoisted(() => ({
  actionContext: vi.fn<(...a: unknown[]) => Promise<unknown>>(),
  previewCsvImport: vi.fn<(...a: unknown[]) => Promise<unknown>>(),
  summarizeCsvSelection: vi.fn<(...a: unknown[]) => Promise<unknown>>(),
  commitCsvImport: vi.fn<(...a: unknown[]) => Promise<unknown>>(),
  voidCsvImport: vi.fn<(...a: unknown[]) => Promise<unknown>>(),
  listCsvImports: vi.fn<(...a: unknown[]) => Promise<unknown>>(),
  refresh: vi.fn(),
}));

vi.mock('next/cache', () => ({ refresh: mocks.refresh }));
vi.mock('@/server/ledger/csv-import', () => ({
  previewCsvImport: (...a: unknown[]) => mocks.previewCsvImport(...a),
  summarizeCsvSelection: (...a: unknown[]) => mocks.summarizeCsvSelection(...a),
  commitCsvImport: (...a: unknown[]) => mocks.commitCsvImport(...a),
  voidCsvImport: (...a: unknown[]) => mocks.voidCsvImport(...a),
  listCsvImports: (...a: unknown[]) => mocks.listCsvImports(...a),
}));
vi.mock('./context', async () => {
  const actual = await vi.importActual<typeof import('./context')>('./context');
  return {
    ...actual,
    actionContext: (...a: unknown[]) => mocks.actionContext(...a),
  };
});

import { PrototypeActionError } from './context';
import {
  commitCsvImportAction,
  listCsvImportsAction,
  previewCsvImportAction,
  summarizeCsvSelectionAction,
  voidCsvImportAction,
} from './impor-csv';

const UUID_1 = '11111111-1111-4111-8111-111111111111';
const UUID_2 = '22222222-2222-4222-8222-222222222222';
const HASH_A = 'a'.repeat(64);

beforeEach(() => {
  mocks.actionContext.mockReset();
  mocks.previewCsvImport.mockReset();
  mocks.summarizeCsvSelection.mockReset();
  mocks.commitCsvImport.mockReset();
  mocks.voidCsvImport.mockReset();
  mocks.listCsvImports.mockReset();
  mocks.refresh.mockReset();

  mocks.actionContext.mockResolvedValue({
    ruang: 'pribadi',
    userId: 'u1',
    spaceId: 's1',
    kind: 'personal',
    pools: {},
  });
});

describe('Server Actions Smart Import CSV (#136)', () => {
  it('previewCsvImportAction meneruskan input valid ke previewCsvImport tanpa refresh', async () => {
    const fakePreview = { accountId: UUID_1, rows: [], summary: {} };
    mocks.previewCsvImport.mockResolvedValue(fakePreview);

    const res = await previewCsvImportAction('pribadi', {
      accountId: UUID_1,
      fileHash: HASH_A,
      sourceFormat: 'synthetic',
      rows: [
        {
          rowNumber: 2,
          occurredOn: '2026-05-01',
          description: 'Kopi Pagi',
          kind: 'expense',
          amount: 25_000,
        },
      ],
    });
    expect(res).toEqual({ ok: true, value: fakePreview });
    expect(mocks.previewCsvImport).toHaveBeenCalledTimes(1);
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it('menolak input tidak valid (hash/uuid salah) sebelum menyentuh DB', async () => {
    const res = await previewCsvImportAction('pribadi', {
      accountId: 'bukan-uuid',
      fileHash: 'pendek',
      sourceFormat: 'synthetic',
      rows: [],
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe('invalid');
    expect(mocks.previewCsvImport).not.toHaveBeenCalled();
  });

  it('commitCsvImportAction memanggil refresh saat sukses dan memetakan DK409 import_file_duplicate', async () => {
    mocks.commitCsvImport.mockResolvedValue({
      batchId: UUID_2,
      status: 'committed',
      createdCount: 1,
      totalDebit: 25_000,
      totalCredit: 0,
      replayed: false,
    });
    const okRes = await commitCsvImportAction('pribadi', {
      clientId: UUID_1,
      accountId: UUID_2,
      fileHash: HASH_A,
      sourceFormat: 'synthetic',
      items: [
        {
          rowNumber: 2,
          kind: 'expense',
          occurredOn: '2026-05-01',
          amount: 25_000,
          description: 'Kopi Pagi',
          categoryId: null,
        },
      ],
    });
    expect(okRes.ok).toBe(true);
    expect(mocks.refresh).toHaveBeenCalledTimes(1);

    mocks.commitCsvImport.mockRejectedValueOnce(
      Object.assign(new Error('import_file_duplicate'), { code: 'DK409' }),
    );
    const dupRes = await commitCsvImportAction('pribadi', {
      clientId: UUID_1,
      accountId: UUID_2,
      fileHash: HASH_A,
      sourceFormat: 'synthetic',
      items: [
        {
          rowNumber: 2,
          kind: 'expense',
          occurredOn: '2026-05-01',
          amount: 25_000,
          description: 'Kopi Pagi',
          categoryId: null,
        },
      ],
    });
    expect(dupRes).toEqual({ ok: false, error: { code: 'import_file_duplicate' } });
  });

  it('memetakan penolakan impor yang menyebut baris dan batal-tolak saldo awal', async () => {
    for (const [code, message, expected] of [
      ['DK409', 'import_opening_in_use', 'import_opening_in_use'],
      ['DK422', 'import_opening_negative', 'import_opening_negative'],
      ['DK422', 'import_balance_negative', 'import_balance_negative'],
      ['DK422', 'import_counter_not_open', 'import_counter_not_open'],
      ['DK422', 'import_date_invalid', 'import_date_invalid'],
    ] as const) {
      mocks.voidCsvImport.mockRejectedValueOnce(Object.assign(new Error(message), { code }));
      const res = await voidCsvImportAction('pribadi', { batchId: UUID_1 });
      expect(res).toEqual({ ok: false, error: { code: expected } });
    }
  });

  it('voidCsvImportAction memetakan DK409 import_batch_modified dan meneruskan PrototypeActionError', async () => {
    mocks.voidCsvImport.mockRejectedValueOnce(
      Object.assign(new Error('import_batch_modified'), { code: 'DK409' }),
    );
    const res = await voidCsvImportAction('pribadi', { batchId: UUID_1 });
    expect(res).toEqual({ ok: false, error: { code: 'import_batch_modified' } });

    mocks.actionContext.mockRejectedValueOnce(new PrototypeActionError());
    await expect(listCsvImportsAction('pribadi')).rejects.toThrow('prototipe');
  });

  it('summarizeCsvSelectionAction berjalan baca-saja tanpa refresh', async () => {
    mocks.summarizeCsvSelection.mockResolvedValue({
      currentBalance: 1_000_000,
      selectedCount: 2,
      totalDebit: 25_000,
      totalCredit: 100_000,
      netChange: 75_000,
      projectedBalance: 1_075_000,
    });
    const res = await summarizeCsvSelectionAction('pribadi', {
      accountId: UUID_1,
      items: [
        { rowNumber: 2, kind: 'expense', occurredOn: '2026-05-10', amount: 25_000 },
        { rowNumber: 3, kind: 'income', occurredOn: '2026-05-11', amount: 100_000 },
      ],
    });
    expect(res.ok).toBe(true);
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
});
