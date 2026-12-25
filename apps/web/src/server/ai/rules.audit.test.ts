import { describe, expect, it } from 'vitest';
import { EVAL_CATEGORIES, EVAL_TODAY, EVAL_WALLETS } from './eval-cases';
import { parseByRules } from './rules';

const run = (text: string, wallets = EVAL_WALLETS) =>
  parseByRules({ text, today: EVAL_TODAY, wallets, categories: EVAL_CATEGORIES });

describe('Ketik cepat: nominal ambigu (audit OP-03)', () => {
  it.each(['bensin 50', '50 kopi', '+50 bonus'])('%j ditolak keras, tanpa AI', (text) => {
    expect(run(text)).toMatchObject({ ok: false, reason: 'ambiguous_amount', hardReject: true });
  });
  it('menyimpan nominal polos untuk kalimat penolakan', () => {
    expect(run('bensin 50')).toMatchObject({ amount: 50 });
  });
  it('rp500 parkir tetap diterima', () => {
    expect(run('parkir rp500')).toMatchObject({ ok: true, entry: { amount: 500 } });
  });
});

describe('Ketik cepat: kata pemasukan vs belanja (audit OP-04)', () => {
  it.each([
    ['bonus 2jt', 'income'],
    ['bayar gaji mbak 1,5jt', 'expense'],
    ['tiket masuk ancol 50rb', 'expense'],
    ['parkir masuk mall 5rb', 'expense'],
    ['terima gaji 5jt', 'income'],
    ['25.000 kopi + roti', 'expense'],
  ])('%j = %s', (text, type) => {
    expect(run(text)).toMatchObject({ ok: true, entry: { type } });
  });
});

describe('Ketik cepat: transfer dan dompet sebagian (audit QP-04)', () => {
  it('transfer 100rb ke gopay tidak diisi sebagai pengeluaran', () => {
    expect(run('transfer 100rb ke gopay')).toMatchObject({
      ok: false,
      reason: 'transfer',
      hardReject: true,
    });
  });
  it('tarik tunai ditolak', () => {
    expect(run('tarik tunai 500rb')).toMatchObject({ ok: false, reason: 'transfer' });
  });
  it('tf mama 500rb (tanpa dompet sendiri) tetap pengeluaran', () => {
    expect(run('tf mama 500rb')).toMatchObject({ ok: true, entry: { type: 'expense' } });
  });
  it('sebagian nama dipakai hanya bila tepat satu dompet cocok', () => {
    const wallets = [
      { id: 'a', name: 'Dompet Harian', pocket: 'operasional' as const },
      { id: 'b', name: 'Tabungan Liburan', pocket: 'tabungan' as const },
    ];
    expect(run('makan 25rb harian', wallets)).toMatchObject({
      ok: true,
      entry: { accountId: 'a' },
    });
  });
  it('sebagian nama yang cocok dua dompet = ambigu, tidak ditebak', () => {
    const wallets = [
      { id: 'a', name: 'Dompet Harian', pocket: 'operasional' as const },
      { id: 'b', name: 'Dompet Cadangan', pocket: 'operasional' as const },
    ];
    expect(run('makan 25rb dompet', wallets)).toMatchObject({
      ok: true,
      confidence: 'low',
      entry: { accountId: null },
    });
  });
});
