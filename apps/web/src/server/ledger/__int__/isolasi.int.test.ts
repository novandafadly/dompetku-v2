import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { consumeAiQuota, getAiQuota } from '@/server/ai/quota';
import { exportLaporanCsv, exportLaporanPdf } from '../ekspor';
import { loadDetail } from '../detail';
import { loadDompetDaftar } from '../dompet';
import { resolveSpace } from '../space';
import { getUserSettings, updateUserSettings } from '../settings';
import { addEntryAttachment, deleteEntryAttachment, getDecryptedAttachment } from '../struk';
import { parseReceiptEncryptionKey } from '../struk-crypto';
import { loadTransaksi } from '../transaksi';
import {
  createAccount,
  createCategory,
  createEntry,
  markNoSpendDay,
  updateEntry,
  voidEntry,
  type LedgerCtx,
} from '../write';
import { createLedgerHarness, resetLedger, seedPersonas, spaceIdOf, type Persona } from './harness';

/**
 * Uji isolasi data lintas akun lewat lapisan server (pelengkap pgTAP `56_isolasi_lintas_akun`, yang
 * menyapu tabel dan fungsi di level SQL). Di sini dibuktikan bahwa kode aplikasi (loader, aksi tulis,
 * ekspor CSV/PDF, struk terenkripsi, pengaturan, kuota AI) tidak membuka data akun lain:
 * - Luar (akun terdaftar tanpa ruang) tidak bisa meresolusi ruang apa pun;
 * - ctx yang DIPALSUKAN (userId F + spaceId Pribadi N, skenario ID ruang diganti penyerang) ditolak
 *   di semua pembaca/penulis, dan DB tidak berubah;
 * - id entri/lampiran milik N dipakai dari ruang F = tidak ditemukan;
 * - ekspor F tidak memuat satu pun catatan N; pengaturan dan kuota AI per user.
 * Anggota Bersama memang melihat data Bersama itu (kontrol positif).
 */

const h = createLedgerHarness();
const parsedKey = parseReceiptEncryptionKey('33'.repeat(32));
if (!parsedKey) throw new Error('kunci uji null');
const KEY: Buffer = parsedKey;
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

afterAll(async () => {
  await h.close();
});

type Ctx = LedgerCtx & { kind: 'personal' | 'shared' };
async function ctxOf(p: Persona, ruang: 'pribadi' | 'bersama'): Promise<Ctx> {
  const { spaceId, kind } = await resolveSpace(h.pools, p.id, ruang);
  return { pools: h.pools, userId: p.id, spaceId, kind };
}

describe('isolasi data lintas akun (lapisan server)', () => {
  let n: Persona;
  let f: Persona;
  let luar: Persona;
  let nPribadi: Ctx;
  let nBersama: Ctx;
  let fPribadi: Ctx;
  let fBersama: Ctx;
  let nAcc: string;
  let nCat: string;
  let nEntry: string;
  let bEntry: string;
  let nAtt: string;

  beforeEach(async () => {
    await resetLedger(h);
    const ps = await seedPersonas(h, { farida: 'bergabung', luar: true });
    if (!ps.f || !ps.luar) throw new Error('persona kurang');
    n = ps.n;
    f = ps.f;
    luar = ps.luar;
    nPribadi = await ctxOf(n, 'pribadi');
    nBersama = await ctxOf(n, 'bersama');
    fPribadi = await ctxOf(f, 'pribadi');
    fBersama = await ctxOf(f, 'bersama');

    nAcc = (
      await createAccount(nPribadi, {
        clientId: randomUUID(),
        name: 'BCA N',
        walletType: 'bank',
        pocket: 'operasional',
        openingBalance: 1_000_000,
      })
    ).accountId;
    nCat = (
      await createCategory(nPribadi, {
        clientId: randomUUID(),
        name: 'Makan N',
        type: 'expense',
        icon: 'ForkKnife',
      })
    ).categoryId;
    nEntry = (
      await createEntry(nPribadi, {
        clientId: randomUUID(),
        kind: 'expense',
        accountId: nAcc,
        categoryId: nCat,
        amount: 45_000,
        description: 'RAHASIA-PRIBADI-N',
      })
    ).entryId;
    const bAcc = (
      await createAccount(nBersama, {
        clientId: randomUUID(),
        name: 'Kas Bersama',
        walletType: 'bank',
        pocket: 'operasional',
        openingBalance: 500_000,
      })
    ).accountId;
    const bCat = (
      await createCategory(nBersama, {
        clientId: randomUUID(),
        name: 'Dapur',
        type: 'expense',
        icon: 'ForkKnife',
      })
    ).categoryId;
    bEntry = (
      await createEntry(nBersama, {
        clientId: randomUUID(),
        kind: 'expense',
        accountId: bAcc,
        categoryId: bCat,
        amount: 12_000,
        description: 'catatan-bersama',
      })
    ).entryId;
    nAtt = (await addEntryAttachment(nPribadi, { entryId: nEntry, bytes: PNG }, { key: KEY })).id;
  });

  async function nCounts() {
    const q = (sql: string) =>
      h.admin.query<{ c: string }>(sql, [nPribadi.spaceId]).then((r) => Number(r.rows[0]?.c));
    return {
      entries: await q('select count(*) c from app.entries where space_id = $1'),
      live: await q('select count(*) c from app.entries where space_id = $1 and voided_at is null'),
      accounts: await q('select count(*) c from app.accounts where space_id = $1'),
      categories: await q('select count(*) c from app.categories where space_id = $1'),
      attachments: await q('select count(*) c from app.entry_attachments where space_id = $1'),
    };
  }

  it('Luar (terdaftar, tanpa ruang) tidak bisa meresolusi ruang apa pun', async () => {
    await expect(resolveSpace(h.pools, luar.id, 'pribadi')).rejects.toThrow();
    await expect(resolveSpace(h.pools, luar.id, 'bersama')).rejects.toThrow();
  });

  it('ctx dipalsukan (user F + ruang Pribadi N) ditolak di semua pembaca dan penulis; DB tidak berubah', async () => {
    const before = await nCounts();
    const forged: Ctx = { ...fPribadi, spaceId: nPribadi.spaceId };
    const forgedLuar: Ctx = { ...fPribadi, userId: luar.id, spaceId: nPribadi.spaceId };
    const forgedLuarBersama: Ctx = { ...fBersama, userId: luar.id, spaceId: nBersama.spaceId };

    for (const ctx of [forged, forgedLuar, forgedLuarBersama]) {
      const target = ctx === forgedLuarBersama ? bEntry : nEntry;
      await expect(loadTransaksi(ctx, '2026-03')).rejects.toThrow();
      await expect(loadDompetDaftar(ctx, ctx.kind)).rejects.toThrow();
      await expect(exportLaporanCsv(ctx)).rejects.toThrow();
      await expect(exportLaporanPdf(ctx)).rejects.toThrow();
      await expect(loadDetail(ctx, target)).rejects.toThrow();
      await expect(
        createEntry(ctx, {
          clientId: randomUUID(),
          kind: 'expense',
          accountId: nAcc,
          categoryId: nCat,
          amount: 1,
          description: 'penyusup',
        }),
      ).rejects.toThrow();
      await expect(
        createAccount(ctx, {
          clientId: randomUUID(),
          name: 'Penyusup',
          walletType: 'cash',
          pocket: 'operasional',
          openingBalance: 0,
        }),
      ).rejects.toThrow();
      await expect(
        createCategory(ctx, {
          clientId: randomUUID(),
          name: 'Penyusup',
          type: 'expense',
          icon: 'Coffee',
        }),
      ).rejects.toThrow();
      await expect(markNoSpendDay(ctx)).rejects.toThrow();
      await expect(
        addEntryAttachment(ctx, { entryId: target, bytes: PNG }, { key: KEY }),
      ).rejects.toThrow();
      await expect(
        getDecryptedAttachment(ctx, { entryId: target, attachmentId: nAtt }, { key: KEY }),
      ).rejects.toThrow();
      await expect(
        deleteEntryAttachment(ctx, { entryId: target, attachmentId: nAtt }),
      ).rejects.toThrow();
    }
    expect(await nCounts()).toEqual(before);
  });

  it('id entri dan lampiran milik N dipakai dari ruang F = tidak ditemukan, tidak ada perubahan', async () => {
    const before = await nCounts();
    for (const ctx of [fPribadi, fBersama]) {
      expect(await loadDetail(ctx, nEntry)).toBeNull();
      await expect(
        updateEntry(ctx, {
          clientId: randomUUID(),
          entryId: nEntry,
          expectedVersion: 1,
          accountId: nAcc,
          amount: 1,
          categoryId: nCat,
          occurredOn: '2026-03-20',
          description: 'ubah paksa',
          reimbursable: false,
          allowNegative: false,
          tripId: null,
        }),
      ).rejects.toThrow();
      await expect(
        voidEntry(ctx, { clientId: randomUUID(), entryId: nEntry, expectedVersion: 1 }),
      ).rejects.toThrow();
      await expect(
        addEntryAttachment(ctx, { entryId: nEntry, bytes: PNG }, { key: KEY }),
      ).rejects.toThrow();
      expect(
        await getDecryptedAttachment(ctx, { entryId: nEntry, attachmentId: nAtt }, { key: KEY }),
      ).toBeNull();
      expect(await deleteEntryAttachment(ctx, { entryId: nEntry, attachmentId: nAtt })).toBe(false);
    }
    // Entri Bersama dipakai dari ruang Pribadi N (ruang salah) = tidak ditemukan.
    expect(await loadDetail(nPribadi, bEntry)).toBeNull();
    expect(await nCounts()).toEqual(before);
    // N masih bisa membaca struknya sendiri.
    const own = await getDecryptedAttachment(
      nPribadi,
      { entryId: nEntry, attachmentId: nAtt },
      { key: KEY },
    );
    expect(own?.bytes.equals(PNG)).toBe(true);
  });

  it('ekspor CSV dan PDF F tidak memuat catatan N; Bersama dilihat bersama (kontrol)', async () => {
    const fCsv = await exportLaporanCsv(fPribadi);
    expect(fCsv.csv).not.toContain('RAHASIA-PRIBADI-N');
    expect(fCsv.rows.every((r) => !(r.note ?? '').includes('RAHASIA'))).toBe(true);
    const fPdf = await exportLaporanPdf(fPribadi);
    expect(JSON.stringify(fPdf)).not.toContain('RAHASIA-PRIBADI-N');
    const nCsv = await exportLaporanCsv(nPribadi);
    expect(nCsv.csv).toContain('RAHASIA-PRIBADI-N');
    // Ekspor Bersama: tidak memuat catatan Pribadi N; F dan N melihat catatan Bersama yang sama.
    const fSh = await exportLaporanCsv(fBersama);
    const nSh = await exportLaporanCsv(nBersama);
    expect(fSh.csv).toContain('catatan-bersama');
    expect(fSh.csv).not.toContain('RAHASIA-PRIBADI-N');
    expect(fSh.rows).toEqual(nSh.rows);
    expect(await loadDetail(fBersama, bEntry)).not.toBeNull();
  });

  it('pengaturan dan kuota AI per user: F tidak membaca atau mengubah milik N', async () => {
    await updateUserSettings({ pools: h.pools, userId: n.id }, { spaceMode: 'berdua', fur: 'abu' });
    const nBefore = await getUserSettings({ pools: h.pools, userId: n.id });
    await updateUserSettings({ pools: h.pools, userId: f.id }, { kasAktif: false });
    const nSet = await getUserSettings({ pools: h.pools, userId: n.id });
    expect(nSet.fur).toBe('abu');
    expect(nSet).toEqual(nBefore);
    expect((await getUserSettings({ pools: h.pools, userId: f.id })).kasAktif).toBe(false);

    await consumeAiQuota({ pools: h.pools, userId: n.id }, 'parse');
    await consumeAiQuota({ pools: h.pools, userId: n.id }, 'parse');
    const nq = await getAiQuota({ pools: h.pools, userId: n.id }, 'parse');
    const fq = await getAiQuota({ pools: h.pools, userId: f.id }, 'parse');
    expect(nq[0]?.used).toBe(2);
    expect(fq[0]?.used).toBe(0);
    const lq = await getAiQuota({ pools: h.pools, userId: luar.id }, 'parse');
    expect(lq[0]?.used).toBe(0);
    // Tidak ada baris kuota/pengaturan N yang terlihat lewat koneksi F (RLS di level DB).
    expect(await spaceIdOf(h, n.id, 'personal')).toBe(nPribadi.spaceId);
  });
});
