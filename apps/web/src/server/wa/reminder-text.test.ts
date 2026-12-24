import type { IsoDate, Rupiah } from '@dompetku/domain';
import { describe, expect, it } from 'vitest';
import {
  buildBillsReminder as build,
  buildNudge,
  REMINDER_FOOTER,
  type ReminderBill,
} from './reminder-text';

const d = (s: string): IsoDate => s;
const rp = (n: number): Rupiah => n;
/** formatRupiah memakai spasi tanpa putus; tes membandingkan dengan spasi biasa. */
const strip = (t: string | null) => (t ?? '').replaceAll('\u00a0', ' ');
const buildBillsReminder = (...a: Parameters<typeof build>) => {
  const r = build(...a);
  return r === null ? null : strip(r);
};
const footer = REMINDER_FOOTER.join('\n');

function bill(
  over: Partial<ReminderBill> & Pick<ReminderBill, 'name' | 'dueOn' | 'daysUntil'>,
): ReminderBill {
  return { space: 'shared', amount: rp(1000), ...over };
}

describe('buildBillsReminder', () => {
  it('tanpa tagihan: null (pesan tidak dikirim)', () => {
    expect(buildBillsReminder([], null)).toBeNull();
  });

  it('satu tagihan besok', () => {
    const text = buildBillsReminder(
      [bill({ name: 'Internet', amount: rp(350_000), dueOn: d('2027-01-03'), daysUntil: 1 })],
      rp(350_000),
    );
    expect(text).toBe(
      [
        'Besok (Min, 3 Jan) jatuh tempo:',
        'Internet Rp 350.000 · Bersama',
        '',
        'Bayar lewat Rencana > Tagihan di app. Kalau diketik di sini, tagihannya tetap terbuka.',
        'Balas stop untuk berhenti.',
      ].join('\n'),
    );
  });

  it('satu tagihan hari ini dan satu yang sudah lewat', () => {
    expect(
      buildBillsReminder(
        [bill({ name: 'Listrik', space: 'personal', dueOn: d('2027-01-02'), daysUntil: 0 })],
        rp(1000),
      ),
    ).toContain('Hari ini (Sab, 2 Jan) jatuh tempo:\nListrik Rp 1.000 · Pribadi');
    expect(
      buildBillsReminder([bill({ name: 'Kos', dueOn: d('2026-12-26'), daysUntil: -7 })], rp(1000)),
    ).toContain('Lewat jatuh tempo sejak Sab, 26 Des 2026:\nKos Rp 1.000 · Bersama');
  });

  it('beberapa tagihan: dikelompokkan, total dari SQL, dua baris penutup yang sama', () => {
    const text = buildBillsReminder(
      [
        bill({
          name: 'Kos',
          space: 'personal',
          amount: rp(1_500_000),
          dueOn: d('2027-01-01'),
          daysUntil: -1,
        }),
        bill({ name: 'Listrik', amount: rp(420_000), dueOn: d('2027-01-02'), daysUntil: 0 }),
        bill({ name: 'Internet', amount: rp(350_000), dueOn: d('2027-01-03'), daysUntil: 1 }),
      ],
      rp(2_270_000),
    );
    expect(text).toBe(
      [
        '3 tagihan menunggu, Sab, 2 Jan',
        '',
        'Lewat jatuh tempo',
        '- Kos Rp 1.500.000 · Pribadi · sejak Jum, 1 Jan',
        '',
        'Hari ini',
        '- Listrik Rp 420.000 · Bersama',
        '',
        'Besok',
        '- Internet Rp 350.000 · Bersama',
        '',
        'Total Rp 2.270.000',
        '',
        footer,
      ].join('\n'),
    );
  });

  it('lebih dari 10: sepuluh pertama lalu "dan N lainnya di app", total tetap seluruhnya', () => {
    const bills = Array.from({ length: 13 }, (_, i) =>
      bill({ name: `Tagihan ${String(i + 1)}`, dueOn: d('2027-01-03'), daysUntil: 1 }),
    );
    const text = buildBillsReminder(bills, rp(13_000)) ?? '';
    expect(text).toContain('13 tagihan menunggu, Sab, 2 Jan');
    expect(text).toContain('- Tagihan 10 Rp 1.000');
    expect(text).not.toContain('Tagihan 11');
    expect(text).toContain('dan 3 lainnya di app');
    expect(text).toContain('Total Rp 13.000');
  });

  it('nominal disembunyikan: tanpa angka dan tanpa baris total', () => {
    const text =
      buildBillsReminder(
        [
          bill({ name: 'Listrik', amount: null, dueOn: d('2027-01-02'), daysUntil: 0 }),
          bill({ name: 'Internet', amount: null, dueOn: d('2027-01-03'), daysUntil: 1 }),
        ],
        null,
      ) ?? '';
    expect(text).toContain('- Listrik · Bersama');
    expect(text).not.toMatch(/Rp|Total/);
    const one = buildBillsReminder(
      [bill({ name: 'Internet', amount: null, dueOn: d('2027-01-03'), daysUntil: 1 })],
      null,
    );
    expect(one).toContain('Internet · Bersama');
    expect(one).not.toMatch(/Rp/);
  });
});

describe('buildNudge', () => {
  it('dengan catatan terakhir: persis tiga baris desain', () => {
    expect(buildNudge(d('2026-12-21'), d('2026-12-24'))).toBe(
      [
        'Belum ada catatan sejak Sen, 21 Des.',
        'Balas satu baris untuk mencatat, misalnya 25rb makan siang. Kalau memang tidak ada pengeluaran, tandai di app.',
        'Balas stop untuk berhenti.',
      ].join('\n'),
    );
  });
  it('tahun lain ikut ditulis; belum pernah mencatat: tanpa tanggal', () => {
    expect(buildNudge(d('2025-12-21'), d('2026-12-24'))).toContain('sejak Min, 21 Des 2025.');
    const never = buildNudge(null, d('2026-12-24'));
    expect(never.split('\n')[0]).toBe('Belum ada catatan.');
    expect(never).not.toMatch(/Rp|sejak/);
  });
});
