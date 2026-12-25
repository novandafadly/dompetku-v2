import { describe, expect, it } from 'vitest';
import { earliestDate } from './earliest-date';

const asal = { name: 'BCA', openedOn: '2026-01-01' } as const;
const baru = { name: 'Dompet Baru', openedOn: '2026-12-10' } as const;

describe('earliestDate', () => {
  it('tanpa tujuan: ikut dompet asal', () => {
    expect(earliestDate(asal, undefined)).toEqual({ min: '2026-01-01', limiting: asal });
  });
  it('tujuan dibuka lebih akhir: ikut tujuan dan menyebut tujuan', () => {
    expect(earliestDate(asal, baru)).toEqual({ min: '2026-12-10', limiting: baru });
  });
  it('tujuan dibuka lebih awal atau sama: ikut asal', () => {
    expect(earliestDate(baru, asal).limiting).toBe(baru);
    expect(earliestDate(asal, { ...asal, name: 'Lain' }).limiting).toBe(asal);
  });
  it('tanpa asal: ikut tujuan; tanpa keduanya: tidak ada batas', () => {
    expect(earliestDate(undefined, baru).min).toBe('2026-12-10');
    expect(earliestDate(undefined, undefined)).toEqual({ min: undefined, limiting: undefined });
  });
});
