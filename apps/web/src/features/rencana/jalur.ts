import { daysInclusive, type IsoDate, type Rupiah } from '@dompetku/domain';
import { groupBills, type BillItem } from './bills';
import type { BillDueVM, KalenderData, RencanaData } from './types';

/**
 * Jalur tagihan (redesign Meong): tagihan terbuka dari `api.cashflow_calendar` disusun menjadi
 * titik-titik berurutan (lewat jatuh tempo, hari ini, lalu tiap tanggal bertagihan) dengan jejak
 * kaki di antaranya. Fungsi murni: saldo (`closing`, `startBalance`) datang dari SQL, di sini hanya
 * mengelompokkan dan menyambungkan baris kalender ke kemunculan tagihan (`billId + dueOn`) supaya
 * tombol Bayar dan Batalkan lewati tetap bekerja. Tanggal "hari ini" dari SQL (`kalender.today`),
 * bukan jam Node.
 */

export interface JalurRow {
  key: string;
  item: BillItem;
  amount: Rupiah;
  overdue: boolean;
  /** Perkiraan (belum ada kemunculan): tanpa Bayar. */
  projected: boolean;
}

export interface JalurStop {
  kind: 'lewat' | 'hari-ini' | 'hari';
  /** `null` untuk titik `lewat` (tanggalnya macam-macam, tertulis per baris). */
  day: IsoDate | null;
  /** Hari dari hari ini (0 = hari ini); `null` untuk titik `lewat`. */
  daysAhead: number | null;
  rows: JalurRow[];
  /** Saldo operasional sesudah tagihan hari itu (SQL); `null` untuk titik `lewat`. */
  closing: Rupiah | null;
  short: boolean;
  /** Hari ke titik berikutnya (jumlah telapak di jejak, dibatasi komponen); 0 untuk titik terakhir. */
  gapToNext: number;
}

export interface Jalur {
  stops: JalurStop[];
  /** Tagihan yang tidak masuk jalur: Lunas, Dilewati, tanpa kemunculan, atau lebih jauh dari jendela. */
  leftover: BillItem[];
}

const keyOf = (billId: string, dueOn: IsoDate) => `${billId}|${dueOn}`;

export function buildJalur(
  data: Pick<RencanaData, 'bills' | 'due' | 'upcoming'>,
  kal: KalenderData,
): Jalur {
  const billById = new Map(data.bills.map((b) => [b.billId, b]));
  const occByKey = new Map<string, BillDueVM>();
  for (const o of [...data.due, ...data.upcoming]) occByKey.set(keyOf(o.billId, o.dueOn), o);

  const covered = new Set<string>();
  const coveredBills = new Set<string>();
  const rowsOf = (day: KalenderData['days'][number], wantOverdue: boolean): JalurRow[] => {
    const out: JalurRow[] = [];
    for (const b of day.bills) {
      if (b.overdue !== wantOverdue) continue;
      const bill = billById.get(b.billId);
      if (bill === undefined || bill.archived) continue;
      const k = keyOf(b.billId, b.dueOn);
      covered.add(k);
      coveredBills.add(b.billId);
      out.push({
        key: k,
        item: { occ: occByKey.get(k) ?? null, bill },
        amount: b.amount,
        overdue: b.overdue,
        projected: b.projected,
      });
    }
    return out;
  };

  const stops: JalurStop[] = [];
  const lewat = kal.days.flatMap((d) => rowsOf(d, true));
  lewat.sort((a, b) => a.item.bill.name.localeCompare(b.item.bill.name, 'id'));
  const dueOnOf = (r: JalurRow) => r.key.split('|')[1] ?? '';
  lewat.sort((a, b) => dueOnOf(a).localeCompare(dueOnOf(b)));
  if (lewat.length > 0) {
    stops.push({
      kind: 'lewat',
      day: null,
      daysAhead: null,
      rows: lewat,
      closing: null,
      short: false,
      gapToNext: 0,
    });
  }
  for (const d of kal.days) {
    const rows = rowsOf(d, false);
    const isToday = d.day === kal.today;
    if (rows.length === 0 && !isToday) continue;
    stops.push({
      kind: isToday ? 'hari-ini' : 'hari',
      day: d.day,
      daysAhead: daysInclusive(kal.today, d.day) - 1,
      rows,
      closing: d.closing,
      short: d.short,
      gapToNext: 0,
    });
  }
  // Jejak: hari antara dua titik bertanggal berurutan; titik `lewat` tersambung ke hari ini.
  for (let i = 0; i < stops.length - 1; i += 1) {
    const a = stops[i];
    const b = stops[i + 1];
    if (a === undefined || b === undefined) continue;
    a.gapToNext =
      a.daysAhead === null || b.daysAhead === null ? 1 : Math.max(1, b.daysAhead - a.daysAhead);
  }

  const g = groupBills(data);
  const leftover = [...g.overdue, ...g.period, ...g.next].filter((it) =>
    it.occ === null
      ? !coveredBills.has(it.bill.billId)
      : !covered.has(keyOf(it.occ.billId, it.occ.dueOn)),
  );
  return { stops, leftover };
}

/** Lebar bilah saldo (0..100): saldo sesudah tagihan terhadap saldo hari ini; tidak pernah negatif. */
export function saldoPct(closing: Rupiah, start: Rupiah): number {
  if (start <= 0 || closing <= 0) return 0;
  return Math.min(100, Math.round((closing / start) * 100));
}
