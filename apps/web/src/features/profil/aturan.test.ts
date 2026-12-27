import { describe, expect, it } from 'vitest';
import { DISPLAY_NAME_MAX, initialOfName, nameProblem, profileNameSchema } from './aturan';

describe('nameProblem', () => {
  it('kosong dan hanya spasi ditolak dengan pesan jelas', () => {
    expect(nameProblem('')).toBe('Isi nama panggilanmu.');
    expect(nameProblem('   ')).toBe('Isi nama panggilanmu.');
  });

  it('40 karakter boleh, 41 ditolak (per karakter Unicode, bukan unit UTF-16)', () => {
    expect(nameProblem('a'.repeat(DISPLAY_NAME_MAX))).toBeNull();
    expect(nameProblem('a'.repeat(DISPLAY_NAME_MAX + 1))).toContain('paling panjang 40');
    // 40 emoji = 80 unit UTF-16 tetapi 40 karakter: boleh seperti di SQL.
    expect(nameProblem('🦊'.repeat(DISPLAY_NAME_MAX))).toBeNull();
    expect(nameProblem('🦊'.repeat(DISPLAY_NAME_MAX + 1))).not.toBeNull();
  });

  it('baris baru dan tab di dalam nama ditolak', () => {
    expect(nameProblem('Ra\nni')).toContain('baris baru');
    expect(nameProblem('Ra\tni')).toContain('baris baru');
  });

  it('spasi di pinggir tidak dihitung', () => {
    expect(nameProblem(`  ${'a'.repeat(DISPLAY_NAME_MAX)}  `)).toBeNull();
  });
});

describe('initialOfName', () => {
  it('huruf pertama kapital; non-ASCII dan emoji tetap satu karakter utuh', () => {
    expect(initialOfName('rani')).toBe('R');
    expect(initialOfName('  nova ')).toBe('N');
    expect(initialOfName('élan')).toBe('É');
    expect(initialOfName('田中')).toBe('田');
    expect(initialOfName('🦊 Rubah')).toBe('🦊');
  });

  it('kosong menghasilkan teks kosong', () => {
    expect(initialOfName('   ')).toBe('');
  });
});

describe('profileNameSchema', () => {
  it('merapikan nama dan menolak yang tidak sah', () => {
    expect(profileNameSchema.parse({ name: '  Rani  ' })).toEqual({ name: 'Rani' });
    expect(profileNameSchema.safeParse({ name: '   ' }).success).toBe(false);
    expect(profileNameSchema.safeParse({ name: 'a'.repeat(41) }).success).toBe(false);
    expect(profileNameSchema.safeParse({ name: 5 }).success).toBe(false);
  });
});
