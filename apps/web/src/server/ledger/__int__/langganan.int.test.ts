import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { yearlyAnniversary } from '@/features/rencana/bills';
import { dismissSubscription } from '../langganan';
import { createBill, loadRencana } from '../rencana';
import { listCategories } from '../read';
import { resolveSpace } from '../space';
import { createAccount, createEntry, type LedgerCtx } from '../write';
import { createLedgerHarness, resetLedger, seedPersonas, type Persona } from './harness';

/**
 * Tes integrasi Postgres nyata untuk penyempurnaan deteksi langganan otomatis (migrasi 0171):
 * - data kosong
 * - harga naik (nominal tetap >= 2 bulan lalu naik -> 1 saran dengan harga lama, baru, selisih)
 * - nama sedikit beda (abaikan nomor referensi, tanggal, tanda baca; tidak gabungkan layanan beda)
 * - langganan tahunan (minimal 2 kali berjarak ~12 bulan)
 * - belanja biasa berulang (makan siang, kopi berkali-kali) tidak muncul
 * - sudah jadi tagihan aktif tidak muncul dan tidak masuk total perkiraan
 * - sudah diabaikan tetap tidak muncul pada harga sama
 * - total perkiraan per bulan dan per tahun dihitung di SQL bigint
 * - isolasi ruang Pribadi/Bersama (tidak ada data Pribadi pasangan bocor)
 */

const h = createLedgerHarness();

afterAll(async () => {
  await h.close();
});

async function ctxOf(p: Persona, ruang: 'pribadi' | 'bersama'): Promise<LedgerCtx> {
  const { spaceId } = await resolveSpace(h.pools, p.id, ruang);
  return { pools: h.pools, userId: p.id, spaceId };
}

function monthsAgoDay(
  isoToday: string,
  back: number,
  day: number,
): `${number}-${number}-${number}` {
  const [y, m] = isoToday.split('-').map(Number);
  const d = new Date(Date.UTC(y ?? 2026, (m ?? 1) - 1 - back, 1));
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d.toISOString().slice(0, 10) as `${number}-${number}-${number}`;
}

function daysAgo(isoToday: string, n: number): `${number}-${number}-${number}` {
  const d = new Date(`${isoToday}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10) as `${number}-${number}-${number}`;
}

describe('Deteksi langganan otomatis (migrasi 0171) — integrasi Postgres', () => {
  let n: Persona;
  let f: Persona;
  let nPribadi: LedgerCtx;
  let nBersama: LedgerCtx;
  let fPribadi: LedgerCtx;
  let fBersama: LedgerCtx;
  let today: `${number}-${number}-${number}`;

  beforeEach(async () => {
    await resetLedger(h);
    const ps = await seedPersonas(h, { farida: 'bergabung' });
    if (!ps.f) throw new Error('persona Farida tidak ada');
    n = ps.n;
    f = ps.f;
    nPribadi = await ctxOf(n, 'pribadi');
    nBersama = await ctxOf(n, 'bersama');
    fPribadi = await ctxOf(f, 'pribadi');
    fBersama = await ctxOf(f, 'bersama');
    const r = await h.admin.query<{ d: string }>("select to_char(app.today(), 'YYYY-MM-DD') as d");
    today = (r.rows[0]?.d ?? '2026-12-30') as `${number}-${number}-${number}`;
  });

  async function pickExpenseCat(ctx: LedgerCtx): Promise<string> {
    const cats = await listCategories(ctx);
    const hit = cats.find((c) => c.type === 'expense' && c.parentId === null);
    if (!hit) throw new Error('kategori pengeluaran tidak ditemukan');
    return hit.id;
  }

  async function setupWallet(ctx: LedgerCtx, name: string): Promise<string> {
    const { accountId } = await createAccount(ctx, {
      clientId: randomUUID(),
      name,
      pocket: 'operasional',
      walletType: 'bank',
      openingBalance: 100_000_000,
    });
    const opened = monthsAgoDay(today, 30, 1);
    await h.admin.query('update app.accounts set opened_on = $1::date where id = $2', [
      opened,
      accountId,
    ]);
    return accountId;
  }

  it('data kosong menghasilkan daftar saran kosong dan total null', async () => {
    await setupWallet(nPribadi, 'BCA Utama');
    const r = await loadRencana(nPribadi);
    expect(r.subscriptions).toEqual([]);
    expect(r.subscriptionTotals).toBeNull();
  });

  it('mendeteksi harga naik, nama sedikit beda, tahunan; menyaring belanja biasa, tagihan aktif, dan saran diabaikan; total dari SQL bigint; terisolasi per ruang', async () => {
    const bca = await setupWallet(nPribadi, 'BCA Utama');
    const kas = await setupWallet(nBersama, 'Kas Bersama');
    const dompetF = await setupWallet(fPribadi, 'Mandiri Farida');
    const catN = await pickExpenseCat(nPribadi);
    const catF = await pickExpenseCat(fPribadi);

    const spend = (
      ctx: LedgerCtx,
      accountId: string,
      categoryId: string,
      amount: number,
      occurredOn: `${number}-${number}-${number}`,
      description: string,
    ) =>
      createEntry(ctx, {
        clientId: randomUUID(),
        accountId,
        kind: 'expense',
        amount,
        categoryId,
        occurredOn,
        description,
      });

    // 1. Harga naik: 2 bulan tetap Rp54.000 lalu naik jadi Rp65.000 (selisih +Rp11.000).
    await spend(nPribadi, bca, catN, 54_000, daysAgo(today, 62), 'Streaming Biru');
    await spend(nPribadi, bca, catN, 54_000, daysAgo(today, 31), 'Streaming Biru');
    await spend(nPribadi, bca, catN, 65_000, today, 'Streaming Biru');

    // 2. Nama sedikit beda (nomor referensi, bulan/tahun, tanda baca) -> 1 langganan.
    await spend(nPribadi, bca, catN, 75_000, daysAgo(today, 62), 'Awan Data #INV-202610');
    await spend(
      nPribadi,
      bca,
      catN,
      75_000,
      daysAgo(today, 31),
      'Awan Data - Nov 2026 (Ref: 9912)',
    );
    await spend(nPribadi, bca, catN, 75_000, today, 'AWAN DATA 12/2026');

    // Layanan berbeda tidak boleh digabung (masing-masing hanya 2 bulan).
    await spend(nPribadi, bca, catN, 60_000, monthsAgoDay(today, 1, 8), 'Stream Plus');
    await spend(nPribadi, bca, catN, 60_000, today, 'Stream Plus');
    await spend(nPribadi, bca, catN, 60_000, monthsAgoDay(today, 2, 8), 'Stream Musik');
    await spend(nPribadi, bca, catN, 60_000, today, 'Stream Musik');

    // 3. Langganan tahunan: 2 kali berjarak 12 bulan (365 hari).
    await spend(nPribadi, bca, catN, 240_000, monthsAgoDay(today, 12, 15), 'Domain Fiktif 2025');
    await spend(nPribadi, bca, catN, 240_000, today, 'Domain Fiktif 2026');

    // 4. Belanja biasa berulang (makan siang 1x/bulan & kopi berkali-kali/bulan) -> TIDAK muncul.
    await spend(nPribadi, bca, catN, 25_000, monthsAgoDay(today, 2, 6), 'Makan siang');
    await spend(nPribadi, bca, catN, 25_000, monthsAgoDay(today, 1, 6), 'Makan siang');
    await spend(nPribadi, bca, catN, 25_000, today, 'Makan siang');
    await spend(nPribadi, bca, catN, 28_000, monthsAgoDay(today, 2, 3), 'Warung Bakso');
    await spend(nPribadi, bca, catN, 28_000, monthsAgoDay(today, 2, 18), 'Warung Bakso');
    await spend(nPribadi, bca, catN, 28_000, monthsAgoDay(today, 1, 4), 'Warung Bakso');
    await spend(nPribadi, bca, catN, 28_000, monthsAgoDay(today, 1, 19), 'Warung Bakso');
    await spend(nPribadi, bca, catN, 28_000, today, 'Warung Bakso');

    // 5. Sudah jadi tagihan aktif -> TIDAK muncul dan TIDAK masuk total perkiraan.
    await spend(nPribadi, bca, catN, 350_000, monthsAgoDay(today, 2, 5), 'Internet Rumah #INV-01');
    await spend(nPribadi, bca, catN, 350_000, monthsAgoDay(today, 1, 5), 'Internet Rumah #INV-02');
    await spend(nPribadi, bca, catN, 350_000, today, 'Internet Rumah #INV-03');
    await createBill(nPribadi, {
      clientId: randomUUID(),
      name: 'Internet Rumah',
      amount: 350_000,
      categoryId: catN,
      dayOfMonth: 5,
      startsOn: today,
      endsOn: null,
      accountId: bca,
    });

    // 6. Data Pribadi pasangan (Farida) tidak boleh bocor ke Pribadi N maupun Bersama.
    await spend(fPribadi, dompetF, catF, 99_000, monthsAgoDay(today, 2, 7), 'KANARI-FARIDA');
    await spend(fPribadi, dompetF, catF, 99_000, monthsAgoDay(today, 1, 7), 'KANARI-FARIDA');
    await spend(fPribadi, dompetF, catF, 99_000, today, 'KANARI-FARIDA');

    const rN = await loadRencana(nPribadi);
    expect(rN.subscriptions).toHaveLength(3);

    const byName = new Map(rN.subscriptions.map((s) => [s.name, s]));
    expect(byName.get('Streaming Biru')).toMatchObject({
      amount: 65_000,
      previousAmount: 54_000,
      priceDiff: 11_000,
      cadence: 'monthly',
      months: 3,
    });
    expect(byName.get('AWAN DATA 12/2026')).toMatchObject({
      amount: 75_000,
      previousAmount: null,
      priceDiff: null,
      cadence: 'monthly',
      months: 3,
    });
    expect(byName.get('Domain Fiktif 2026')).toMatchObject({
      amount: 240_000,
      previousAmount: null,
      priceDiff: null,
      cadence: 'yearly',
      months: 2,
      startsOn: yearlyAnniversary(today, today),
    });
    expect(byName.get('Domain Fiktif 2026')?.startsOn?.localeCompare(today)).toBe(1);
    expect(byName.get('Streaming Biru')?.startsOn).toBeNull();

    // Total perkiraan (tanpa Internet Rumah 350k dan tanpa KANARI-FARIDA 99k):
    // Tahunan = (65.000 + 75.000) * 12 + 240.000 = 1.680.000 + 240.000 = 1.920.000
    // Bulanan = 1.920.000 / 12 = 160.000
    expect(rN.subscriptionTotals).toEqual({ monthly: 160_000, yearly: 1_920_000 });

    // Tidak ada data Pribadi pasangan di Pribadi N, dan tidak ada data Pribadi di Bersama.
    expect(JSON.stringify(rN.subscriptions)).not.toContain('KANARI-FARIDA');
    const rBersama = await loadRencana(fBersama);
    expect(rBersama.subscriptions).toEqual([]);
    expect(rBersama.subscriptionTotals).toBeNull();
    expect(kas).toBeTruthy();

    // 7. Abaikan Awan Data pada harga 75.000 -> hilang dari saran & total ikut turun.
    await expect(
      dismissSubscription(nPribadi, { name: 'AWAN DATA 12/2026', amount: 75_000 }),
    ).resolves.toEqual({ dismissed: true });

    const rAfter = await loadRencana(nPribadi);
    expect(rAfter.subscriptions).toHaveLength(2);
    expect(rAfter.subscriptions.some((s) => s.name.toLowerCase().includes('awan'))).toBe(false);
    // Tahunan = 65.000 * 12 + 240.000 = 1.020.000; Bulanan = 1.020.000 / 12 = 85.000.
    expect(rAfter.subscriptionTotals).toEqual({ monthly: 85_000, yearly: 1_020_000 });
  });
});
