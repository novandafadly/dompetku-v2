import {
  addMonths,
  dayOfMonth,
  endOfMonth,
  monthName,
  shortDateLabel,
  weekdayShort,
  type IsoDate,
} from '@dompetku/domain';
import { TAGIHAN_COPY } from './copy';
import type { BillDueVM, BillListVM, RencanaData } from './types';

/**
 * Pengelompokan dan label Tagihan (S9-TG1). Fungsi murni tanpa `'use client'` (dipakai Server
 * Component dan pulau klien). Tanggal tidak pernah dihitung dari jam Node: hari ke jatuh tempo
 * (`daysUntil`) dan `overdue` datang dari SQL (`api.bills_due`); di sini hanya memformat.
 */

/** Satu baris daftar: kemunculan (`null` = tagihan aktif tanpa kemunculan terlihat) + tagihannya. */
export interface BillItem {
  occ: BillDueVM | null;
  bill: BillListVM;
}

export interface BillGroups {
  overdue: BillItem[];
  period: BillItem[];
  next: BillItem[];
  archived: BillListVM[];
}

/**
 * `Lewat jatuh tempo` (`overdue` SQL), `Periode ini` (sisa kemunculan sampai akhir periode,
 * termasuk Lunas/Dilewati), `Berikutnya` (sesudah periode ini). Di dalam kelompok urut `due_on`
 * (urutan SQL dipertahankan). Tagihan aktif tanpa kemunculan terlihat (mulai jauh di depan,
 * sudah berakhir) masuk `Berikutnya` supaya tetap bisa diubah atau diarsipkan.
 */
export function groupBills(data: Pick<RencanaData, 'bills' | 'due' | 'upcoming'>): BillGroups {
  const byId = new Map(data.bills.map((b) => [b.billId, b]));
  const overdue: BillItem[] = [];
  const period: BillItem[] = [];
  const next: BillItem[] = [];
  const seen = new Set<string>();
  const place = (list: BillItem[], occ: BillDueVM) => {
    const bill = byId.get(occ.billId);
    if (bill === undefined || bill.archived) return;
    seen.add(bill.billId);
    list.push({ occ, bill });
  };
  for (const occ of data.due) place(occ.overdue ? overdue : period, occ);
  for (const occ of data.upcoming) place(next, occ);
  for (const bill of data.bills) {
    if (!bill.archived && !seen.has(bill.billId)) next.push({ occ: null, bill });
  }
  return { overdue, period, next, archived: data.bills.filter((b) => b.archived) };
}

export type DueTone = 'muted' | 'danger' | 'accent';
export type DueIcon = 'clock' | 'warning' | 'check' | 'skip' | null;

/** Sub baris: `4 hari lagi`, `Hari ini`, `Besok`, `Lewat 3 hari`, `Lunas · 21 Okt`, `Dilewati`. */
export function dueSub(occ: BillDueVM): { text: string; tone: DueTone; icon: DueIcon } {
  if (occ.posted) {
    return {
      text: `Lunas · ${shortDateLabel(occ.paidOn ?? occ.dueOn)}`,
      tone: 'accent',
      icon: 'check',
    };
  }
  if (occ.skipped) return { text: 'Dilewati', tone: 'muted', icon: 'skip' };
  const n = occ.daysUntil;
  if (n < 0) return { text: `Lewat ${String(-n)} hari`, tone: 'danger', icon: 'warning' };
  if (n === 0) return { text: 'Hari ini', tone: 'muted', icon: 'clock' };
  if (n === 1) return { text: 'Besok', tone: 'muted', icon: 'clock' };
  if (n <= 30) return { text: `${String(n)} hari lagi`, tone: 'muted', icon: 'clock' };
  return { text: shortDateLabel(occ.dueOn), tone: 'muted', icon: 'clock' };
}

/** Ubin tanggal: hari singkat kapital dan tanggal dari `due_on` (tanpa jam perangkat). */
export function tileOf(dueOn: IsoDate): { weekday: string; day: number } {
  return { weekday: weekdayShort(dueOn), day: dayOfMonth(dueOn) };
}

const WEEKDAY_LONG: Record<string, string> = {
  Min: 'Minggu',
  Sen: 'Senin',
  Sel: 'Selasa',
  Rab: 'Rabu',
  Kam: 'Kamis',
  Jum: 'Jumat',
  Sab: 'Sabtu',
};

/** "Rabu": nama hari lengkap dari tanggal (jangkar tagihan mingguan = hari `startsOn`). */
export function weekdayLong(d: IsoDate): string {
  const short = weekdayShort(d);
  return WEEKDAY_LONG[short] ?? short;
}

type BillRepeat = Pick<BillListVM, 'repeatUnit' | 'repeatEvery' | 'dayOfMonth' | 'startsOn'>;

/** Bulanan tiap 1 bulan = bentuk bawaan: baris tidak perlu menyebut periodenya di samping status. */
export const isDefaultRepeat = (b: Pick<BillListVM, 'repeatUnit' | 'repeatEvery'>): boolean =>
  b.repeatUnit === 'month' && b.repeatEvery === 1;

/**
 * Bulan jatuh tempo pertama (`YYYY-MM`) tagihan tiap N bulan, sama dengan `app.bill_dues`: bulan
 * `startsOn` bila tanggal jatuh tempo (terpotong ke hari terakhir bulan) belum lewat dari `startsOn`,
 * selain itu N bulan sesudahnya.
 */
export function firstDueMonth(startsOn: IsoDate, day: number, every: number): string {
  const ym = startsOn.slice(0, 7);
  const due = Math.min(day, dayOfMonth(endOfMonth(`${ym}-01`)));
  return due >= dayOfMonth(startsOn) ? ym : addMonths(ym, every);
}

/**
 * Tanggal Mulai tagihan tahunan yang dibuat dari saran langganan: ulang tahun berikutnya dari transaksi
 * terakhir (`lastOn` + 12 bulan; 29 Feb jatuh ke 28 Feb di tahun biasa). Bila ulang tahun itu sudah
 * lewat dari `today`, pakai `today`. Dengan begitu jatuh tempo pertama mengikuti tanggal bayar terakhir
 * (domain dibayar 2 Nov 2026 -> tagihan mulai 2 Nov 2027), bukan tahun depan dari hari tagihan dibuat.
 */
export function yearlyAnniversary(lastOn: IsoDate, today: IsoDate): IsoDate {
  const ym = addMonths(lastOn.slice(0, 7), 12);
  const day = Math.min(dayOfMonth(lastOn), dayOfMonth(endOfMonth(`${ym}-01`)));
  const next = `${ym}-${String(day).padStart(2, '0')}`;
  return next < today ? today : next;
}

/** Label periode: `Tiap tanggal 15`, `Tiap 2 bulan · tgl 15`, `Tiap tahun · tgl 10 Maret`, `Tiap 2 minggu · hari Rabu`. */
export function repeatLabel(b: BillRepeat): string {
  const n = b.repeatEvery;
  if (b.repeatUnit === 'week') {
    return `${n === 1 ? 'Tiap minggu' : `Tiap ${String(n)} minggu`} · hari ${weekdayLong(b.startsOn)}`;
  }
  if (n === 1) return TAGIHAN_COPY.everyMonth(b.dayOfMonth);
  if (n === 12) {
    return `Tiap tahun · tgl ${String(b.dayOfMonth)} ${monthName(b.startsOn.slice(0, 7))}`;
  }
  return `Tiap ${String(n)} bulan · tgl ${String(b.dayOfMonth)}`;
}

/** Ada tombol `Bayar` / `Batalkan lewati` / tidak ada aksi, menurut keadaan kemunculan. */
export function rowAction(occ: BillDueVM | null): 'bayar' | 'batalkan' | null {
  if (occ === null || occ.posted) return null;
  return occ.skipped ? 'batalkan' : 'bayar';
}
