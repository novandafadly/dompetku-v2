import { formatRupiah } from '@dompetku/domain';
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const { REPLY, sentOnWib } = await import('./handle');

describe('REPLY.recorded', () => {
  it('pengeluaran: tanpa label jenis', () => {
    expect(REPLY.recorded('expense', 'Makan Siang & Minum', 25_000, 'personal', 'CIMB')).toBe(
      `✅ Makan Siang & Minum ${formatRupiah(25_000)} · Pribadi · CIMB · ketik batal untuk membatalkan`,
    );
  });
  it('pemasukan: berlabel "Pemasukan"', () => {
    expect(REPLY.recorded('income', 'Gaji', 1_500_000, 'shared', 'Kas Bersama')).toBe(
      `✅ Pemasukan · Gaji ${formatRupiah(1_500_000)} · Bersama · Kas Bersama · ketik batal untuk membatalkan`,
    );
  });
});

describe('REPLY dompet', () => {
  it('saldo tidak cukup menyebut dompet', () => {
    expect(REPLY.insufficient('CIMB')).toBe('❌ Saldo CIMB tidak cukup. Catat dari app.');
  });
  it('tidak ada: menyebut penanda dan daftar siap ketik', () => {
    expect(REPLY.walletNone('mandiri', 'personal', ['@bca', '@cimb'])).toBe(
      '❌ Dompet @mandiri tidak ada di ruang Pribadi. Pilih: @bca, @cimb',
    );
  });
  it('ambigu', () => {
    expect(REPLY.walletAmbiguous('bc', 'shared', ['@bca', '@bca-syariah'])).toBe(
      '❌ @bc cocok dengan lebih dari satu dompet di ruang Bersama. Tulis lebih lengkap. Pilih: @bca, @bca-syariah',
    );
  });
  it('daftar dipotong di 12 dan tidak ada daftar bila kosong', () => {
    const many = Array.from({ length: 15 }, (_, i) => `@d${String(i)}`);
    const text = REPLY.walletNone('x', 'personal', many);
    expect(text).toContain('@d11, …');
    expect(text).not.toContain('@d12');
    expect(REPLY.walletNone('x', 'personal', [])).toBe('❌ Dompet @x tidak ada di ruang Pribadi.');
  });
});

describe('balasan nominal ambigu dan transfer', () => {
  it('menyebut dua kemungkinan dan cara menulisnya', () => {
    expect(REPLY.ambiguousAmount(50)).toBe('❌ Rp50 atau Rp50.000? Tulis 50rb atau rp50.');
    expect(REPLY.ambiguousAmount(500)).toBe('❌ Rp500 atau Rp500.000? Tulis 500rb atau rp500.');
  });
  it('transfer diarahkan ke app', () => {
    expect(REPLY.transfer).toMatch(/Transfer/);
  });
});

describe('sentOnWib (BE-04/OP-06)', () => {
  const sec = (iso: string) => Date.parse(iso) / 1000;
  it('tanggal WIB, bukan UTC: 17.00 UTC = 00.00 WIB hari berikutnya', () => {
    expect(sentOnWib(sec('2025-12-31T16:59:00Z'))).toBe('2025-12-31');
    expect(sentOnWib(sec('2025-12-31T17:00:00Z'))).toBe('2026-01-01');
    expect(sentOnWib(sec('2026-01-01T00:01:00+07:00'))).toBe('2026-01-01');
    expect(sentOnWib(sec('2025-12-31T23:59:00+07:00'))).toBe('2025-12-31');
  });
  it('null, nol, negatif, tak hingga, NaN, dan milidetik menjadi null (tanpa galat)', () => {
    for (const v of [null, 0, -5, Number.POSITIVE_INFINITY, Number.NaN, Date.now(), 1.7e12]) {
      expect(sentOnWib(v)).toBeNull();
    }
  });
});
