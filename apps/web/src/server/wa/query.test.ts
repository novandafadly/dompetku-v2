import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const { dayWithWeekday, QUERY_REPLY } = await import('./query');
type AmanData = Parameters<typeof QUERY_REPLY.aman>[1];

const NBSP = '\u00a0';
const rp = (n: string) => `Rp${NBSP}${n}`;

describe('dayWithWeekday', () => {
  it('hari + tanggal, tanpa tahun bila tahun sama dan tanpa "Hari ini"', () => {
    expect(dayWithWeekday('2026-12-23', '2026-12-23')).toBe('Rab, 23 Des');
  });
  it('tahun disebut bila beda dari hari ini', () => {
    expect(dayWithWeekday('2027-01-24', '2026-12-23')).toBe('Min, 24 Jan 2027');
  });
});

describe('QUERY_REPLY.saldo', () => {
  const data = {
    today: '2026-12-23',
    wallets: [
      { name: 'BCA', balance: 3_900_000 },
      { name: 'CIMB', balance: 1_150_000 },
      { name: 'GoPay', balance: 150_000 },
    ],
    total: 5_200_000,
    count: 3,
  };
  it('templat Pribadi persis spesifikasi', () => {
    expect(QUERY_REPLY.saldo('personal', data)).toBe(
      [
        'Saldo operasional Pribadi, Rab, 23 Des',
        `BCA: ${rp('3.900.000')}`,
        `CIMB: ${rp('1.150.000')}`,
        `GoPay: ${rp('150.000')}`,
        `Total: ${rp('5.200.000')}`,
        'Tabungan dan dompet lain ada di app.',
      ].join('\n'),
    );
  });
  it('Bersama memakai label ruang', () => {
    expect(QUERY_REPLY.saldo('shared', data).split('\n')[0]).toBe(
      'Saldo operasional Bersama, Rab, 23 Des',
    );
  });
  it('lebih dari 12 dompet: sisanya dihitung dan total tetap seluruhnya', () => {
    const text = QUERY_REPLY.saldo('personal', {
      ...data,
      wallets: Array.from({ length: 12 }, (_, i) => ({ name: `D${String(i)}`, balance: 1000 })),
      total: 20_000,
      count: 15,
    });
    expect(text).toContain('…dan 3 dompet lain');
    expect(text).toContain(`Total: ${rp('20.000')}`);
  });
  it('saldo minus ditulis dengan tanda minus', () => {
    const text = QUERY_REPLY.saldo('personal', {
      ...data,
      wallets: [{ name: 'BCA', balance: -50_000 }],
      total: -50_000,
      count: 1,
    });
    expect(text).toContain('BCA: \u2212');
  });
});

describe('QUERY_REPLY.aman', () => {
  const base: AmanData = {
    today: '2026-12-23',
    hasWallets: true,
    safe: {
      operasional: 5_200_000,
      billsUntilEom: 1_400_000,
      budgetWajibRemaining: 500_000,
      aman: 3_300_000,
      until: '2027-01-24',
      daysLeft: 33,
      perDay: 100_000,
    },
    pace: { avgDaily: 80_000, overdueBills: 0 },
    hasObligations: true,
  };
  it('aman: templat persis spesifikasi', () => {
    expect(QUERY_REPLY.aman('personal', base)).toBe(
      [
        `Aman dipakai Pribadi: ${rp('3.300.000')}`,
        `Sekitar ${rp('100.000')} per hari untuk 33 hari, sampai Min, 24 Jan 2027.`,
        '',
        `Saldo operasional: ${rp('5.200.000')}`,
        `Tagihan s.d. 24 Jan: ${rp('1.400.000')}`,
        `Sisa anggaran wajib: ${rp('500.000')}`,
      ].join('\n'),
    );
  });
  it('catatan gajian: satu baris per catatan, angka dan status tidak berubah', () => {
    const plain = QUERY_REPLY.aman('personal', base);
    const text = QUERY_REPLY.aman('personal', {
      ...base,
      hints: [{ kind: 'no_budget' }, { kind: 'no_income', days: 2 }],
    });
    expect(text).toContain(
      'Catatan: anggaran periode ini belum diisi (periode lalu ada). Salin di app: Rencana.',
    );
    expect(text).toContain(
      'Catatan: periode baru mulai 2 hari lalu dan belum ada pemasukan tercatat, jadi saldo bisa terlihat kecil.',
    );
    expect(text.replace(/Catatan: .*\n/g, '')).toBe(plain);
  });
  it('per hari sama dengan rata-rata: tetap aman, tanpa peringatan', () => {
    expect(
      QUERY_REPLY.aman('personal', { ...base, pace: { avgDaily: 100_000, overdueBills: 0 } }),
    ).not.toContain('Hati-hati');
  });
  it('Hati-hati: tagihan lewat jatuh tempo menang atas laju belanja', () => {
    const text = QUERY_REPLY.aman('personal', {
      ...base,
      pace: { avgDaily: 120_000, overdueBills: 1 },
    });
    expect(text).toContain('Hati-hati: ada 1 tagihan lewat jatuh tempo.');
    expect(text).not.toContain('rata-rata');
  });
  it('Hati-hati: laju belanja lebih dari jatah harian (Pribadi dan Bersama)', () => {
    const pace = { avgDaily: 120_000, overdueBills: 0 };
    expect(QUERY_REPLY.aman('personal', { ...base, pace })).toContain(
      `Hati-hati: rata-rata belanjamu ${rp('120.000')} per hari, lebih dari jatah harian.`,
    );
    expect(QUERY_REPLY.aman('shared', { ...base, pace })).toContain(
      `Hati-hati: rata-rata belanja bersama ${rp('120.000')} per hari, lebih dari jatah harian.`,
    );
  });
  it('Lewat batas: angka minus, baris per hari hilang, kalimat kartu Beranda', () => {
    const text = QUERY_REPLY.aman('personal', {
      ...base,
      safe: { ...base.safe, aman: -300_000, perDay: -10_000 },
      pace: { avgDaily: 120_000, overdueBills: 2 },
    });
    expect(text.split('\n')[0]).toBe(`Aman dipakai Pribadi: \u2212${rp('300.000')}`);
    expect(text).not.toContain('Sekitar');
    expect(text).not.toContain('Hati-hati');
    expect(text).toContain(
      'Lewat batas: pengeluaran wajib periode ini melebihi saldo operasional.',
    );
  });
  it('Lewat batas tanpa tagihan/anggaran: saldo operasional minus', () => {
    const text = QUERY_REPLY.aman('personal', {
      ...base,
      hasObligations: false,
      safe: {
        ...base.safe,
        operasional: -1000,
        aman: -1000,
        billsUntilEom: 0,
        budgetWajibRemaining: 0,
      },
    });
    expect(text).toContain('Lewat batas: saldo operasional sudah minus.');
    expect(text).not.toContain('Tagihan s.d.');
  });
  it('tanpa tagihan dan anggaran wajib: baris keduanya hilang', () => {
    const text = QUERY_REPLY.aman('personal', {
      ...base,
      hasObligations: false,
      safe: { ...base.safe, billsUntilEom: 0, budgetWajibRemaining: 0 },
    });
    expect(text).not.toContain('Tagihan s.d.');
    expect(text).not.toContain('Sisa anggaran wajib');
    expect(text).toContain('Saldo operasional:');
  });
});

describe('QUERY_REPLY teks tetap', () => {
  it('kasus tepi persis spesifikasi', () => {
    expect(QUERY_REPLY.noWallets('personal')).toBe(
      '❌ Belum ada dompet operasional di ruang Pribadi. Buka app dulu.',
    );
    expect(QUERY_REPLY.noWallets('shared')).toBe(
      '❌ Belum ada dompet operasional di ruang Bersama. Buka app dulu.',
    );
    expect(QUERY_REPLY.unavailable).toBe('⚠️ Belum bisa mengambil angka. Coba lagi sebentar lagi.');
  });
});
