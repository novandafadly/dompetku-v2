import { randomUUID } from 'node:crypto';
import { todayWIB } from '@dompetku/domain';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { computeCsvHash, parseSyntheticCsv } from '@/features/impor-csv/parser';
import type { ParsedValidRow } from '@/features/impor-csv/types';
import {
  commitCsvImport,
  listCsvImports,
  previewCsvImport,
  summarizeCsvSelection,
  voidCsvImport,
} from '../csv-import';
import { exportLaporanCsv } from '../ekspor';
import { loadRuangShell } from '../read';
import { resolveSpace } from '../space';
import { loadTransaksi } from '../transaksi';
import { createAccount, createEntry, NotInSpaceError, updateEntry, type LedgerCtx } from '../write';
import { createLedgerHarness, resetLedger, seedPersonas, type LedgerHarness } from './harness';

const SKIP = !process.env.TEST_DATABASE_URL || !process.env.TEST_DATABASE_ADMIN_URL;
const TODAY = todayWIB();
const THIS_MONTH = TODAY.slice(0, 7);

describe.skipIf(SKIP)('Smart Import CSV (Issue #136) — integrasi Postgres', () => {
  let h: LedgerHarness;

  beforeAll(() => {
    h = createLedgerHarness();
  });

  afterAll(async () => {
    await h.close();
  });

  beforeEach(async () => {
    await resetLedger(h);
  });

  async function setupUserSpace() {
    const p = await seedPersonas(h, { farida: 'bergabung' });
    if (!p.f) throw new Error('persona Farida tidak terbentuk');
    const nPribadi = await resolveSpace(h.pools, p.n.id, 'pribadi');
    const nBersama = await resolveSpace(h.pools, p.n.id, 'bersama');
    const fPribadi = await resolveSpace(h.pools, p.f.id, 'pribadi');
    const fBersama = await resolveSpace(h.pools, p.f.id, 'bersama');

    const ctxN: LedgerCtx = { pools: h.pools, userId: p.n.id, spaceId: nPribadi.spaceId };
    const ctxNBersama: LedgerCtx = { pools: h.pools, userId: p.n.id, spaceId: nBersama.spaceId };
    const ctxF: LedgerCtx = { pools: h.pools, userId: p.f.id, spaceId: fPribadi.spaceId };
    const ctxFBersama: LedgerCtx = { pools: h.pools, userId: p.f.id, spaceId: fBersama.spaceId };

    // Buat dompet operasional dengan saldo awal Rp1.000.000 + dompet tabungan Rp500.000.
    const wMain = await createAccount(ctxN, {
      clientId: randomUUID(),
      name: 'BCA Utama',
      pocket: 'operasional',
      walletType: 'bank',
      openingBalance: 1_000_000,
    });
    const wSave = await createAccount(ctxN, {
      clientId: randomUUID(),
      name: 'Tabungan Mandiri',
      pocket: 'tabungan',
      walletType: 'bank',
      openingBalance: 500_000,
    });

    const shell = await loadRuangShell(ctxN);
    const expCat = shell.categories.find((c) => c.type === 'expense');
    const incCat = shell.categories.find((c) => c.type === 'income');
    if (!expCat || !incCat) throw new Error('kategori bawaan tidak ditemukan');

    return {
      p,
      ctxN,
      ctxNBersama,
      ctxF,
      ctxFBersama,
      wMainId: wMain.accountId,
      wSaveId: wSave.accountId,
      expCatId: expCat.id,
      incCatId: incCat.id,
    };
  }

  async function balanceOf(ctx: LedgerCtx, accountId: string): Promise<number> {
    const shell = await loadRuangShell(ctx);
    const acc = shell.accounts.find((a) => a.id === accountId);
    if (!acc) throw new Error('dompet tidak ditemukan');
    return acc.balance;
  }

  it('uji wajib saldo Rp1.000.000 − Rp25.000 + Rp100.000 = Rp1.075.000, coba ulang stabil, blokir duplikat berkas, batal → Rp1.000.000, impor ulang butuh konfirmasi', async () => {
    const s = await setupUserSpace();
    expect(await balanceOf(s.ctxN, s.wMainId)).toBe(1_000_000);

    const csv = [
      'tanggal,keterangan,debit,kredit',
      `${TODAY},Kopi Kenangan Fiktif,25.000,`,
      `${TODAY},Bonus Proyek Fiktif,,100.000`,
    ].join('\n');
    const parsed = parseSyntheticCsv(csv, { maxDate: TODAY });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const valid = parsed.rows.filter((r): r is ParsedValidRow => r.status === 'valid');
    const hash = await computeCsvHash(csv);

    // 1. Pratinjau baca-saja: proyeksi Rp1.075.000 tetapi saldo ledger tetap Rp1.000.000.
    const prev = await previewCsvImport(s.ctxN, {
      accountId: s.wMainId,
      fileHash: hash,
      sourceFormat: 'synthetic',
      rows: valid,
    });
    expect(prev.currentBalance).toBe(1_000_000);
    expect(prev.summary.totalDebit).toBe(25_000);
    expect(prev.summary.totalCredit).toBe(100_000);
    expect(prev.summary.netChange).toBe(75_000);
    expect(prev.summary.projectedBalance).toBe(1_075_000);
    expect(await balanceOf(s.ctxN, s.wMainId)).toBe(1_000_000);

    // Ringkasan pilihan akhir di SQL juga tepat.
    const selSum = await summarizeCsvSelection(s.ctxN, {
      accountId: s.wMainId,
      items: [
        { rowNumber: 2, kind: 'expense', occurredOn: TODAY, amount: 25_000 },
        { rowNumber: 3, kind: 'income', occurredOn: TODAY, amount: 100_000 },
      ],
    });
    expect(selSum.projectedBalance).toBe(1_075_000);

    // 2. Konfirmasi simpan pertama.
    const clientId = randomUUID();
    const items = [
      {
        rowNumber: 2,
        kind: 'expense' as const,
        occurredOn: TODAY,
        amount: 25_000,
        description: 'Kopi Kenangan Fiktif',
        categoryId: s.expCatId,
      },
      {
        rowNumber: 3,
        kind: 'income' as const,
        occurredOn: TODAY,
        amount: 100_000,
        description: 'Bonus Proyek Fiktif',
        categoryId: s.incCatId,
      },
    ];
    const c1 = await commitCsvImport(s.ctxN, {
      clientId,
      accountId: s.wMainId,
      fileHash: hash,
      sourceFormat: 'synthetic',
      items,
    });
    expect(c1).toMatchObject({
      status: 'committed',
      createdCount: 2,
      totalDebit: 25_000,
      totalCredit: 100_000,
      replayed: false,
    });
    expect(await balanceOf(s.ctxN, s.wMainId)).toBe(1_075_000);

    // 3. Coba ulang dengan clientId yang sama (koneksi putus) → replay idempoten, saldo tetap Rp1.075.000.
    const cRetry = await commitCsvImport(s.ctxN, {
      clientId,
      accountId: s.wMainId,
      fileHash: hash,
      sourceFormat: 'synthetic',
      items,
    });
    expect(cRetry.batchId).toBe(c1.batchId);
    expect(cRetry.replayed).toBe(true);
    expect(await balanceOf(s.ctxN, s.wMainId)).toBe(1_075_000);

    // 4. Impor ulang berkas identik dengan clientId baru → ditolak import_file_duplicate, saldo tetap Rp1.075.000.
    await expect(
      commitCsvImport(s.ctxN, {
        clientId: randomUUID(),
        accountId: s.wMainId,
        fileHash: hash,
        sourceFormat: 'synthetic',
        items,
      }),
    ).rejects.toMatchObject({ code: 'DK409', message: 'import_file_duplicate' });
    expect(await balanceOf(s.ctxN, s.wMainId)).toBe(1_075_000);

    // 5. Verifikasi Transaksi/Laporan dan Ekspor CSV memuat transaksi impor.
    const tx = await loadTransaksi(s.ctxN, THIS_MONTH);
    expect(tx.summary.pengeluaran).toBe(25_000);
    expect(tx.summary.pemasukan).toBe(100_000);

    const exported = await exportLaporanCsv(
      { ...s.ctxN, kind: 'personal' },
      { label: THIS_MONTH, basis: 'kalender' },
    );
    expect(exported.rows.some((r) => r.note === 'Kopi Kenangan Fiktif')).toBe(true);
    expect(exported.rows.some((r) => r.note === 'Bonus Proyek Fiktif')).toBe(true);

    // 6. Round-trip Ekspor Sakuvo 11 kolom → parser mengenali otomatis, menahan opening_balance,
    //    dan pratinjau menandai entri yang sudah ada sebagai kemungkinan duplikat (defaultIncluded: false).
    const reparsed = parseSyntheticCsv(exported.csv, { maxDate: TODAY });
    expect(reparsed.ok).toBe(true);
    if (reparsed.ok) {
      expect(reparsed.sourceFormat).toBe('sakuvo_export');
      expect(reparsed.heldCount).toBeGreaterThanOrEqual(1); // opening_balance ditahan
      const validRe = reparsed.rows.filter((r): r is ParsedValidRow => r.status === 'valid');
      const rePrev = await previewCsvImport(s.ctxN, {
        accountId: s.wMainId,
        fileHash: await computeCsvHash(exported.csv),
        sourceFormat: 'sakuvo_export',
        rows: validRe,
      });
      expect(
        rePrev.rows.every((r) => r.duplicateStatus === 'ledger_exact' && !r.defaultIncluded),
      ).toBe(true);
    }

    // 7. Batalkan seluruh impor → saldo kembali Rp1.000.000.
    const voided = await voidCsvImport(s.ctxN, { batchId: c1.batchId });
    expect(voided).toMatchObject({
      batchId: c1.batchId,
      status: 'voided',
      voidedCount: 2,
      alreadyVoided: false,
    });
    expect(await balanceOf(s.ctxN, s.wMainId)).toBe(1_000_000);

    // 8. Impor ulang setelah batal: butuh allowReimportVoided = true (Keputusan #6).
    await expect(
      commitCsvImport(s.ctxN, {
        clientId: randomUUID(),
        accountId: s.wMainId,
        fileHash: hash,
        sourceFormat: 'synthetic',
        items,
      }),
    ).rejects.toMatchObject({ code: 'DK409', message: 'import_previously_voided' });

    const cReimport = await commitCsvImport(s.ctxN, {
      clientId: randomUUID(),
      accountId: s.wMainId,
      fileHash: hash,
      sourceFormat: 'synthetic',
      allowReimportVoided: true,
      items,
    });
    expect(cReimport.createdCount).toBe(2);
    expect(await balanceOf(s.ctxN, s.wMainId)).toBe(1_075_000);
  });

  it('dua permintaan simpan bersamaan menghasilkan tepat satu impor dan tanpa entri ganda', async () => {
    const s = await setupUserSpace();
    const hash = await computeCsvHash(`tanggal,keterangan,debit,kredit\n${TODAY},Makan,30000,`);
    const items = [
      {
        rowNumber: 2,
        kind: 'expense' as const,
        occurredOn: TODAY,
        amount: 30_000,
        description: 'Makan',
        categoryId: s.expCatId,
      },
    ];

    // Skenario A: dua klik ganda bersamaan dengan clientId yang sama → keduanya sukses (1 created, 1 replayed).
    const sameCid = randomUUID();
    const [r1, r2] = await Promise.all([
      commitCsvImport(s.ctxN, {
        clientId: sameCid,
        accountId: s.wMainId,
        fileHash: hash,
        sourceFormat: 'synthetic',
        items,
      }),
      commitCsvImport(s.ctxN, {
        clientId: sameCid,
        accountId: s.wMainId,
        fileHash: hash,
        sourceFormat: 'synthetic',
        items,
      }),
    ]);
    expect(r1.batchId).toBe(r2.batchId);
    expect([r1.replayed, r2.replayed].sort()).toEqual([false, true]);
    expect(await balanceOf(s.ctxN, s.wMainId)).toBe(970_000);

    // Skenario B: dua tab bersamaan dengan berkas identik baru & clientId berbeda → tepat 1 lolos, 1 DK409.
    const hash2 = await computeCsvHash(`tanggal,keterangan,debit,kredit\n${TODAY},Bensin,50000,`);
    const items2 = [
      {
        rowNumber: 2,
        kind: 'expense' as const,
        occurredOn: TODAY,
        amount: 50_000,
        description: 'Bensin',
        categoryId: s.expCatId,
      },
    ];
    const settled = await Promise.allSettled([
      commitCsvImport(s.ctxN, {
        clientId: randomUUID(),
        accountId: s.wMainId,
        fileHash: hash2,
        sourceFormat: 'synthetic',
        items: items2,
      }),
      commitCsvImport(s.ctxN, {
        clientId: randomUUID(),
        accountId: s.wMainId,
        fileHash: hash2,
        sourceFormat: 'synthetic',
        items: items2,
      }),
    ]);
    expect(settled.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect(settled.filter((x) => x.status === 'rejected')).toHaveLength(1);
    expect(await balanceOf(s.ctxN, s.wMainId)).toBe(920_000);
  });

  it('kegagalan di tengah impor membatalkan seluruh kelompok secara atomik', async () => {
    const s = await setupUserSpace();
    const hash = await computeCsvHash('atomik-fail-test');
    await expect(
      commitCsvImport(s.ctxN, {
        clientId: randomUUID(),
        accountId: s.wMainId,
        fileHash: hash,
        sourceFormat: 'synthetic',
        items: [
          {
            rowNumber: 2,
            kind: 'expense',
            occurredOn: TODAY,
            amount: 20_000,
            description: 'Baris 1 valid',
            categoryId: s.expCatId,
          },
          {
            rowNumber: 3,
            kind: 'expense',
            occurredOn: TODAY,
            amount: 30_000,
            description: 'Baris 2 kategori tidak ada',
            categoryId: randomUUID(), // gagal DK404 category_not_found
          },
        ],
      }),
    ).rejects.toMatchObject({ code: 'DK404' });

    expect(await balanceOf(s.ctxN, s.wMainId)).toBe(1_000_000);
    expect(await listCsvImports(s.ctxN)).toHaveLength(0);
  });

  it('dua pembelian sah bernominal sama tetap lolos, transfer antar-dompet tercatat via api.create_transfer, dan entri diedit memblokir batal massal', async () => {
    const s = await setupUserSpace();

    // 1. Pratinjau dua pembelian identik + kandidat transfer ke Tabungan Mandiri.
    const prev = await previewCsvImport(s.ctxN, {
      accountId: s.wMainId,
      fileHash: await computeCsvHash('dua-kopi-plus-transfer'),
      sourceFormat: 'synthetic',
      rows: [
        {
          rowNumber: 2,
          occurredOn: TODAY,
          description: 'Kopi Susu',
          kind: 'expense',
          amount: 25_000,
        },
        {
          rowNumber: 3,
          occurredOn: TODAY,
          description: 'Kopi Susu',
          kind: 'expense',
          amount: 25_000,
        },
        {
          rowNumber: 4,
          occurredOn: TODAY,
          description: 'Transfer ke Tabungan Mandiri',
          kind: 'expense',
          amount: 200_000,
        },
      ],
    });
    expect(prev.rows[0]).toMatchObject({
      duplicateStatus: 'batch_duplicate',
      defaultIncluded: true,
      needsReview: true,
    });
    expect(prev.rows[1]).toMatchObject({
      duplicateStatus: 'batch_duplicate',
      defaultIncluded: true,
      needsReview: true,
    });
    expect(prev.rows[2]?.transferCandidate).toMatchObject({
      matchedWalletId: s.wSaveId,
      matchedWalletName: 'Tabungan Mandiri',
    });

    // 2. Simpan dua pembelian + satu transfer antar-dompet.
    const committed = await commitCsvImport(s.ctxN, {
      clientId: randomUUID(),
      accountId: s.wMainId,
      fileHash: prev.fileHash,
      sourceFormat: 'synthetic',
      items: [
        {
          rowNumber: 2,
          kind: 'expense',
          occurredOn: TODAY,
          amount: 25_000,
          description: 'Kopi Susu',
          categoryId: s.expCatId,
        },
        {
          rowNumber: 3,
          kind: 'expense',
          occurredOn: TODAY,
          amount: 25_000,
          description: 'Kopi Susu',
          categoryId: s.expCatId,
        },
        {
          rowNumber: 4,
          kind: 'transfer',
          occurredOn: TODAY,
          amount: 200_000,
          description: 'Transfer ke Tabungan Mandiri',
          counterAccountId: s.wSaveId,
          direction: 'out',
        },
      ],
    });
    expect(committed.createdCount).toBe(3);
    expect(await balanceOf(s.ctxN, s.wMainId)).toBe(750_000); // 1.000.000 - 50.000 - 200.000
    expect(await balanceOf(s.ctxN, s.wSaveId)).toBe(700_000); // 500.000 + 200.000

    // Laporan pengeluaran hanya menghitung Rp50.000 (bukan transfer Rp200.000).
    const tx = await loadTransaksi(s.ctxN, THIS_MONTH);
    expect(tx.summary.pengeluaran).toBe(50_000);

    // 3. Edit salah satu entri hasil impor → pembatalan massal diblokir (Keputusan #5).
    const kopiEntry = tx.entries.find((e) => e.description === 'Kopi Susu');
    if (!kopiEntry) throw new Error('entri Kopi Susu tidak ditemukan');
    await updateEntry(s.ctxN, {
      clientId: randomUUID(),
      entryId: kopiEntry.id,
      expectedVersion: kopiEntry.version,
      accountId: s.wMainId,
      amount: 27_000,
      categoryId: s.expCatId,
      occurredOn: TODAY,
      description: 'Kopi Susu Diubah',
      reimbursable: false,
      tripId: null,
    });

    const batches = await listCsvImports(s.ctxN);
    expect(batches[0]?.modifiedCount).toBe(1);
    await expect(voidCsvImport(s.ctxN, { batchId: committed.batchId })).rejects.toMatchObject({
      code: 'DK409',
      message: 'import_batch_modified',
    });
  });

  it('isolasi ruang & privasi log: pasangan tidak bisa mengakses ruang Pribadi dan isi mutasi tidak pernah masuk log', async () => {
    const s = await setupUserSpace();
    const secretDesc = 'RAHASIA_MUTASI_998877';
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    try {
      const hash = await computeCsvHash(
        `tanggal,keterangan,debit,kredit\n${TODAY},${secretDesc},15000,`,
      );
      // Farida tidak bisa pratinjau dompet Pribadi Novanda.
      await expect(
        previewCsvImport(s.ctxF, {
          accountId: s.wMainId,
          fileHash: hash,
          sourceFormat: 'synthetic',
          rows: [
            {
              rowNumber: 2,
              occurredOn: TODAY,
              description: secretDesc,
              kind: 'expense',
              amount: 15_000,
            },
          ],
        }),
      ).rejects.toBeInstanceOf(NotInSpaceError);

      // Novanda di ruang Bersama tidak bisa memakai dompet Pribadi.
      await expect(
        previewCsvImport(s.ctxNBersama, {
          accountId: s.wMainId,
          fileHash: hash,
          sourceFormat: 'synthetic',
          rows: [
            {
              rowNumber: 2,
              occurredOn: TODAY,
              description: secretDesc,
              kind: 'expense',
              amount: 15_000,
            },
          ],
        }),
      ).rejects.toBeInstanceOf(NotInSpaceError);

      // Commit di Pribadi Novanda, lalu pastikan Farida & konteks Bersama tidak bisa membatalkannya.
      const committed = await commitCsvImport(s.ctxN, {
        clientId: randomUUID(),
        accountId: s.wMainId,
        fileHash: hash,
        sourceFormat: 'synthetic',
        items: [
          {
            rowNumber: 2,
            kind: 'expense',
            occurredOn: TODAY,
            amount: 15_000,
            description: secretDesc,
            categoryId: s.expCatId,
          },
        ],
      });
      await expect(voidCsvImport(s.ctxF, { batchId: committed.batchId })).rejects.toBeInstanceOf(
        NotInSpaceError,
      );
      await expect(
        voidCsvImport(s.ctxNBersama, { batchId: committed.batchId }),
      ).rejects.toBeInstanceOf(NotInSpaceError);
      expect(await listCsvImports(s.ctxF)).toHaveLength(0);

      // Juga uji pencatatan entri existing terdeteksi sebagai duplikat Lapisan 2 tanpa membocorkan log.
      await createEntry(s.ctxN, {
        clientId: randomUUID(),
        accountId: s.wMainId,
        kind: 'expense',
        amount: 40_000,
        categoryId: s.expCatId,
        occurredOn: TODAY,
        description: 'Makan Malam Existing',
      });
      const prev2 = await previewCsvImport(s.ctxN, {
        accountId: s.wMainId,
        fileHash: await computeCsvHash('cek-duplikat-l2'),
        sourceFormat: 'synthetic',
        rows: [
          {
            rowNumber: 2,
            occurredOn: TODAY,
            description: 'Makan Malam Existing',
            kind: 'expense',
            amount: 40_000,
          },
        ],
      });
      expect(prev2.rows[0]?.duplicateStatus).toBe('ledger_exact');
      expect(prev2.rows[0]?.defaultIncluded).toBe(false);

      const allLogged = [
        ...logSpy.mock.calls,
        ...infoSpy.mock.calls,
        ...warnSpy.mock.calls,
        ...errSpy.mock.calls,
      ]
        .flat()
        .map(String)
        .join(' ');
      expect(allLogged).not.toContain(secretDesc);
      expect(allLogged).not.toContain('15000');
      expect(allLogged).not.toContain('Makan Malam Existing');
    } finally {
      logSpy.mockRestore();
      infoSpy.mockRestore();
      warnSpy.mockRestore();
      errSpy.mockRestore();
    }
  });
  function daysAgo(n: number): string {
    const d = new Date(`${TODAY}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - n);
    return d.toISOString().slice(0, 10);
  }

  it('riwayat sebelum tanggal buka ikut masuk: tanggal buka mundur, saldo awal dihitung mundur di SQL, saldo sekarang tetap, batal mengembalikan keduanya', async () => {
    const s = await setupUserSpace();
    const old1 = daysAgo(20);
    const old2 = daysAgo(10);
    const items = [
      {
        rowNumber: 2,
        kind: 'income' as const,
        occurredOn: old1,
        amount: 200_000,
        description: 'Gaji lama',
        categoryId: s.incCatId,
      },
      {
        rowNumber: 3,
        kind: 'expense' as const,
        occurredOn: old2,
        amount: 50_000,
        description: 'Belanja lama',
        categoryId: s.expCatId,
      },
      {
        rowNumber: 4,
        kind: 'expense' as const,
        occurredOn: TODAY,
        amount: 30_000,
        description: 'Kopi hari ini',
        categoryId: s.expCatId,
      },
    ];
    const summary = await summarizeCsvSelection(s.ctxN, {
      accountId: s.wMainId,
      items: items.map((i) => ({
        rowNumber: i.rowNumber,
        kind: i.kind,
        occurredOn: i.occurredOn,
        amount: i.amount,
      })),
    });
    // Proyeksi memakai titik awal dari SQL: baris sebelum tanggal buka lama tidak mengubah saldo sekarang.
    expect(summary.projectedBalance).toBe(970_000);
    const prev = await previewCsvImport(s.ctxN, {
      accountId: s.wMainId,
      fileHash: await computeCsvHash('riwayat-lama'),
      sourceFormat: 'synthetic',
      rows: items.map((i) => ({
        rowNumber: i.rowNumber,
        occurredOn: i.occurredOn,
        description: i.description,
        kind: i.kind,
        amount: i.amount,
      })),
    });
    expect(prev.summary.projectedBalance).toBe(970_000);
    expect(summary.plan).toMatchObject({
      openingStatus: 'adjust',
      openedOnBefore: TODAY,
      openedOnAfter: old1,
      openingBefore: 1_000_000,
      openingAfter: 850_000,
    });
    const c = await commitCsvImport(s.ctxN, {
      clientId: randomUUID(),
      accountId: s.wMainId,
      fileHash: await computeCsvHash('riwayat-lama'),
      sourceFormat: 'synthetic',
      items,
    });
    expect(c.openedOnAfter).toBe(old1);
    // Baris lama tidak mengubah saldo sekarang; hanya baris sejak tanggal buka lama (hari ini).
    expect(await balanceOf(s.ctxN, s.wMainId)).toBe(970_000);
    // Proyeksi sebelum Simpan = saldo nyata sesudah commit, untuk kedua ringkasan.
    expect(summary.projectedBalance).toBe(await balanceOf(s.ctxN, s.wMainId));
    expect(prev.summary.projectedBalance).toBe(await balanceOf(s.ctxN, s.wMainId));

    await voidCsvImport(s.ctxN, { batchId: c.batchId });
    expect(await balanceOf(s.ctxN, s.wMainId)).toBe(1_000_000);
    const shell = await loadRuangShell(s.ctxN);
    expect(shell.accounts.find((a) => a.id === s.wMainId)?.openedOn).toBe(TODAY);
  });

  it('saldo awal yang akan minus dan baris yang membuat saldo minus ditolak sebelum menulis, dengan barisnya disebut', async () => {
    const s = await setupUserSpace();
    const minus = {
      rowNumber: 2,
      kind: 'income' as const,
      occurredOn: daysAgo(5),
      amount: 2_000_000,
      description: 'Terlalu besar',
      categoryId: s.incCatId,
    };
    const plan = await summarizeCsvSelection(s.ctxN, {
      accountId: s.wMainId,
      items: [{ rowNumber: 2, kind: 'income', occurredOn: minus.occurredOn, amount: 2_000_000 }],
    });
    expect(plan.plan.openingStatus).toBe('negative');
    await expect(
      commitCsvImport(s.ctxN, {
        clientId: randomUUID(),
        accountId: s.wMainId,
        fileHash: await computeCsvHash('minus-1'),
        sourceFormat: 'synthetic',
        items: [minus],
      }),
    ).rejects.toMatchObject({ code: 'DK422', message: 'import_opening_negative' });

    const two = [
      { rowNumber: 2, kind: 'expense' as const, occurredOn: TODAY, amount: 900_000 },
      { rowNumber: 5, kind: 'expense' as const, occurredOn: TODAY, amount: 900_000 },
    ];
    const sum2 = await summarizeCsvSelection(s.ctxN, { accountId: s.wMainId, items: two });
    expect(sum2.plan.lowRow).toMatchObject({ rowNumber: 5, balance: -800_000 });
    expect(await balanceOf(s.ctxN, s.wMainId)).toBe(1_000_000);
  });

  it('transfer yang sisi lawannya sudah tercatat tidak digandakan: lawan tetap Rp550.000', async () => {
    const s = await setupUserSpace();
    await createEntry(s.ctxN, {
      clientId: randomUUID(),
      accountId: s.wSaveId,
      kind: 'income',
      amount: 50_000,
      categoryId: s.incCatId,
      occurredOn: TODAY,
      description: 'Terima dari BCA',
    });
    expect(await balanceOf(s.ctxN, s.wSaveId)).toBe(550_000);
    const row = {
      rowNumber: 2,
      kind: 'transfer' as const,
      occurredOn: TODAY,
      amount: 50_000,
      description: 'Pindah ke Tabungan',
      categoryId: null,
      counterAccountId: s.wSaveId,
      direction: 'out' as const,
    };
    const plan = await summarizeCsvSelection(s.ctxN, {
      accountId: s.wMainId,
      items: [
        {
          rowNumber: 2,
          kind: 'transfer',
          occurredOn: TODAY,
          amount: 50_000,
          counterAccountId: s.wSaveId,
          direction: 'out',
        },
      ],
    });
    expect(plan.plan.collapsed).toEqual([{ rowNumber: 2, accountName: 'Tabungan Mandiri' }]);
    await commitCsvImport(s.ctxN, {
      clientId: randomUUID(),
      accountId: s.wMainId,
      fileHash: await computeCsvHash('transfer-sudah-ada'),
      sourceFormat: 'synthetic',
      items: [row],
    });
    expect(await balanceOf(s.ctxN, s.wSaveId)).toBe(550_000);
    expect(await balanceOf(s.ctxN, s.wMainId)).toBe(950_000);
  });

  it('batal ditolak dengan alasan bila catatan lain sudah bergantung pada tanggal buka baru', async () => {
    const s = await setupUserSpace();
    const old = daysAgo(15);
    const c = await commitCsvImport(s.ctxN, {
      clientId: randomUUID(),
      accountId: s.wMainId,
      fileHash: await computeCsvHash('tanggal-buka-bergantung'),
      sourceFormat: 'synthetic',
      items: [
        {
          rowNumber: 2,
          kind: 'income',
          occurredOn: old,
          amount: 10_000,
          description: 'Lama',
          categoryId: s.incCatId,
        },
      ],
    });
    await createEntry(s.ctxN, {
      clientId: randomUUID(),
      accountId: s.wMainId,
      kind: 'expense',
      amount: 1_000,
      categoryId: s.expCatId,
      occurredOn: daysAgo(12),
      description: 'Catatan lain',
    });
    await expect(voidCsvImport(s.ctxN, { batchId: c.batchId })).rejects.toMatchObject({
      code: 'DK409',
      message: 'import_opening_in_use',
    });
  });
});
