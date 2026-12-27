import { randomUUID } from 'node:crypto';
import { addMonths } from '@dompetku/domain';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { resolveSpace } from '../space';
import { loadTransaksi } from '../transaksi';
import { loadRencana, setBudget } from '../rencana';
import {
  archiveCategory,
  createAccount,
  createCategory,
  createEntry,
  type LedgerCtx,
} from '../write';
import { createLedgerHarness, resetLedger, seedPersonas, type Persona } from './harness';

/**
 * Cari dan filter Transaksi (`loadTransaksi(ctx, month, filter)`): disaring di SQL, metakarakter
 * LIKE dicari harfiah, rentang tanggal menggantikan bulan, ringkasan tidak ikut tersaring.
 */

const h = createLedgerHarness();
let n: Persona;

afterAll(async () => {
  await h.close();
});

beforeEach(async () => {
  await resetLedger(h);
  n = (await seedPersonas(h)).n;
});

async function ctxOf(p: Persona): Promise<LedgerCtx> {
  const { spaceId } = await resolveSpace(h.pools, p.id, 'pribadi');
  return { pools: h.pools, userId: p.id, spaceId };
}

async function scalar(sql: string, params: unknown[] = []): Promise<string> {
  const { rows } = await h.admin.query<{ v: string }>(sql, params);
  const v = rows[0]?.v;
  if (!v) throw new Error('kosong');
  return v;
}

describe('Transaksi: cari dan filter', () => {
  it('teks, kategori, dompet, dan rentang tanggal menyaring daftar di SQL', async () => {
    const ctx = await ctxOf(n);
    const today = await scalar(`select app.today()::text as v`);
    const month = today.slice(0, 7);
    const tomorrow = await scalar(`select (app.today() + 1)::text as v`);
    const yesterday = await scalar(`select (app.today() - 1)::text as v`);
    const wallet = (name: string, opening: number) =>
      createAccount(ctx, {
        clientId: randomUUID(),
        name,
        pocket: 'operasional',
        walletType: 'bank',
        openingBalance: opening,
      }).then((r) => r.accountId);
    const bca = await wallet('BCA Harian', 5_000_000);
    const dana = await wallet('Dana 100%', 1_000_000);
    const cats = await h.admin.query<{ id: string; name: string }>(
      `select id, name from app.categories
        where space_id = $1 and type = 'expense' and parent_id is null order by sort_order limit 2`,
      [ctx.spaceId],
    );
    const [c1, c2] = cats.rows;
    if (!c1 || !c2) throw new Error('kategori awal kurang');
    const add = (accountId: string, categoryId: string, amount: number, description: string) =>
      createEntry(ctx, {
        clientId: randomUUID(),
        accountId,
        kind: 'expense',
        amount,
        categoryId,
        description,
      });
    await add(bca, c1.id, 25_000, 'Makan siang padang');
    await add(bca, c2.id, 40_000, 'Bensin');
    await add(dana, c1.id, 15_000, 'Kopi 50%_diskon');

    const all = await loadTransaksi(ctx, month);
    // 3 transaksi + 2 saldo awal dompet.
    const total = 5;
    expect(all.entries).toHaveLength(total);
    const desc = (r: { entries: { description?: string }[] }) =>
      r.entries
        .map((e) => e.description)
        .filter((d) => d !== undefined)
        .sort();

    expect(desc(await loadTransaksi(ctx, month, { q: 'PADANG' }))).toEqual(['Makan siang padang']);
    // Nama dompet dan nama kategori ikut dicari (saldo awal dompet itu ikut cocok, tanpa keterangan).
    expect(desc(await loadTransaksi(ctx, month, { q: 'dana' }))).toEqual(['Kopi 50%_diskon']);
    expect(await loadTransaksi(ctx, month, { q: c2.name })).toHaveProperty(
      'entries.0.description',
      'Bensin',
    );
    // Metakarakter LIKE dicari harfiah.
    expect(desc(await loadTransaksi(ctx, month, { q: '50%_d' }))).toEqual(['Kopi 50%_diskon']);
    expect(desc(await loadTransaksi(ctx, month, { q: '%' }))).toEqual(['Kopi 50%_diskon']);
    expect(desc(await loadTransaksi(ctx, month, { q: '_' }))).toEqual(['Kopi 50%_diskon']);

    expect(desc(await loadTransaksi(ctx, month, { categoryId: c2.id }))).toEqual(['Bensin']);
    expect(desc(await loadTransaksi(ctx, month, { accountId: dana }))).toEqual(['Kopi 50%_diskon']);
    expect(desc(await loadTransaksi(ctx, month, { accountId: bca, categoryId: c1.id }))).toEqual([
      'Makan siang padang',
    ]);

    // Rentang menggantikan bulan: dari bulan lain, termasuk batas hari ini; kosong di luar rentang.
    const prev = addMonths(month, -1);
    expect((await loadTransaksi(ctx, prev, { from: today })).entries).toHaveLength(total);
    expect((await loadTransaksi(ctx, month, { from: today, to: today })).entries).toHaveLength(
      total,
    );
    expect((await loadTransaksi(ctx, month, { to: yesterday })).entries).toHaveLength(0);
    expect((await loadTransaksi(ctx, month, { from: tomorrow })).entries).toHaveLength(0);

    // Ringkasan tetap per bulan, tidak ikut tersaring.
    const filtered = await loadTransaksi(ctx, month, { q: 'PADANG' });
    expect(filtered.summary).toEqual(all.summary);
    expect(filtered.hasAny).toBe(true);
  });

  it('id kategori/dompet acak tidak mengembalikan apa pun', async () => {
    const ctx = await ctxOf(n);
    const month = (await scalar(`select app.today()::text as v`)).slice(0, 7);
    const r = await loadTransaksi(ctx, month, {
      accountId: randomUUID(),
      categoryId: randomUUID(),
    });
    expect(r.entries).toEqual([]);
  });

  it('kategori induk = induk + semua rincian (juga yang diarsipkan); langsung dan kecuali; sama dengan toples', async () => {
    const ctx = await ctxOf(n);
    const today = await scalar(`select app.today()::text as v`);
    const month = today.slice(0, 7);
    const wallet = await createAccount(ctx, {
      clientId: randomUUID(),
      name: 'BCA',
      pocket: 'operasional',
      walletType: 'bank',
      openingBalance: 5_000_000,
    }).then((r) => r.accountId);
    const roots = await h.admin.query<{ id: string }>(
      `select id from app.categories
        where space_id = $1 and type = 'expense' and parent_id is null order by sort_order limit 2`,
      [ctx.spaceId],
    );
    const [parent, other] = roots.rows;
    if (!parent || !other) throw new Error('kategori awal kurang');
    const sub = async (name: string) =>
      (
        await createCategory(ctx, {
          clientId: randomUUID(),
          type: 'expense',
          name,
          icon: 'Tag',
          parentId: parent.id,
        })
      ).categoryId;
    const kopi = await sub('Kopi uji');
    const jajan = await sub('Jajan uji');
    const add = (categoryId: string, amount: number, description: string) =>
      createEntry(ctx, {
        clientId: randomUUID(),
        accountId: wallet,
        kind: 'expense',
        amount,
        categoryId,
        description,
      });
    await add(parent.id, 10_000, 'langsung induk');
    await add(kopi, 20_000, 'rincian kopi');
    await add(jajan, 30_000, 'rincian jajan');
    await add(other.id, 5_000, 'kategori lain');
    // Rincian diarsipkan SESUDAH ada transaksi: transaksinya tetap harus ikut induknya.
    await archiveCategory(ctx, { categoryId: jajan });

    const names = (r: { entries: { description?: string }[] }) =>
      r.entries
        .map((e) => e.description)
        .filter((d) => d !== undefined)
        .sort();
    expect(names(await loadTransaksi(ctx, month, { categoryId: parent.id }))).toEqual([
      'langsung induk',
      'rincian jajan',
      'rincian kopi',
    ]);
    expect(
      names(await loadTransaksi(ctx, month, { categoryId: parent.id, directOnly: true })),
    ).toEqual(['langsung induk']);
    expect(names(await loadTransaksi(ctx, month, { categoryId: kopi }))).toEqual(['rincian kopi']);
    expect(
      names(await loadTransaksi(ctx, month, { categoryId: parent.id, exceptIds: [kopi] })),
    ).toEqual(['langsung induk', 'rincian jajan']);
    // Pilihan filter memuat kategori diarsipkan (dengan tanda), tidak seperti pilihan Catat.
    const all = await loadTransaksi(ctx, month);
    expect(all.filterCategories?.find((c) => c.id === jajan)).toMatchObject({ archived: true });

    // Jumlah tersaring = realisasi toples induk anggaran (periode yang sama).
    const labelMonth = (await loadRencana(ctx)).period.labelMonth.slice(0, 7);
    await setBudget(ctx, {
      categoryId: parent.id,
      month: labelMonth,
      amount: 1_000_000,
      wajib: false,
    });
    const rencana = await loadRencana(ctx);
    const toples = rencana.budgets.find((b) => b.categoryId === parent.id);
    const { from, to } = rencana.period;
    const filtered = await loadTransaksi(ctx, month, { categoryId: parent.id, from, to });
    const sum = filtered.entries.reduce((a, e) => a + e.amount, 0);
    expect(sum).toBe(60_000);
    expect(toples?.spent).toBe(sum);
  });
});
