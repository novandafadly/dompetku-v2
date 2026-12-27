import { describe, expect, it } from 'vitest';
import { WA_COMMANDS } from '@/features/wa/perintah';
import { parseMessage, type DateSpec, type ParseResult } from './parse';

const MAX = 100_000_000;
const parse = (t: string) => parseMessage(t, { maxAmount: MAX });

const entry = (
  type: 'income' | 'expense',
  amount: number,
  space: 'personal' | 'shared',
  description: string,
): ParseResult => ({ kind: 'entry', type, amount, space, description });

describe('parseMessage: entry', () => {
  it.each<[string, ParseResult]>([
    ['25rb makan siang', entry('expense', 25000, 'personal', 'makan siang')],
    ['makan siang 25rb', entry('expense', 25000, 'personal', 'makan siang')],
    ['+5jt gaji', entry('income', 5000000, 'personal', 'gaji')],
    ['b 80rb belanja', entry('expense', 80000, 'shared', 'belanja')],
    ['Rp 25.000 kopi', entry('expense', 25000, 'personal', 'kopi')],
    ['Rp25rb kopi', entry('expense', 25000, 'personal', 'kopi')],
    ['25k kopi', entry('expense', 25000, 'personal', 'kopi')],
    ['1,5jt servis', entry('expense', 1500000, 'personal', 'servis')],
    ['1.5jt servis', entry('expense', 1500000, 'personal', 'servis')],
    ['KOPI 25000', entry('expense', 25000, 'personal', 'kopi')],
    ['25rb  makan   siang', entry('expense', 25000, 'personal', 'makan siang')],
    ['gaji 5jt', entry('income', 5000000, 'personal', 'gaji')],
    ['terima 200rb', entry('income', 200000, 'personal', 'terima')],
    ['masuk 200rb', entry('income', 200000, 'personal', 'masuk')],
    ['pemasukan 200rb', entry('income', 200000, 'personal', 'pemasukan')],
    ['+ 50rb bonus', entry('income', 50000, 'personal', 'bonus')],
    ['50rb belanja bersama', entry('expense', 50000, 'shared', 'belanja')],
    ['bersama 50rb listrik', entry('expense', 50000, 'shared', 'listrik')],
    ['25rb b kopi', entry('expense', 25000, 'personal', 'b kopi')],
    ['batal 25rb', entry('expense', 25000, 'personal', 'batal')],
    ['b 25rb', entry('expense', 25000, 'shared', '')],
  ])('%j', (input, expected) => {
    expect(parse(input)).toEqual(expected);
  });

  // Satuan terpisah dari angka (spasi di antaranya) tetap bagian nominal.
  it.each<[string, ParseResult]>([
    ['25 rb makan siang', entry('expense', 25000, 'personal', 'makan siang')],
    ['bensin 50 k', entry('expense', 50000, 'personal', 'bensin')],
    ['1 jt servis', entry('expense', 1000000, 'personal', 'servis')],
    ['1,5 jt gaji', entry('income', 1500000, 'personal', 'gaji')],
    ['25 ribu kopi', entry('expense', 25000, 'personal', 'kopi')],
    ['2 juta sewa', entry('expense', 2000000, 'personal', 'sewa')],
    ['25 RB kopi', entry('expense', 25000, 'personal', 'kopi')],
    ['Rp 25 rb kopi', entry('expense', 25000, 'personal', 'kopi')],
    ['+ 50 rb bonus', entry('income', 50000, 'personal', 'bonus')],
    ['b 80 rb belanja', entry('expense', 80000, 'shared', 'belanja')],
    // Satuan tanpa angka di depannya tetap keterangan.
    ['25rb rb kopi', entry('expense', 25000, 'personal', 'rb kopi')],
    ['kopi rb 25rb', entry('expense', 25000, 'personal', 'kopi rb')],
    ['k 25rb', entry('expense', 25000, 'personal', 'k')],
  ])('satuan terpisah %j', (input, expected) => {
    expect(parse(input)).toEqual(expected);
  });

  it('memangkas keterangan ke 200 karakter', () => {
    const r = parse(`25rb ${'a'.repeat(300)}`);
    expect(r.kind).toBe('entry');
    if (r.kind === 'entry') expect(r.description).toHaveLength(200);
  });
});

describe('parseMessage: cancel dan link', () => {
  it.each<[string, ParseResult]>([
    ['batal', { kind: 'cancel' }],
    ['  Batal ', { kind: 'cancel' }],
    ['hubung AB12CD', { kind: 'link', code: 'AB12CD' }],
    ['hubung ab12cd', { kind: 'link', code: 'AB12CD' }],
  ])('%j', (input, expected) => {
    expect(parse(input)).toEqual(expected);
  });
});

describe('parseMessage: reject', () => {
  it.each<[string, string]>([
    ['', 'empty'],
    ['   ', 'empty'],
    ['makan siang', 'no_amount'],
    ['beli 2 kopi 50rb', 'many_amounts'],
    ['jam 7 kopi 20rb', 'many_amounts'],
    ['0 kopi', 'bad_amount'],
    ['-5rb kopi', 'bad_amount'],
    ['1.5.000 x', 'bad_amount'],
    ['25rbu', 'bad_amount'],
    ['1e6 x', 'bad_amount'],
    ['1,25rb x', 'bad_amount'],
    ['Rp.25.00 x', 'bad_amount'],
    ['２５rb kopi', 'bad_amount'],
    ['٢٥٠٠٠ kopi', 'bad_amount'],
    ['200jt x', 'too_large'],
    // Satuan terpisah: bukan satuan dikenal = angka bulat + keterangan; satuan dikenal tetap
    // tunduk pada aturan jumlah angka dan batas nominal.
    ['2 kopi 50 rb', 'many_amounts'],
    ['beli 2 kopi 50 rb', 'many_amounts'],
    ['200 jt x', 'too_large'],
    ['101 juta x', 'too_large'],
    ['1,25 rb x', 'bad_amount'],
    ['1.5.000 rb x', 'bad_amount'],
    // Salah ketik satuan sesudah angka ditolak, tidak dibaca sebagai Rp25 (sama dengan `25rbu`).
    ['25 rbu', 'bad_amount'],
    ['25 rbu kopi', 'bad_amount'],
    ['2 jutaan sewa', 'bad_amount'],
    // Satuan terpisah dengan tanda baca atau akhiran menempel: gagal tertutup, bukan Rp25.
    ['25 rb, makan siang', 'bad_amount'],
    ['50 k.', 'bad_amount'],
    ['50 k,', 'bad_amount'],
    ['bensin 50 k!', 'bad_amount'],
    ['25 ribu.', 'bad_amount'],
    ['25 Rb.', 'bad_amount'],
    ['25 rb-an', 'bad_amount'],
    ['25 rb/porsi', 'bad_amount'],
    ['25 jt;', 'bad_amount'],
    ['25 juta?', 'bad_amount'],
    // Satuan lebar penuh (NFKC = `rb`/`k`) juga ditolak, sama dengan digit lebar penuh.
    ['25 ｒｂ', 'bad_amount'],
    ['25 ＲＢ kopi', 'bad_amount'],
    ['50 ｋ', 'bad_amount'],
    // Karakter format tak terlihat di depan satuan tidak meloloskan Rp25.
    ['25 ​rb kopi', 'bad_amount'],
    // Satuan slang (Jawa/Sunda: rebu, ewu) dan `m` (miliar) sendirian: gagal tertutup.
    ['25 rebu', 'bad_amount'],
    ['25 rebu makan siang', 'bad_amount'],
    ['25 rebuan', 'bad_amount'],
    ['25 ewu', 'bad_amount'],
    ['25 ewu bakso', 'bad_amount'],
    ['2 m', 'bad_amount'],
    ['2 m rumah', 'bad_amount'],
    ['2 m.', 'bad_amount'],
    ['2 M', 'bad_amount'],
    // Miliar/triliun ditulis lengkap atau disingkat `mil`: gagal tertutup, bukan Rp2.
    ['2 miliar', 'bad_amount'],
    ['2 miliar rumah', 'bad_amount'],
    ['2 milyar', 'bad_amount'],
    ['2 mil', 'bad_amount'],
    ['2 mil.', 'bad_amount'],
    ['1 triliun', 'bad_amount'],
    ['1 trilyun', 'bad_amount'],
    ['2 Miliar', 'bad_amount'],
    // Huruf mirip dari aksara lain (Kiril, Yunani) dan huruf beraksen: gagal tertutup.
    ['25 рб', 'bad_amount'],
    ['25 РБ kopi', 'bad_amount'],
    ['50 к', 'bad_amount'],
    ['50 К kopi', 'bad_amount'],
    ['2 м', 'bad_amount'],
    ['25 ребу', 'bad_amount'],
    ['25 еву', 'bad_amount'],
    ['50 κ', 'bad_amount'],
    ['25 ríbu', 'bad_amount'],
    ['25 rìbu kopi', 'bad_amount'],
    ['25 r̈b', 'bad_amount'],
    ['2 ĵt', 'bad_amount'],
    ['50 ḱ', 'bad_amount'],
  ])('%j -> %s', (input, reason) => {
    expect(parse(input)).toEqual({ kind: 'reject', reason });
  });
});

describe('parseMessage: satuan terpisah, batas aturan', () => {
  // Hanya token tepat sesudah angka yang dicek; satuan persis lalu kata keterangan biasa tetap
  // jalan, termasuk kata yang kebetulan diawali huruf satuan.
  it.each<[string, ParseResult]>([
    ['25 rb ketupat', entry('expense', 25000, 'personal', 'ketupat')],
    ['50 k kopi', entry('expense', 50000, 'personal', 'kopi')],
    ['50 k rbt', entry('expense', 50000, 'personal', 'rbt')],
    ['1 jt jutawan', entry('expense', 1000000, 'personal', 'jutawan')],
    ['25 rb rb.', entry('expense', 25000, 'personal', 'rb.')],
    // `k` diikuti huruf bukan satuan: angka polos kecil, ambigu (Rp50 atau Rp50.000) -> ditolak.
    ['50 kopi', { kind: 'reject', reason: 'ambiguous_amount', amount: 50 }],
    ['50 ke pasar', { kind: 'reject', reason: 'ambiguous_amount', amount: 50 }],
    // `m` diikuti huruf bukan satuan (hanya `m` sendirian yang ditolak): kata keterangan biasa.
    ['2 mie', { kind: 'reject', reason: 'ambiguous_amount', amount: 2 }],
    ['2 mie ayam 25 rb', { kind: 'reject', reason: 'many_amounts' }],
    ['25 rb mie ayam', entry('expense', 25000, 'personal', 'mie ayam')],
    ['3 martabak', { kind: 'reject', reason: 'ambiguous_amount', amount: 3 }],
    ['5 meter', { kind: 'reject', reason: 'ambiguous_amount', amount: 5 }],
    ['100 meja', { kind: 'reject', reason: 'ambiguous_amount', amount: 100 }],
    // `mil` hanya sendirian; kata lain yang diawali `mil` tetap keterangan.
    ['3 milo', { kind: 'reject', reason: 'ambiguous_amount', amount: 3 }],
    ['2 tri', { kind: 'reject', reason: 'ambiguous_amount', amount: 2 }],
    ['15 rb makan', entry('expense', 15000, 'personal', 'makan')],
    // Kata Kiril/aksen yang tidak diawali satuan tetap keterangan.
    ['5 кофе', { kind: 'reject', reason: 'ambiguous_amount', amount: 5 }],
    ['5 café', { kind: 'reject', reason: 'ambiguous_amount', amount: 5 }],
  ])('%j', (input, expected) => {
    expect(parse(input)).toEqual(expected);
  });

  // Properti: token mirip satuan tepat sesudah angka tidak pernah menghasilkan nominal < 1000.
  const ADVERSARIAL = [
    '25 rb,',
    '25 rb, makan',
    '25 rb.',
    '25 rb..',
    '25 rb!',
    '25 rb?',
    '25 rb:',
    '25 rb;',
    '25 rb-an',
    '25 rb/porsi',
    '25 rb)',
    '25 rb"',
    "25 rb'",
    '25 rbu',
    '25 rbx kopi',
    '25 ribu.',
    '25 ribuan',
    '25 rib',
    '25 jut',
    '2 jt.',
    '2 juta,',
    '2 jutaan',
    '50 k.',
    '50 k,',
    '50 k!',
    '50 k-an',
    '50 k2',
    '50 k)',
    '25 ｒｂ',
    '25 Ｒｂ.',
    '50 ｋ',
    '50 ｋ.',
    '25 ​rb',
    '25 ⁠k',
    'Rp 25 rb,',
    '+ 25 rb.',
    'b 25 rb, belanja',
    '1,5 jt.',
    '25 rebu',
    '25 rebuan',
    '25 ewu',
    '25 ewuan',
    '2 m',
    '2 m,',
    '25 рб',
    '25 рб.',
    '50 к',
    '50 к,',
    '2 м',
    '25 ríbu',
    '25 ŕb',
    '50 κ',
    '2 miliar',
    '2 milyar',
    '2 mil',
    '1 triliun',
    '1 trilyun',
  ];
  it.each(ADVERSARIAL)('%j tidak tercatat < Rp1.000', (input) => {
    const r = parse(input);
    if (r.kind === 'entry') expect(r.amount).toBeGreaterThanOrEqual(1000);
    else expect(r.kind).toBe('reject');
  });
});

describe('parseMessage: penanda dompet @nama', () => {
  const walletEntry = (
    description: string,
    wallet: string,
    over: Partial<Extract<ParseResult, { kind: 'entry' }>> = {},
  ): ParseResult => ({
    kind: 'entry',
    type: 'expense',
    amount: 23000,
    space: 'personal',
    description,
    wallet,
    ...over,
  });

  it.each<[string, ParseResult]>([
    ['makan siang padang 23rb @cimb', walletEntry('makan siang padang', 'cimb')],
    ['@cimb makan siang padang 23rb', walletEntry('makan siang padang', 'cimb')],
    ['makan siang @cimb padang 23rb', walletEntry('makan siang padang', 'cimb')],
    ['23rb @cimb', walletEntry('', 'cimb')],
    ['makan @CIMB 23rb', walletEntry('makan', 'cimb')],
    ['makan 23rb @cimb.', walletEntry('makan', 'cimb')],
    ['makan 23rb @cimb,', walletEntry('makan', 'cimb')],
    ['makan 23rb @bca-syariah', walletEntry('makan', 'bca-syariah')],
    ['makan 23rb @bca2', walletEntry('makan', 'bca2')],
    ['makan 23rb @kas_kantor', walletEntry('makan', 'kas_kantor')],
    ['makan 23rb @dompetku', walletEntry('makan', 'dompetku')],
    ['makan 23 rb @cimb', walletEntry('makan', 'cimb')],
    ['makan 23 @cimb rb', walletEntry('makan', 'cimb')], // penanda tidak memutus angka + satuan
    ['makan Rp @cimb 23.000', walletEntry('makan', 'cimb')],
    ['makan Rp @bca2 23.000', walletEntry('makan', 'bca2')],
    ['b 23rb makan @cimb', walletEntry('makan', 'cimb', { space: 'shared' })],
    ['makan bersama 23rb @cimb', walletEntry('makan', 'cimb', { space: 'shared' })],
    ['+23rb gaji @cimb', walletEntry('gaji', 'cimb', { type: 'income' })],
    ['makan 23rb @kantor', walletEntry('makan', 'kantor')],
  ])('%j', (input, expected) => {
    expect(parse(input)).toEqual(expected);
  });

  it('tanpa penanda: hasil tidak memuat kunci wallet', () => {
    const r = parse('25rb makan siang');
    expect(r).toEqual(entry('expense', 25000, 'personal', 'makan siang'));
    expect('wallet' in r).toBe(false);
  });

  it('@ yang bukan penanda tetap keterangan', () => {
    expect(parse('kirim ke budi@gmail.com 25rb')).toEqual(
      entry('expense', 25000, 'personal', 'kirim ke budi@gmail.com'),
    );
    expect(parse('25rb bayar @ warung')).toEqual(
      entry('expense', 25000, 'personal', 'bayar @ warung'),
    );
    expect(parse('25rb @')).toEqual(entry('expense', 25000, 'personal', '@'));
  });

  it('penanda tidak dibaca sebagai nominal atau satuan', () => {
    expect(parse('@k 25rb')).toEqual(walletEntry('', 'k', { amount: 25000 }));
    expect(parse('25000 @rb')).toEqual(walletEntry('', 'rb', { amount: 25000 }));
    expect(parse('@2 25rb')).toEqual(walletEntry('', '2', { amount: 25000 }));
  });

  it('dua penanda = many_wallets (gagal tertutup, juga bila sama)', () => {
    expect(parse('25rb makan @cimb @bca')).toEqual({ kind: 'reject', reason: 'many_wallets' });
    expect(parse('25rb makan @cimb @cimb')).toEqual({ kind: 'reject', reason: 'many_wallets' });
  });

  it.each(['25rb makan @cimb,x', '25rb makan @@cimb', '25rb makan @c!mb', '25rb makan @~cimb'])(
    '%j penanda rusak = bad_wallet',
    (input) => {
      expect(parse(input)).toEqual({ kind: 'reject', reason: 'bad_wallet' });
    },
  );

  it('penanda lebih panjang dari nama dompet (60) = bad_wallet, tanpa regex mahal', () => {
    expect(parse(`25rb makan @${'a'.repeat(60)}`)).toMatchObject({
      kind: 'entry',
      wallet: 'a'.repeat(60),
    });
    expect(parse(`25rb makan @${'a'.repeat(61)}`)).toEqual({
      kind: 'reject',
      reason: 'bad_wallet',
    });
    const t0 = performance.now();
    expect(parse(`25rb makan @${'.,'.repeat(30_000)}x`)).toEqual({
      kind: 'reject',
      reason: 'bad_wallet',
    });
    expect(performance.now() - t0).toBeLessThan(200);
  });

  it('galat nominal didahulukan dari galat penanda', () => {
    expect(parse('makan @cimb')).toEqual({ kind: 'reject', reason: 'no_amount' });
    expect(parse('makan 2 3 @cimb @bca')).toEqual({ kind: 'reject', reason: 'many_amounts' });
    expect(parse('makan 200jt @cimb')).toEqual({ kind: 'reject', reason: 'too_large' });
  });

  it('batal dan hubung tidak menerima penanda', () => {
    expect(parse('batal @cimb').kind).toBe('reject');
    expect(parse('hubung ABC123 @cimb').kind).toBe('reject');
  });
});

describe('parseMessage: tanggal', () => {
  const dated = (
    description: string,
    date: DateSpec,
    over: Partial<Extract<ParseResult, { kind: 'entry' }>> = {},
  ): ParseResult => ({
    kind: 'entry',
    type: 'expense',
    amount: 23000,
    space: 'personal',
    description,
    date,
    ...over,
  });
  const ago1 = { kind: 'ago', days: 1 } as const;

  it.each<[string, ParseResult]>([
    ['makan 23rb kemarin', dated('makan', ago1)],
    ['kemarin makan 23rb', dated('makan', ago1)],
    ['makan kmrn 23rb', dated('makan', ago1)],
    ['makan kemaren 23rb', dated('makan', ago1)],
    ['Makan 23rb KEMARIN.', dated('makan', ago1)],
    ['makan 23rb tgl 9', dated('makan', { kind: 'day', day: 9 })],
    ['makan 23rb tanggal 9', dated('makan', { kind: 'day', day: 9 })],
    ['tgl 09 makan 23rb', dated('makan', { kind: 'day', day: 9 })],
    ['makan 23rb tgl 9/11', dated('makan', { kind: 'dm', day: 9, month: 11 })],
    ['makan 23rb tgl 9-11', dated('makan', { kind: 'dm', day: 9, month: 11 })],
    ['makan 23rb tgl 9/11.', dated('makan', { kind: 'dm', day: 9, month: 11 })],
    ['makan 23rb tgl 9/11/2025', dated('makan', { kind: 'full', year: 2025, month: 11, day: 9 })],
    ['makan 23rb tgl 9-11-25', dated('makan', { kind: 'full', year: 2025, month: 11, day: 9 })],
    ['makan 23rb tgl 2025-11-09', dated('makan', { kind: 'full', year: 2025, month: 11, day: 9 })],
    ['makan 23rb 2025-11-09', dated('makan', { kind: 'full', year: 2025, month: 11, day: 9 })],
    ['makan 23rb tgl 9 nov', dated('makan', { kind: 'dm', day: 9, month: 11 })],
    ['makan 23rb tgl 9 November', dated('makan', { kind: 'dm', day: 9, month: 11 })],
    ['makan 23rb tgl 3 agu', dated('makan', { kind: 'dm', day: 3, month: 8 })],
    ['makan 23rb tgl 3 mei', dated('makan', { kind: 'dm', day: 3, month: 5 })],
    ['makan 23rb tgl 29/2', dated('makan', { kind: 'dm', day: 29, month: 2 })],
    ['makan tgl 9 23rb', dated('makan', { kind: 'day', day: 9 })],
    [
      'b 23rb makan tgl 9/11',
      dated('makan', { kind: 'dm', day: 9, month: 11 }, { space: 'shared' }),
    ],
    ['+23rb gaji tgl 25', dated('gaji', { kind: 'day', day: 25 }, { type: 'income' })],
    ['makan 23rb @cimb kemarin', dated('makan', ago1, { wallet: 'cimb' })],
  ])('%j', (input, expected) => {
    expect(parse(input)).toEqual(expected);
  });

  it('tahun sesudah nama bulan ditolak (bad_date), bukan dibaca sebagai nominal', () => {
    expect(parse('makan siang tgl 9 nov 2025')).toEqual({ kind: 'reject', reason: 'bad_date' });
    expect(parse('25rb makan tgl 9 nov 2025')).toEqual({ kind: 'reject', reason: 'bad_date' });
    expect(parse('25rb makan tgl 9 nov 1999')).toEqual({ kind: 'reject', reason: 'bad_date' });
    // angka lain sesudah bulan tetap nominal; YEAR_RE hanya persis 4 digit 19xx/20xx
    expect(parse('tgl 9 nov 2500')).toMatchObject({ amount: 2500 });
    expect(parse('tgl 9 nov 2025rb')).toMatchObject({ amount: 2_025_000 });
    expect(parse('tgl 9 2000')).toMatchObject({ amount: 2000, date: { kind: 'day', day: 9 } });
    expect(parse('tgl 9 2025')).toMatchObject({ amount: 2025, date: { kind: 'day', day: 9 } });
    expect(parse('2000 makan tgl 9 nov')).toMatchObject({
      amount: 2000,
      date: { kind: 'dm', day: 9, month: 11 },
    });
    expect(parse('tgl 9 nov 25000')).toMatchObject({
      amount: 25000,
      date: { kind: 'dm', day: 9, month: 11 },
    });
  });

  it('kemarin lusa / kemarin dulu = H-2; kata lain sesudah kemarin tetap keterangan', () => {
    expect(parse('makan 23rb kemarin lusa')).toEqual(dated('makan', { kind: 'ago', days: 2 }));
    expect(parse('makan 23rb kmrn dulu')).toEqual(dated('makan', { kind: 'ago', days: 2 }));
    expect(parse('makan 23rb kemarin siang')).toEqual(dated('makan siang', ago1));
  });

  it('nama bulan dicari sebagai properti sendiri (constructor, __proto__ bukan bulan)', () => {
    expect(parse('25rb tgl 5 constructor')).toEqual(
      dated('constructor', { kind: 'day', day: 5 }, { amount: 25000 }),
    );
    expect(parse('25rb tgl 5 __proto__')).toMatchObject({
      kind: 'entry',
      date: { kind: 'day', day: 5 },
    });
  });

  it('kata sesudah tgl-hari yang bukan bulan tetap keterangan', () => {
    expect(parse('makan 23rb tgl 9 xyz')).toEqual(dated('makan xyz', { kind: 'day', day: 9 }));
  });

  it('tanpa tanggal: tidak ada kunci date', () => {
    expect('date' in parse('25rb makan siang')).toBe(false);
  });

  it('angka tanggal tidak dihitung sebagai nominal', () => {
    expect(parse('tgl 9 25rb')).toMatchObject({ amount: 25000, date: { kind: 'day', day: 9 } });
    expect(parse('25rb tgl 9/11')).toMatchObject({ amount: 25000 });
    expect(parse('25 rb tgl 9/11')).toMatchObject({ amount: 25000 });
    expect(parse('tgl 9 rp25')).toMatchObject({ amount: 25, date: { kind: 'day', day: 9 } });
  });

  it('nominal sesudah tgl-hari tetap nominal, bukan bagian tanggal (tgl 9 2000 = Rp2000 tgl 9)', () => {
    expect(parse('tgl 9 2000')).toMatchObject({ amount: 2000, date: { kind: 'day', day: 9 } });
  });

  it('pecahan tanpa tgl bukan tanggal (gagal tertutup sebagai nominal)', () => {
    expect(parse('makan 1/2 porsi 25rb')).toEqual({ kind: 'reject', reason: 'many_amounts' });
    expect(parse('25rb makan 9/11').kind).toBe('reject');
  });

  it.each([
    'makan 23rb tgl',
    'makan 23rb tgl abc',
    'makan 23rb tgl 0',
    'makan 23rb tgl 32',
    'makan 23rb tgl 31/4',
    'makan 23rb tgl 30/2',
    'makan 23rb tgl 9/13',
    'makan 23rb tgl 9/0',
    'makan 23rb tgl 29/2/2025',
    'makan 23rb tgl 2025-02-30',
    'makan 23rb tgl 9/11/20255',
    'makan 23rb tgl 9//11',
    'makan 23rb tgl ' + 'a'.repeat(5000),
  ])('%j tanggal rusak = bad_date', (input) => {
    expect(parse(input)).toEqual({ kind: 'reject', reason: 'bad_date' });
  });

  it('dua tanggal = many_dates (juga bila sama)', () => {
    expect(parse('makan 23rb kemarin tgl 9')).toEqual({ kind: 'reject', reason: 'many_dates' });
    expect(parse('makan 23rb kemarin kmrn')).toEqual({ kind: 'reject', reason: 'many_dates' });
    expect(parse('makan 23rb tgl 9 tgl 9')).toEqual({ kind: 'reject', reason: 'many_dates' });
  });

  it('galat tanggal didahulukan dari galat nominal; batal/hubung tidak menerima tanggal', () => {
    expect(parse('makan kemarin')).toEqual({ kind: 'reject', reason: 'no_amount' });
    expect(parse('batal kemarin').kind).toBe('reject');
  });

  it('kata mirip bukan tanggal: tgl di dalam kata, kemarinan', () => {
    expect(parse('25rb mintgl 9')).toMatchObject({ kind: 'reject' });
    expect(parse('25rb kemarinan')).toEqual(entry('expense', 25000, 'personal', 'kemarinan'));
  });

  it('tidak lambat pada token panjang', () => {
    const t0 = performance.now();
    parse(`25rb tgl ${'.'.repeat(60_000)}`);
    parse(`25rb ${'9/'.repeat(30_000)}`);
    expect(performance.now() - t0).toBeLessThan(300);
  });
});

describe('parseMessage: perintah baca saldo dan aman', () => {
  const q = (what: 'saldo' | 'aman', space: 'personal' | 'shared'): ParseResult => ({
    kind: 'query',
    what,
    space,
  });
  it.each<[string, ParseResult]>([
    ['saldo', q('saldo', 'personal')],
    ['aman', q('aman', 'personal')],
    ['SALDO', q('saldo', 'personal')],
    ['  Aman  ', q('aman', 'personal')],
    ['saldo?', q('saldo', 'personal')],
    ['aman ?', q('aman', 'personal')],
    ['aman??', q('aman', 'personal')],
    ['saldo bersama', q('saldo', 'shared')],
    ['Saldo Bersama?', q('saldo', 'shared')],
    ['b saldo', q('saldo', 'shared')],
    ['B SALDO', q('saldo', 'shared')],
    ['aman bersama', q('aman', 'shared')],
    ['b aman', q('aman', 'shared')],
    ['b aman?', q('aman', 'shared')],
  ])('%j = perintah', (text, expected) => {
    expect(parse(text)).toEqual(expected);
  });

  it.each([
    '25rb saldo gopay',
    'saldo 25rb',
    'saldo gopay',
    'aman 25rb',
    'saldo bersama 25rb',
    'saldo @cimb',
    'b saldo bersama',
    'bersama saldo',
    'saldo kantor',
    'saldoku',
    'amanah',
    'cek saldo',
    'saldo.',
  ])('%j bukan perintah', (text) => {
    expect(parse(text).kind).not.toBe('query');
  });

  it('25rb saldo gopay tetap pengeluaran Rp 25.000 berketerangan "saldo gopay"', () => {
    expect(parse('25rb saldo gopay')).toEqual(entry('expense', 25000, 'personal', 'saldo gopay'));
  });

  it('b saldo 25rb tetap catatan Bersama', () => {
    expect(parse('b 25rb saldo')).toEqual(entry('expense', 25000, 'shared', 'saldo'));
  });
});

describe('parseMessage: perintah stop (pengingat)', () => {
  it.each(['stop', 'STOP', 'Stop', '  stop  ', 'sTop\n', 'stop'])(
    '%j = stop, huruf besar dan spasi tepi diabaikan',
    (input) => {
      expect(parse(input)).toEqual({ kind: 'stop' });
    },
  );
  it.each([
    'stop kontak',
    '25rb stop kontak',
    'stop 25rb',
    'stop!',
    'stop?',
    'berhenti',
    'stopp',
    'stop pengingat',
    '@stop',
    'b stop',
  ])('%j bukan stop', (input) => {
    expect(parse(input).kind).not.toBe('stop');
  });
  it('catatan yang memuat kata stop tetap pengeluaran', () => {
    expect(parse('25rb stop kontak')).toEqual(entry('expense', 25000, 'personal', 'stop kontak'));
  });
});

describe('parseMessage: nominal ambigu, kata pemasukan, transfer', () => {
  it.each(['50 kopi', '+50 bonus', '999 parkir', 'bensin 50', '5 meter'])(
    '%j ditolak ambiguous_amount',
    (input) => {
      expect(parse(input)).toMatchObject({ kind: 'reject', reason: 'ambiguous_amount' });
    },
  );

  it.each([
    ['rp500 parkir', 500],
    ['rp 500 parkir', 500],
    ['500rb parkir', 500000],
    ['1.000 parkir', 1000],
    ['500k parkir', 500000],
  ])('%j diterima', (input, amount) => {
    expect(parse(input)).toMatchObject({ kind: 'entry', amount });
  });

  it.each([
    ['bonus 2jt', 'income'],
    ['thr 1jt', 'income'],
    ['gajian 5jt', 'income'],
    ['refund 50rb', 'income'],
    ['cashback 10rb', 'income'],
    ['bayar gaji mbak 1,5jt', 'expense'],
    ['tiket masuk ancol 50rb', 'expense'],
    ['beli bonus card 50rb', 'expense'],
    ['parkir masuk mall 5rb', 'expense'],
    ['tol masuk 20rb', 'expense'],
    ['+50rb bayar hutang', 'income'],
    ['+ 50rb gaji', 'income'],
    ['b + 50rb gaji', 'income'],
    ['25.000 kopi + roti', 'expense'],
    ['25.000 kopi +', 'expense'],
  ])('%j = %s', (input, type) => {
    expect(parse(input)).toMatchObject({ kind: 'entry', type });
  });

  it('+ mandiri di tengah tetap masuk keterangan', () => {
    expect(parse('25.000 kopi + roti')).toMatchObject({ description: 'kopi + roti' });
  });

  it.each(['transfer 500rb ke gopay', 'tf mama 500rb', 'pindah 1jt', 'topup game 50rb'])(
    '%j membawa transferWord',
    (input) => {
      expect(parse(input)).toMatchObject({ kind: 'entry', transferWord: true });
    },
  );

  it('tanpa kata transfer kunci transferWord tidak ada', () => {
    expect(parse('25rb makan')).not.toHaveProperty('transferWord');
  });

  it('tarik tunai ditolak', () => {
    expect(parse('tarik tunai 500rb')).toEqual({ kind: 'reject', reason: 'transfer' });
  });
});

describe('parseMessage: bantuan dan ubah', () => {
  it.each(['bantuan', 'menu', 'help', 'halo', 'BANTUAN', '  Halo  ', 'halo!', 'help?', 'menu.'])(
    '"%s" = help',
    (t) => {
      expect(parse(t)).toEqual({ kind: 'help' });
    },
  );
  it.each(['halo kopi 25rb', 'bantuan 25rb', 'menu makan 10rb', 'helpdesk 30rb', 'halo semua'])(
    '"%s" bukan help',
    (t) => {
      expect(parse(t).kind).not.toBe('help');
    },
  );
  it.each([
    'ubah jadi 30rb',
    'ganti jadi 30rb',
    'ganti nominal 30rb',
    'Ubah  Jadi 30rb',
    'ubah jadi',
  ])('"%s" ditolak edit_unsupported', (t) => {
    expect(parse(t)).toEqual({ kind: 'reject', reason: 'edit_unsupported' });
  });
  it.each(['ganti oli 150rb', 'ganti ban 200rb', 'ubah warna 50rb', 'ganti jadinya 20rb'])(
    '"%s" tetap catatan',
    (t) => {
      expect(parse(t).kind).toBe('entry');
    },
  );
});

describe('WA_COMMANDS (balasan bantuan dan halaman WhatsApp) cocok dengan parser', () => {
  const EXPECTED: Record<string, (r: ParseResult) => boolean> = {
    '25rb makan siang': (r) => r.kind === 'entry' && r.type === 'expense' && r.space === 'personal',
    '+5jt gaji': (r) => r.kind === 'entry' && r.type === 'income',
    'makan siang 23rb @cimb': (r) => r.kind === 'entry' && r.wallet === 'cimb',
    '25rb makan kemarin': (r) => r.kind === 'entry' && r.date?.kind === 'ago',
    'b 25rb makan': (r) => r.kind === 'entry' && r.space === 'shared',
    saldo: (r) => r.kind === 'query' && r.what === 'saldo',
    aman: (r) => r.kind === 'query' && r.what === 'aman',
    batal: (r) => r.kind === 'cancel',
    stop: (r) => r.kind === 'stop',
  };
  it('setiap contoh punya pemeriksaan, dan lolos', () => {
    expect(WA_COMMANDS.map((c) => c.contoh).sort()).toEqual(Object.keys(EXPECTED).sort());
    for (const c of WA_COMMANDS) expect(EXPECTED[c.contoh]?.(parse(c.contoh))).toBe(true);
  });
  it('tanggal "tgl 9" dan "tgl 9/11" yang disebut di penjelasan juga terbaca', () => {
    expect(parse('25rb makan tgl 9')).toMatchObject({ kind: 'entry', date: { kind: 'day' } });
    expect(parse('25rb makan tgl 9/11')).toMatchObject({ kind: 'entry', date: { kind: 'dm' } });
    expect(parse('saldo bersama')).toMatchObject({ kind: 'query', space: 'shared' });
    expect(parse('aman bersama')).toMatchObject({ kind: 'query', space: 'shared' });
  });
});
