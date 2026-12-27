import { describe, expect, it } from 'vitest';
import { buildJalur, saldoPct } from './jalur';
import type { BillDueVM, BillListVM, KalenderData, KalenderDayVM } from './types';

const bill = (id: string, over: Partial<BillListVM> = {}): BillListVM =>
  ({ billId: id, name: `Tagihan ${id}`, amount: 100_000, archived: false, ...over }) as BillListVM;
const occ = (billId: string, dueOn: string, over: Partial<BillDueVM> = {}): BillDueVM =>
  ({
    occurrenceId: `o-${billId}-${dueOn}`,
    billId,
    dueOn,
    amount: 100_000,
    overdue: false,
    posted: false,
    skipped: false,
    daysUntil: 0,
    paidOn: null,
    ...over,
  }) as BillDueVM;

const day = (d: string, over: Partial<KalenderDayVM> = {}): KalenderDayVM => ({
  day: d,
  opening: 1_000_000,
  billsAmount: 0,
  billsCount: 0,
  overdueCount: 0,
  closing: 1_000_000,
  short: false,
  bills: [],
  ...over,
});
const kal = (days: KalenderDayVM[]): KalenderData => ({
  daysWindow: 30,
  today: '2026-12-10',
  startBalance: 1_000_000,
  lowestBalance: 1_000_000,
  lowestDay: '2026-12-10',
  firstShortDay: null,
  totalBillsCount: 0,
  totalBillsAmount: 0,
  days,
});
const kb = (billId: string, dueOn: string, over = {}) => ({
  billId,
  name: `Tagihan ${billId}`,
  amount: 100_000,
  dueOn,
  overdue: false,
  projected: false,
  ...over,
});

describe('buildJalur', () => {
  it('hari ini selalu ada; titik hanya untuk tanggal bertagihan; jejak = jarak hari', () => {
    const j = buildJalur(
      {
        bills: [bill('a'), bill('b')],
        due: [occ('a', '2026-12-13'), occ('b', '2026-12-20')],
        upcoming: [],
      },
      kal([
        day('2026-12-10'),
        day('2026-12-11'),
        day('2026-12-13', { bills: [kb('a', '2026-12-13')], closing: 900_000 }),
        day('2026-12-20', { bills: [kb('b', '2026-12-20')], closing: 800_000 }),
      ]),
    );
    expect(j.stops.map((s) => [s.kind, s.day, s.daysAhead, s.gapToNext])).toEqual([
      ['hari-ini', '2026-12-10', 0, 3],
      ['hari', '2026-12-13', 3, 7],
      ['hari', '2026-12-20', 10, 0],
    ]);
    expect(j.stops[1]?.closing).toBe(900_000);
  });

  it('beberapa tagihan di hari yang sama berkumpul di satu titik dengan satu saldo', () => {
    const j = buildJalur(
      {
        bills: [bill('a'), bill('b')],
        due: [occ('a', '2026-12-12'), occ('b', '2026-12-12')],
        upcoming: [],
      },
      kal([
        day('2026-12-10'),
        day('2026-12-12', {
          bills: [kb('a', '2026-12-12'), kb('b', '2026-12-12')],
          closing: 800_000,
        }),
      ]),
    );
    expect(j.stops[1]?.rows).toHaveLength(2);
  });

  it('tagihan lewat jatuh tempo jadi titik pertama, terurut tanggal; Bayar tersambung ke kemunculan', () => {
    const j = buildJalur(
      {
        bills: [bill('a'), bill('b')],
        due: [
          occ('a', '2026-12-08', { overdue: true, daysUntil: -2 }),
          occ('b', '2026-12-05', { overdue: true, daysUntil: -5 }),
        ],
        upcoming: [],
      },
      kal([
        day('2026-12-10', {
          bills: [
            kb('a', '2026-12-08', { overdue: true }),
            kb('b', '2026-12-05', { overdue: true }),
          ],
          closing: 800_000,
        }),
      ]),
    );
    expect(j.stops.map((s) => s.kind)).toEqual(['lewat', 'hari-ini']);
    expect(j.stops[0]?.rows.map((r) => r.item.bill.billId)).toEqual(['b', 'a']);
    expect(j.stops[0]?.rows[0]?.item.occ?.occurrenceId).toBe('o-b-2026-12-05');
    expect(j.stops[0]?.gapToNext).toBe(1);
    // Tagihan lewat tidak diulang di titik hari ini.
    expect(j.stops[1]?.rows).toHaveLength(0);
  });

  it('perkiraan (belum ada kemunculan) tanpa occ; tidak dobel di leftover', () => {
    const j = buildJalur(
      { bills: [bill('a')], due: [], upcoming: [] },
      kal([
        day('2026-12-10'),
        day('2026-12-15', { bills: [kb('a', '2026-12-15', { projected: true })] }),
      ]),
    );
    const row = j.stops[1]?.rows[0];
    expect(row?.projected).toBe(true);
    expect(row?.item.occ).toBeNull();
    expect(j.leftover).toHaveLength(0);
  });

  it('Lunas, dilewati, dan tagihan di luar jendela tetap punya tempat (leftover); arsip tidak', () => {
    const j = buildJalur(
      {
        bills: [bill('a'), bill('b'), bill('c'), bill('x', { archived: true })],
        due: [
          occ('a', '2026-12-09', { posted: true, paidOn: '2026-12-09' }),
          occ('b', '2026-12-18', { skipped: true }),
        ],
        upcoming: [occ('c', '2027-03-20')],
      },
      kal([day('2026-12-10')]),
    );
    expect(j.leftover.map((i) => i.bill.billId).sort()).toEqual(['a', 'b', 'c']);
  });

  it('periode lebih dari 30 hari: celah panjang tetap dihitung apa adanya (komponen membatasi telapak)', () => {
    const j = buildJalur(
      { bills: [bill('a')], due: [occ('a', '2027-02-10')], upcoming: [] },
      kal([day('2026-12-10'), day('2027-02-10', { bills: [kb('a', '2027-02-10')] })]),
    );
    expect(j.stops[0]?.gapToNext).toBe(62);
  });
});

describe('saldoPct', () => {
  it('terhadap saldo hari ini, tidak pernah negatif atau di atas 100', () => {
    expect(saldoPct(500_000, 1_000_000)).toBe(50);
    expect(saldoPct(-1, 1_000_000)).toBe(0);
    expect(saldoPct(5, 0)).toBe(0);
    expect(saldoPct(2_000_000, 1_000_000)).toBe(100);
  });
});
