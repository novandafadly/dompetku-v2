import { describe, expect, it } from 'vitest';
import { reasonLabel } from './copy';

describe('reasonLabel', () => {
  it('kalimat mengikuti siapa yang menutup', () => {
    expect(reasonLabel('left', true)).toBe('kamu keluar');
    expect(reasonLabel('left', false)).toBe('pasanganmu keluar');
    expect(reasonLabel('removed', true)).toBe('kamu mengeluarkan pasangan');
    expect(reasonLabel('removed', false)).toBe('kamu dikeluarkan');
  });
});
