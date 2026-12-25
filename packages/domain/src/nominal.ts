import { parseRupiah, type Rupiah } from './money';

const MULTIPLIER: Record<string, bigint> = {
  rb: 1_000n,
  ribu: 1_000n,
  k: 1_000n,
  jt: 1_000_000n,
  juta: 1_000_000n,
};

// "Rp" opsional, angka (desimal `,` atau `.`, maksimal 2 digit: 3 digit mirip pemisah ribuan
// sehingga ambigu, mis. "1,555rb" -> null), spasi opsional, satuan.
const WITH_UNIT = /^(?:rp\s*)?(\d+)(?:[.,](\d{1,2}))?\s*(rb|ribu|k|jt|juta)$/i;

// Koma sebagai pemisah ribuan ("25,000", "1,000,000"): hanya bentuk 1-3 digit lalu kelompok 3 digit.
const COMMA_THOUSANDS = /^(?:rp\s*)?(\d{1,3}(?:,\d{3})+)$/i;
// Penulisan Indonesia dengan sen nol ("25.000,00"): sen selain 00 ditolak (tidak ada rupiah pecahan).
const ZERO_CENTS = /^(?:rp\s*)?(\d{1,3}(?:\.\d{3})*|\d+),00$/i;

/**
 * Nominal ketikan bebas -> rupiah bulat, atau null bila tidak sah.
 * Dengan satuan (`35rb`, `35k`, `1,5jt`) angka dikalikan dan desimal boleh `,`/`.`
 * asal hasilnya bulat. Tanpa satuan berlaku `parseRupiah` ("35" = Rp 35, tidak dikalikan).
 */
export function parseNominal(input: string): Rupiah | null {
  const text = input.trim();
  const m = WITH_UNIT.exec(text);
  if (!m) {
    const comma = COMMA_THOUSANDS.exec(text);
    if (comma?.[1] !== undefined) return parseRupiah(comma[1].replaceAll(',', '.'));
    const cents = ZERO_CENTS.exec(text);
    if (cents?.[1] !== undefined) return parseRupiah(cents[1]);
    return parseRupiah(input);
  }
  const [, whole = '', frac = '', unit = ''] = m;
  const multiplier = MULTIPLIER[unit.toLowerCase()];
  if (multiplier === undefined) return null;
  const scaled = BigInt(whole + frac) * multiplier;
  const divisor = 10n ** BigInt(frac.length);
  if (scaled % divisor !== 0n) return null;
  const n = scaled / divisor;
  return n <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(n) : null;
}
