import { z } from 'zod';

/**
 * Filter daftar Transaksi mode nyata, dibaca dari query halaman (`?q=&kategori=&dompet=&dari=&sampai=`).
 * Murni dan tidak pernah melempar: nilai rusak atau ganda diabaikan (tanpa 400/500), sama seperti
 * `?bulan=`. Id harus UUID, tanggal harus tanggal kalender sah; `dari` > `sampai` ditukar.
 */
export interface TransaksiFilter {
  /** Teks cari (dipangkas, maks. 80 karakter): deskripsi, kategori, nama dompet. */
  q?: string;
  categoryId?: string;
  /**
   * Kategori induk saja (`kategori=<id>:langsung`): tanpa rinciannya. Tanpa ini, memilih induk =
   * induk dan semua rinciannya (arti yang sama dengan Laporan dan toples anggaran).
   */
  directOnly?: boolean;
  /** Kategori yang dikecualikan (`kecuali=<id>,<id>`, maks. 20): dipakai tautan "Di luar rincian". */
  exceptIds?: string[];
  accountId?: string;
  /** Rentang tanggal 'YYYY-MM-DD' (inklusif); salah satu boleh kosong. Bila ada, menggantikan bulan. */
  from?: string;
  to?: string;
}

export const SEARCH_MAX = 80;
export const EXCEPT_MAX = 20;
export const DIRECT_SUFFIX = ':langsung';

type Raw = Record<string, string | string[] | undefined>;

const uuid = z.uuid();

function one(raw: Raw, key: string): string | undefined {
  const v = raw[key];
  return typeof v === 'string' ? v : undefined;
}

function validDate(v: string | undefined): string | undefined {
  if (v === undefined || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return undefined;
  const d = new Date(`${v}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) return undefined;
  return v >= '2000-01-01' && v <= '2100-12-31' ? v : undefined;
}

export function parseTransaksiFilter(raw: Raw): TransaksiFilter {
  const f: TransaksiFilter = {};
  const q = one(raw, 'q')?.trim().slice(0, SEARCH_MAX);
  if (q !== undefined && q !== '') f.q = q;
  const rawCat = one(raw, 'kategori');
  const direct = rawCat?.endsWith(DIRECT_SUFFIX) === true;
  const cat = direct ? rawCat.slice(0, -DIRECT_SUFFIX.length) : rawCat;
  if (cat !== undefined && uuid.safeParse(cat).success) {
    f.categoryId = cat;
    if (direct) f.directOnly = true;
  }
  const except = one(raw, 'kecuali')
    ?.split(',')
    .filter((id) => uuid.safeParse(id).success)
    .slice(0, EXCEPT_MAX);
  if (except !== undefined && except.length > 0) f.exceptIds = [...new Set(except)];
  const acc = one(raw, 'dompet');
  if (acc !== undefined && uuid.safeParse(acc).success) f.accountId = acc;
  let from = validDate(one(raw, 'dari'));
  let to = validDate(one(raw, 'sampai'));
  if (from !== undefined && to !== undefined && from > to) [from, to] = [to, from];
  if (from !== undefined) f.from = from;
  if (to !== undefined) f.to = to;
  return f;
}

export function isFilterActive(f: TransaksiFilter): boolean {
  return Object.keys(f).length > 0;
}

/** Pola `ILIKE` yang aman: `%`, `_`, `\` dari pengguna menjadi teks biasa. */
export function likePattern(q: string): string {
  return `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/** Pasangan query halaman untuk filter ini (kosong bila tidak ada). */
export function filterParams(f: TransaksiFilter): URLSearchParams {
  const p = new URLSearchParams();
  if (f.q !== undefined) p.set('q', f.q);
  if (f.categoryId !== undefined) {
    p.set('kategori', f.directOnly === true ? `${f.categoryId}${DIRECT_SUFFIX}` : f.categoryId);
  }
  if (f.exceptIds !== undefined && f.exceptIds.length > 0) p.set('kecuali', f.exceptIds.join(','));
  if (f.accountId !== undefined) p.set('dompet', f.accountId);
  if (f.from !== undefined) p.set('dari', f.from);
  if (f.to !== undefined) p.set('sampai', f.to);
  return p;
}

/** Gabungkan filter ke query yang dibawa (`''` atau `'?a=b'`): hasil `''` atau `'?...'`. */
export function withFilterQuery(query: string, f: TransaksiFilter): string {
  const p = new URLSearchParams(query);
  for (const [k, v] of filterParams(f)) p.set(k, v);
  const s = p.toString();
  return s === '' ? '' : `?${s}`;
}
