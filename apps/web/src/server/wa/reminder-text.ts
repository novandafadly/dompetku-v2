import {
  addDays,
  formatRupiah,
  shortDateLabel,
  weekdayShort,
  type IsoDate,
  type Rupiah,
} from '@dompetku/domain';

/**
 * Isi pesan pengingat tagihan (PR 3 Pengingat WhatsApp). Fungsi murni: data datang dari
 * `api.wa_reminder_bills()` (aturan siapa-dapat-apa ada di SQL), total dijumlah SQL.
 * Bila nominal disembunyikan (`show_amounts` mati) `amount` dan `total` null dan semua angka hilang.
 */
export interface ReminderBill {
  space: 'personal' | 'shared';
  name: string;
  amount: Rupiah | null;
  dueOn: IsoDate;
  /** Hari dari hari ini ke jatuh tempo: 1 besok, 0 hari ini, negatif sudah lewat. */
  daysUntil: number;
}

/** Paling banyak tagihan yang ditulis; sisanya "dan N lainnya di app". */
export const REMINDER_MAX_LINES = 10;

const SPACE_LABEL = { personal: 'Pribadi', shared: 'Bersama' } as const;

export const REMINDER_FOOTER = [
  'Bayar lewat Rencana > Tagihan di app. Kalau diketik di sini, tagihannya tetap terbuka.',
  'Balas stop untuk berhenti.',
] as const;

/** "Min, 3 Jan" (tahun hanya bila bukan tahun hari ini). */
function dayLabel(d: IsoDate, today: IsoDate): string {
  const base = `${weekdayShort(d)}, ${shortDateLabel(d)}`;
  return d.slice(0, 4) === today.slice(0, 4) ? base : `${base} ${d.slice(0, 4)}`;
}

function money(b: ReminderBill): string {
  return b.amount === null ? '' : ` ${formatRupiah(b.amount)}`;
}

function singleHeader(b: ReminderBill, today: IsoDate): string {
  if (b.daysUntil > 0) return `Besok (${dayLabel(b.dueOn, today)}) jatuh tempo:`;
  if (b.daysUntil === 0) return `Hari ini (${dayLabel(b.dueOn, today)}) jatuh tempo:`;
  return `Lewat jatuh tempo sejak ${dayLabel(b.dueOn, today)}:`;
}

type Group = 'lewat' | 'hari_ini' | 'besok';
const GROUP_TITLE: Record<Group, string> = {
  lewat: 'Lewat jatuh tempo',
  hari_ini: 'Hari ini',
  besok: 'Besok',
};
const GROUP_ORDER: readonly Group[] = ['lewat', 'hari_ini', 'besok'];

function groupOf(b: ReminderBill): Group {
  return b.daysUntil < 0 ? 'lewat' : b.daysUntil === 0 ? 'hari_ini' : 'besok';
}

/** Null bila tidak ada tagihan (pengirim menutup pesan `skipped`). */
export function buildBillsReminder(
  bills: readonly ReminderBill[],
  total: Rupiah | null,
): string | null {
  const first = bills[0];
  if (first === undefined) return null;
  const today = addDays(first.dueOn, -first.daysUntil);

  if (bills.length === 1) {
    return [
      singleHeader(first, today),
      `${first.name}${money(first)} · ${SPACE_LABEL[first.space]}`,
      '',
      ...REMINDER_FOOTER,
    ].join('\n');
  }

  const shown = bills.slice(0, REMINDER_MAX_LINES);
  const lines = [`${String(bills.length)} tagihan menunggu, ${dayLabel(today, today)}`];
  for (const g of GROUP_ORDER) {
    const inGroup = shown.filter((b) => groupOf(b) === g);
    if (inGroup.length === 0) continue;
    lines.push('', GROUP_TITLE[g]);
    for (const b of inGroup) {
      const since = g === 'lewat' ? ` · sejak ${dayLabel(b.dueOn, today)}` : '';
      lines.push(`- ${b.name}${money(b)} · ${SPACE_LABEL[b.space]}${since}`);
    }
  }
  if (bills.length > shown.length) {
    lines.push('', `dan ${String(bills.length - shown.length)} lainnya di app`);
  }
  if (total !== null) lines.push('', `Total ${formatRupiah(total)}`);
  lines.push('', ...REMINDER_FOOTER);
  return lines.join('\n');
}

export const NUDGE_FOOTER = 'Balas stop untuk berhenti.';

/**
 * Ajakan mencatat (PR 5). `last` = tanggal catatan terakhir buatan orang itu (null = belum pernah
 * mencatat), `today` = hari ini WIB. Tanpa nominal atau nama apa pun dari data keuangan.
 */
export function buildNudge(last: IsoDate | null, today: IsoDate): string {
  return [
    last === null ? 'Belum ada catatan.' : `Belum ada catatan sejak ${dayLabel(last, today)}.`,
    'Balas satu baris untuk mencatat, misalnya 25rb makan siang. Kalau memang tidak ada pengeluaran, tandai di app.',
    NUDGE_FOOTER,
  ].join('\n');
}
