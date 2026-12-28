import { describe, expect, it } from 'vitest';
import { wibStamp } from './wib-stamp';

describe('wibStamp', () => {
  it('memakai WIB, bukan zona proses', () => {
    expect(wibStamp(new Date('2026-12-25T03:32:00Z'))).toBe('25 Des 10.32');
  });
  it('lewat tengah malam UTC jatuh ke hari WIB berikutnya', () => {
    expect(wibStamp(new Date('2026-12-31T18:05:00Z'))).toBe('1 Jan 01.05');
  });
  it('menit dan jam dua digit', () => {
    expect(wibStamp(new Date('2026-03-04T00:07:00Z'))).toBe('4 Mar 07.07');
  });
});
