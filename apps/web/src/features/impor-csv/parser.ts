import { todayWIB } from '@dompetku/domain';
import type {
  ColumnMapping,
  CsvDateOrder,
  CsvParseResult,
  CsvSourceFormat,
  ParsedCsvRow,
  ParsedHeldRow,
  ParsedValidRow,
  TransferHint,
} from './types';

/** Batas ukuran berkas CSV (2 MB) dan jumlah baris data maksimal (1.000 baris). */
export const CSV_IMPORT_MAX_BYTES = 2 * 1024 * 1024;
export const CSV_IMPORT_MAX_ROWS = 1000;
export const CSV_IMPORT_MAX_AMOUNT = 10_000_000_000_000;
export const CSV_MIN_DATE = '2000-01-01';

export const SAMPLE_CSV_FILENAME = 'contoh-mutasi-fiktif.csv';

/** Contoh berkas CSV sintetis 100% data fiktif (termasuk dua pembelian sah bernominal sama & transfer). */
export function buildSampleCsv(dateIso: string): string {
  return [
    'tanggal,keterangan,debit,kredit',
    `${dateIso},Gaji Bulanan Fiktif,,8.500.000`,
    `${dateIso},"Indomaret, Belanja Dapur",125.000,`,
    `${dateIso},Kopi Kenangan Pagi,25.000,`,
    `${dateIso},Kopi Kenangan Sore,25.000,`,
    `${dateIso},Transfer ke Tabungan,1.000.000,`,
    `${dateIso},GrabFood Makan Siang,65.000,`,
  ].join('\r\n');
}

export const SAMPLE_CSV_CONTENT = [
  'tanggal,keterangan,debit,kredit',
  '2026-05-01,Gaji Bulanan Fiktif,,8.500.000',
  '2026-05-02,"Indomaret, Belanja Dapur",125.000,',
  '2026-05-03,Kopi Kenangan Pagi,25.000,',
  '2026-05-03,Kopi Kenangan Sore,25.000,',
  '2026-05-04,Transfer ke Tabungan,1.000.000,',
  '2026-05-05,GrabFood Makan Siang,65.000,',
].join('\r\n');

const BOM = String.fromCharCode(0xfeff);

const SAKUVO_HEADERS = [
  'tanggal',
  'jenis',
  'peran',
  'kelas laporan',
  'dompet',
  'kategori',
  'subkategori',
  'nominal',
  'catatan',
  'pencatat',
  'trip',
] as const;

const HELD_SAKUVO_KINDS = new Set([
  'utang',
  'pelunasan_utang',
  'debt_principal',
  'debt_payment',
  'saham',
  'stock_buy',
  'stock_sell',
  'valuasi',
  'valuation',
  'patungan',
  'split',
  'settlement',
  'reimbursement',
  'penggantian',
  'space_transfer',
  'transfer_ruang',
  'opening',
  'opening_balance',
  'saldo_awal',
  'adjustment',
  'penyesuaian',
]);

const HELD_SAKUVO_REPORT_CLASSES = new Set([
  'x_patungan',
  'x_talangan',
  'x_valuasi',
  'x_pokok_utang',
  'x_pelunasan_utang',
  'x_reimburse',
  'x_koreksi',
  'x_setor_bersama',
  'x_ambil_bersama',
  'x_setoran_anggota',
  'x_diambil_anggota',
]);

const STOCK_NOTE_PATTERN = /\blembar\s+@\s+/i;

const TRANSFER_KEYWORDS =
  /\b(transfer|trf|pindah\s+dana|top\s*up|topup|tarik\s+tunai|setor\s+tunai|overbooking|mutasi\s+antar)\b/i;

export function normalizeDescription(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

/** Menghitung sidik SHA-256 hex (64 karakter) dari isi CSV tanpa menyimpan berkas mentah. */
export async function computeCsvHash(rawText: string): Promise<string> {
  const canonical = rawText
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim();
  const data = new TextEncoder().encode(canonical);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

function detectDelimiter(headerLine: string): ',' | ';' {
  let commas = 0;
  let semis = 0;
  let inQuotes = false;
  for (let i = 0; i < headerLine.length; i++) {
    const ch = headerLine[i];
    if (ch === '"') {
      if (inQuotes && headerLine[i + 1] === '"') i++;
      else inQuotes = !inQuotes;
    } else if (!inQuotes) {
      if (ch === ',') commas++;
      else if (ch === ';') semis++;
    }
  }
  return semis > commas ? ';' : ',';
}

interface RawRow {
  rowNumber: number;
  fields: string[];
}

function tokenizeCsv(
  text: string,
  delimiter: ',' | ';',
): { ok: true; rows: RawRow[] } | { ok: false; code: 'malformed_quotes'; message: string } {
  const rows: RawRow[] = [];
  let fields: string[] = [];
  let cur = '';
  let inQuotes = false;
  let line = 1;
  let rowStartLine = 1;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === undefined) continue;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        if (ch === '\r') {
          if (text[i + 1] === '\n') i++;
          line++;
          cur += '\n';
        } else if (ch === '\n') {
          line++;
          cur += '\n';
        } else {
          cur += ch;
        }
      }
    } else if (ch === '"') {
      if (cur.length === 0) {
        inQuotes = true;
      } else {
        cur += ch;
      }
    } else if (ch === delimiter) {
      fields.push(cur);
      cur = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      fields.push(cur);
      cur = '';
      if (fields.some((f) => f.trim() !== '')) {
        rows.push({ rowNumber: rowStartLine, fields });
      }
      fields = [];
      line++;
      rowStartLine = line;
    } else {
      cur += ch;
    }
  }

  if (inQuotes) {
    return {
      ok: false,
      code: 'malformed_quotes',
      message: `Tanda kutip pada baris ${String(rowStartLine)} tidak tertutup.`,
    };
  }
  fields.push(cur);
  if (fields.some((f) => f.trim() !== '')) {
    rows.push({ rowNumber: rowStartLine, fields });
  }
  return { ok: true, rows };
}

function isSakuvoExportHeader(normHeaders: readonly string[]): boolean {
  if (normHeaders.length < SAKUVO_HEADERS.length) return false;
  return SAKUVO_HEADERS.every((h, idx) => normHeaders[idx] === h);
}

function detectColumnMapping(normHeaders: readonly string[]): ColumnMapping | null {
  const findIdx = (names: readonly string[]) => normHeaders.findIndex((h) => names.includes(h));

  const dateCol = findIdx(['tanggal', 'tgl', 'date', 'tanggal transaksi']);
  const descriptionCol = findIdx([
    'keterangan',
    'catatan',
    'deskripsi',
    'uraian',
    'description',
    'memo',
  ]);
  const debitCol = findIdx(['debit', 'debet', 'keluar', 'pengeluaran']);
  const creditCol = findIdx(['kredit', 'credit', 'masuk', 'pemasukan']);
  const amountCol = findIdx(['nominal', 'jumlah', 'amount', 'nilai']);
  const referenceCol = findIdx(['referensi', 'ref', 'no referensi', 'no ref', 'reference']);

  if (dateCol < 0 || descriptionCol < 0) return null;
  if (debitCol >= 0 && creditCol >= 0) {
    return {
      dateCol,
      descriptionCol,
      debitCol,
      creditCol,
      amountCol: null,
      referenceCol: referenceCol >= 0 ? referenceCol : null,
    };
  }
  if (amountCol >= 0) {
    return {
      dateCol,
      descriptionCol,
      debitCol: null,
      creditCol: null,
      amountCol,
      referenceCol: referenceCol >= 0 ? referenceCol : null,
    };
  }
  return null;
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function parseDateCell(
  raw: string,
  order: CsvDateOrder,
  maxDate: string,
): { ok: true; iso: string; ambiguous: boolean } | { ok: false; error: string } {
  const s = raw.trim();
  if (!s) return { ok: false, error: 'Tanggal kosong.' };

  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (!isValidCalendarDate(y, m, d)) {
      return { ok: false, error: 'Tanggal tidak valid.' };
    }
    const iso = `${String(y)}-${pad2(m)}-${pad2(d)}`;
    if (iso < CSV_MIN_DATE)
      return { ok: false, error: `Tanggal terlalu lama (sebelum ${CSV_MIN_DATE}).` };
    if (iso > maxDate) return { ok: false, error: 'Tanggal di masa depan tidak dapat diimpor.' };
    return { ok: true, iso, ambiguous: false };
  }

  const slashMatch = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(s);
  if (slashMatch) {
    const a = Number(slashMatch[1]);
    const b = Number(slashMatch[2]);
    const y = Number(slashMatch[3]);
    const ambiguous = a >= 1 && a <= 12 && b >= 1 && b <= 12 && a !== b;
    const d = order === 'dmy' ? a : b;
    const m = order === 'dmy' ? b : a;
    if (!isValidCalendarDate(y, m, d)) {
      return { ok: false, error: 'Tanggal tidak valid.' };
    }
    const iso = `${String(y)}-${pad2(m)}-${pad2(d)}`;
    if (iso < CSV_MIN_DATE)
      return { ok: false, error: `Tanggal terlalu lama (sebelum ${CSV_MIN_DATE}).` };
    if (iso > maxDate) return { ok: false, error: 'Tanggal di masa depan tidak dapat diimpor.' };
    return { ok: true, iso, ambiguous };
  }

  return {
    ok: false,
    error: 'Format tanggal tidak dikenali (gunakan YYYY-MM-DD, DD/MM/YYYY, atau DD-MM-YYYY).',
  };
}

type ParsedAmount =
  | { ok: true; empty: true; value: 0 }
  | { ok: true; empty: false; value: number; negative: boolean }
  | { ok: false; error: string };

/**
 * Mengurai nominal rupiah: menerima `1000000`, `1.000.000`, `1.000.000,00`, `1,000,000.00`,
 * `Rp 25.000`, dan tanda `+/-`. Pecahan bukan nol (mis. `,50` atau `.75`) ditolak tanpa
 * pembulatan diam-diam agar uang tetap rupiah bulat.
 */
function parseRupiahCell(raw: string, allowSigned: boolean): ParsedAmount {
  let s = raw.trim();
  if (!s || s === '-') return { ok: true, empty: true, value: 0 };

  let negative = false;
  if (s.startsWith('−') || s.startsWith('-')) {
    negative = true;
    s = s.slice(1).trim();
  } else if (s.startsWith('+')) {
    s = s.slice(1).trim();
  }

  s = s.replace(/^(rp\.?|idr)\s*/i, '').trim();
  if (s.startsWith('−') || s.startsWith('-')) {
    negative = true;
    s = s.slice(1).trim();
  } else if (s.startsWith('+')) {
    s = s.slice(1).trim();
  }
  s = s.replace(/\s+/g, '');
  if (!s) return { ok: true, empty: true, value: 0 };

  if (negative && !allowSigned) {
    return { ok: false, error: 'Nominal harus positif pada kolom debit/kredit.' };
  }

  // Cek bentuk desimal (`,XX` atau `.XX` di akhir)
  let intPart = s;
  let fracPart = '';
  const hasComma = s.includes(',');
  const hasDot = s.includes('.');

  if (hasComma && hasDot) {
    const lastComma = s.lastIndexOf(',');
    const lastDot = s.lastIndexOf('.');
    if (lastComma > lastDot) {
      // Indonesia: 1.000.000,00
      intPart = s.slice(0, lastComma).replaceAll('.', '');
      fracPart = s.slice(lastComma + 1);
    } else {
      // Internasional: 1,000,000.00
      intPart = s.slice(0, lastDot).replaceAll(',', '');
      fracPart = s.slice(lastDot + 1);
    }
  } else if (hasComma) {
    const parts = s.split(',');
    if (parts.length === 2 && (parts[1]?.length ?? 0) <= 2) {
      intPart = parts[0] ?? '';
      fracPart = parts[1] ?? '';
    } else if (parts.slice(1).every((p) => p.length === 3)) {
      intPart = parts.join('');
    } else {
      return { ok: false, error: 'Format pemisah nominal tidak valid.' };
    }
  } else if (hasDot) {
    const parts = s.split('.');
    if (parts.length === 2 && (parts[1]?.length ?? 0) <= 2) {
      intPart = parts[0] ?? '';
      fracPart = parts[1] ?? '';
    } else if (parts.slice(1).every((p) => p.length === 3)) {
      intPart = parts.join('');
    } else {
      return { ok: false, error: 'Format pemisah nominal tidak valid.' };
    }
  }

  if (!/^\d+$/.test(intPart) || (fracPart !== '' && !/^\d+$/.test(fracPart))) {
    return { ok: false, error: 'Nominal tidak valid.' };
  }
  if (fracPart !== '' && Number(fracPart) !== 0) {
    return {
      ok: false,
      error: 'Nominal harus rupiah bulat (pecahan sen tidak dibulatkan otomatis).',
    };
  }

  const num = Number(intPart);
  if (!Number.isSafeInteger(num) || num > CSV_IMPORT_MAX_AMOUNT) {
    return { ok: false, error: 'Nominal melebihi batas maksimum.' };
  }
  if (num === 0) return { ok: true, empty: true, value: 0 };
  return { ok: true, empty: false, value: num, negative };
}

/**
 * Mengurai CSV sintetis (debit/kredit atau nominal bertanda) maupun Ekspor Sakuvo 11 kolom.
 * Berjalan murni tanpa DB dan tanpa logging isi mutasi.
 */
export function parseSyntheticCsv(
  rawText: string,
  opts: {
    maxDate?: string | undefined;
    maxBytes?: number | undefined;
    maxRows?: number | undefined;
    dateOrder?: CsvDateOrder | undefined;
    mapping?: ColumnMapping | undefined;
  } = {},
): CsvParseResult {
  const maxBytes = opts.maxBytes ?? CSV_IMPORT_MAX_BYTES;
  const maxRows = opts.maxRows ?? CSV_IMPORT_MAX_ROWS;
  const maxDate = opts.maxDate ?? todayWIB();
  const dateOrder: CsvDateOrder = opts.dateOrder ?? 'dmy';

  const byteLen = new TextEncoder().encode(rawText).byteLength;
  if (byteLen > maxBytes) {
    return {
      ok: false,
      code: 'file_too_large',
      message: `Ukuran berkas melebihi batas maksimal ${String(Math.round(maxBytes / (1024 * 1024)))} MB.`,
    };
  }
  if (rawText.includes('\0')) {
    return {
      ok: false,
      code: 'binary_file',
      message: 'Berkas bukan teks CSV UTF-8 yang sah.',
    };
  }

  const text = rawText.startsWith(BOM) ? rawText.slice(1) : rawText;
  if (text.trim() === '') {
    return {
      ok: false,
      code: 'empty_file',
      message: 'Berkas CSV kosong.',
    };
  }

  const firstNewline = text.search(/\r?\n|\r/);
  const firstLine = firstNewline >= 0 ? text.slice(0, firstNewline) : text;
  const delimiter = detectDelimiter(firstLine);

  const tokenized = tokenizeCsv(text, delimiter);
  if (!tokenized.ok) return tokenized;

  const [headerRow, ...dataRows] = tokenized.rows;
  if (!headerRow || dataRows.length === 0) {
    return {
      ok: false,
      code: 'empty_file',
      message: 'Berkas CSV tidak memiliki baris transaksi.',
    };
  }
  if (dataRows.length > maxRows) {
    return {
      ok: false,
      code: 'too_many_rows',
      message: `Jumlah baris (${String(dataRows.length)}) melebihi batas maksimal ${String(maxRows)} baris per impor.`,
    };
  }

  const headers = headerRow.fields.map((h) => h.trim());
  const normHeaders = headers.map((h) => h.toLowerCase().replace(/\s+/g, ' '));
  const isSakuvo = opts.mapping === undefined && isSakuvoExportHeader(normHeaders);
  const sourceFormat: CsvSourceFormat = isSakuvo ? 'sakuvo_export' : 'synthetic';

  const mapping: ColumnMapping | null = isSakuvo
    ? {
        dateCol: 0,
        descriptionCol: 8,
        debitCol: null,
        creditCol: null,
        amountCol: 7,
        referenceCol: null,
      }
    : (opts.mapping ?? detectColumnMapping(normHeaders));

  if (!mapping) {
    return {
      ok: false,
      code: 'invalid_header',
      message:
        'Header CSV belum dikenali otomatis. Pilih pemetaan kolom tanggal, keterangan, dan nominal secara manual.',
      headers,
      delimiter,
    };
  }

  const rows: ParsedCsvRow[] = [];
  let validCount = 0;
  let invalidCount = 0;
  let heldCount = 0;
  let hasAmbiguousDates = false;

  for (const raw of dataRows) {
    if (raw.fields.length !== headers.length) {
      invalidCount++;
      rows.push({
        rowNumber: raw.rowNumber,
        status: 'invalid',
        rawDate: raw.fields[mapping.dateCol]?.trim() ?? '',
        rawDescription: raw.fields[mapping.descriptionCol]?.trim() ?? '',
        errors: [
          `Jumlah kolom tidak cocok (${String(raw.fields.length)} kolom, seharusnya ${String(headers.length)}).`,
        ],
      });
      continue;
    }

    if (isSakuvo) {
      const jenis = (raw.fields[1] ?? '').trim().toLowerCase();
      const peran = (raw.fields[2] ?? '').trim().toLowerCase();
      const kelasLaporan = (raw.fields[3] ?? '').trim().toLowerCase();
      const catatan = (raw.fields[8] ?? '').trim();
      // Pada ekspor Sakuvo, kaki biaya/lawan milik transaksi transfer tidak diimpor sebagai entri terpisah.
      if (peran && peran !== 'utama' && peran !== 'main') {
        heldCount++;
        rows.push({
          rowNumber: raw.rowNumber,
          status: 'held',
          occurredOn: (raw.fields[0] ?? '').trim(),
          description: catatan || jenis,
          sourceKind: `${jenis} (${peran})`,
          reason: 'Baris kaki lawan/biaya dari transaksi ganda ditahan agar tidak tercatat dobel.',
        });
        continue;
      }
      if (
        HELD_SAKUVO_KINDS.has(jenis) ||
        HELD_SAKUVO_REPORT_CLASSES.has(kelasLaporan) ||
        (jenis === 'transfer' && STOCK_NOTE_PATTERN.test(catatan))
      ) {
        heldCount++;
        rows.push({
          rowNumber: raw.rowNumber,
          status: 'held',
          occurredOn: (raw.fields[0] ?? '').trim(),
          description: catatan || jenis,
          sourceKind: jenis,
          reason:
            'Transaksi kompleks (utang/saham/patungan/valuasi/talangan/saldo awal) ditahan agar tidak direkonstruksi secara tidak aman.',
        });
        continue;
      }
    }

    const errors: string[] = [];
    const rawDate = (raw.fields[mapping.dateCol] ?? '').trim();
    const dateParsed = parseDateCell(rawDate, dateOrder, maxDate);
    if (!dateParsed.ok) errors.push(dateParsed.error);

    let desc = (raw.fields[mapping.descriptionCol] ?? '').trim().replace(/\s+/g, ' ');
    // Lepas awalan kutip tunggal anti-formula OWASP saat mengimpor balik ekspor Sakuvo.
    if (isSakuvo && desc.startsWith("'") && /^'[=+\-@]/.test(desc)) {
      desc = desc.slice(1);
    }
    if (isSakuvo && !desc) {
      desc = (raw.fields[5] ?? '').trim() || (raw.fields[1] ?? '').trim();
    }
    if (!desc) {
      errors.push('Keterangan kosong.');
    } else if (desc.length > 200) {
      errors.push('Keterangan melebihi 200 karakter.');
    }

    let kind: 'expense' | 'income' = 'expense';
    let amount = 0;

    if (mapping.debitCol !== null && mapping.creditCol !== null) {
      const deb = parseRupiahCell(raw.fields[mapping.debitCol] ?? '', false);
      const cred = parseRupiahCell(raw.fields[mapping.creditCol] ?? '', false);
      if (!deb.ok) errors.push(`Debit: ${deb.error}`);
      if (!cred.ok) errors.push(`Kredit: ${cred.error}`);
      if (deb.ok && cred.ok) {
        if (!deb.empty && !cred.empty) {
          errors.push('Debit dan kredit terisi bersamaan.');
        } else if (deb.empty && cred.empty) {
          errors.push('Debit dan kredit kosong.');
        } else if (!deb.empty) {
          kind = 'expense';
          amount = deb.value;
        } else {
          kind = 'income';
          amount = cred.value;
        }
      }
    } else if (mapping.amountCol !== null) {
      const amt = parseRupiahCell(raw.fields[mapping.amountCol] ?? '', true);
      if (!amt.ok) {
        errors.push(amt.error);
      } else if (amt.empty) {
        errors.push('Nominal kosong atau nol.');
      } else {
        kind = amt.negative ? 'expense' : 'income';
        amount = amt.value;
        if (isSakuvo) {
          const jenis = (raw.fields[1] ?? '').trim().toLowerCase();
          if (jenis === 'pengeluaran' || jenis === 'expense') kind = 'expense';
          else if (jenis === 'pemasukan' || jenis === 'income') kind = 'income';
        }
      }
    } else {
      errors.push('Pemetaan kolom nominal belum ditentukan.');
    }

    if (errors.length > 0 || !dateParsed.ok) {
      invalidCount++;
      rows.push({
        rowNumber: raw.rowNumber,
        status: 'invalid',
        rawDate,
        rawDescription: desc,
        errors,
      });
      continue;
    }

    if (dateParsed.ambiguous) hasAmbiguousDates = true;
    const reference =
      mapping.referenceCol !== null
        ? (raw.fields[mapping.referenceCol] ?? '').trim() || null
        : null;
    const sourceCategoryName = isSakuvo
      ? (raw.fields[6] ?? '').trim() || (raw.fields[5] ?? '').trim() || null
      : null;
    const sourceIsTransfer = isSakuvo && (raw.fields[1] ?? '').trim().toLowerCase() === 'transfer';
    const sourceWalletName = isSakuvo ? (raw.fields[4] ?? '').trim() || null : null;

    validCount++;
    rows.push({
      rowNumber: raw.rowNumber,
      status: 'valid',
      occurredOn: dateParsed.iso,
      description: desc,
      kind,
      amount,
      reference,
      sourceCategoryName,
      sourceIsTransfer,
      sourceWalletName,
      dateAmbiguous: dateParsed.ambiguous,
    });
  }

  return {
    ok: true,
    sourceFormat,
    delimiter,
    headers,
    mapping,
    hasAmbiguousDates,
    dateOrder,
    totalRows: dataRows.length,
    validCount,
    invalidCount,
    heldCount,
    rows,
  };
}

/** Mendeteksi indikasi transfer antar-dompet dari kata kunci mutasi atau penyebutan nama dompet lain. */
export function detectTransferHint(
  description: string,
  otherWallets: readonly { id: string; name: string }[],
): TransferHint | null {
  const norm = normalizeDescription(description);
  const matched = otherWallets.find((w) => {
    const wn = normalizeDescription(w.name);
    return wn.length >= 3 && norm.includes(wn);
  });
  const hasKeyword = TRANSFER_KEYWORDS.test(norm);

  if (matched && hasKeyword) {
    return {
      reason: `Menyebut transfer & dompet "${matched.name}"`,
      matchedWalletId: matched.id,
      matchedWalletName: matched.name,
    };
  }
  if (matched) {
    return {
      reason: `Menyebut nama dompet lain "${matched.name}"`,
      matchedWalletId: matched.id,
      matchedWalletName: matched.name,
    };
  }
  if (hasKeyword) {
    return {
      reason: 'Keterangan mengindikasikan transfer antar-dompet',
      matchedWalletId: null,
      matchedWalletName: null,
    };
  }
  return null;
}

/**
 * Ekspor Sakuvo bisa berisi beberapa dompet. Berkas diimpor ke satu dompet, jadi baris milik dompet
 * lain ditahan (bukan dimasukkan diam-diam ke dompet tujuan). Berkas dengan satu nama dompet saja
 * tetap masuk utuh ke dompet yang dipilih, apa pun namanya.
 */
export function splitRowsByWallet(
  rows: ParsedValidRow[],
  targetWalletName: string,
): { valid: ParsedValidRow[]; held: ParsedHeldRow[] } {
  const norm = (n: string): string => normalizeDescription(n);
  const names = new Set<string>();
  for (const r of rows) if (r.sourceWalletName) names.add(norm(r.sourceWalletName));
  if (names.size <= 1) return { valid: rows, held: [] };
  const target = norm(targetWalletName);
  const valid: ParsedValidRow[] = [];
  const held: ParsedHeldRow[] = [];
  for (const r of rows) {
    if (!r.sourceWalletName || norm(r.sourceWalletName) === target) {
      valid.push(r);
    } else {
      held.push({
        rowNumber: r.rowNumber,
        status: 'held',
        occurredOn: r.occurredOn,
        description: r.description,
        sourceKind: `dompet ${r.sourceWalletName}`,
        reason: `Baris milik dompet "${r.sourceWalletName}", bukan dompet tujuan. Impor berkas ini lagi ke dompet itu.`,
      });
    }
  }
  return { valid, held };
}
