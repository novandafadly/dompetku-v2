import { describe, expect, it } from 'vitest';
import {
  filterParams,
  isFilterActive,
  likePattern,
  parseTransaksiFilter,
  withFilterQuery,
} from './transaksi-filter';

const ID = '11111111-1111-4111-8111-111111111111';

describe('parseTransaksiFilter', () => {
  it('kosong = tidak aktif', () => {
    expect(parseTransaksiFilter({})).toEqual({});
    expect(isFilterActive({})).toBe(false);
  });

  it('membaca semua kunci sah', () => {
    const f = parseTransaksiFilter({
      q: '  makan  ',
      kategori: ID,
      dompet: ID,
      dari: '2026-11-01',
      sampai: '2026-11-15',
    });
    expect(f).toEqual({
      q: 'makan',
      categoryId: ID,
      accountId: ID,
      from: '2026-11-01',
      to: '2026-11-15',
    });
    expect(isFilterActive(f)).toBe(true);
  });

  it('nilai rusak, ganda, atau di luar batas diabaikan tanpa melempar', () => {
    const f = parseTransaksiFilter({
      q: '   ',
      kategori: 'bukan-uuid',
      dompet: ['a', 'b'],
      dari: '2026-02-30',
      sampai: '1999-12-31',
    });
    expect(f).toEqual({});
  });

  it('dari > sampai ditukar; teks cari dipotong 80 karakter', () => {
    const f = parseTransaksiFilter({
      dari: '2026-11-20',
      sampai: '2026-11-05',
      q: 'x'.repeat(200),
    });
    expect(f.from).toBe('2026-11-05');
    expect(f.to).toBe('2026-11-20');
    expect(f.q).toHaveLength(80);
  });
});

describe('likePattern', () => {
  it('% _ \\ dari pengguna menjadi teks biasa', () => {
    expect(likePattern('50%_a\\b')).toBe('%50\\%\\_a\\\\b%');
  });
});

describe('withFilterQuery', () => {
  it('menggabung ke query yang dibawa dan mempertahankannya', () => {
    expect(withFilterQuery('?theme=gelap', { q: 'kopi', from: '2026-11-01' })).toBe(
      '?theme=gelap&q=kopi&dari=2026-11-01',
    );
    expect(withFilterQuery('', {})).toBe('');
    expect([...filterParams({ accountId: ID })]).toEqual([['dompet', ID]]);
  });
});
