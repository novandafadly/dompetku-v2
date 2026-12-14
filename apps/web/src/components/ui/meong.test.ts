// @vitest-environment node
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { categoryTileKey, walletTileKey } from './meong';
import { ICON_CHOICES } from './meong-choices';
import { iconTileKey } from './meong-icon';

const DIR = path.resolve(__dirname, '../../../public/meong');
const exists = (key: string) => existsSync(path.join(DIR, `${key}.svg`));

const SEED_CATEGORIES = [
  'Makan Siang & Minum',
  'Kopi & Camilan',
  'Transportasi',
  'Belanja',
  'Hiburan',
  'Kesehatan',
  'Langganan',
  'Cicilan & Tagihan',
  'Perjalanan Dinas',
  'Gaji',
  'Sewa Rumah',
  'Listrik & Air',
  'Internet',
  'Iuran Lingkungan',
  'Belanja Dapur',
  'Sayur & Buah',
  'Makan di Luar',
  'Bensin & Parkir',
  'Kontribusi Farida',
  'Perjalanan',
];
const KINDS = [
  'transfer',
  'opening_balance',
  'space_transfer',
  'adjustment',
  'reimbursement',
  'debt_principal',
  'debt_payment',
  'valuation',
];

describe('ubin Meong', () => {
  it('kategori awal ruang punya ubin sendiri', () => {
    for (const n of SEED_CATEGORIES) {
      const key = categoryTileKey(n, 'expense');
      expect(key, n).not.toBe('label');
      expect(exists(key), key).toBe(true);
    }
  });

  it('ubin Label (tujuan fallback kategori buatan pengguna) ada', () => {
    expect(exists('label')).toBe(true);
  });

  it('jenis entri tanpa kategori punya ubin; pemasukan/pengeluaran polos jatuh ke label', () => {
    for (const k of KINDS) expect(exists(categoryTileKey(undefined, k)), k).toBe(true);
    expect(categoryTileKey(undefined, 'income')).toBe('label');
    expect(categoryTileKey('Kategori buatan sendiri', 'expense')).toBe('kategori-buatan-sendiri');
    expect(exists('kategori-buatan-sendiri')).toBe(false);
    expect(categoryTileKey(undefined, undefined)).toBe('label');
  });

  it('nama kategori menang atas jenis entri', () => {
    expect(categoryTileKey('Transportasi', 'transfer')).toBe('transportasi');
  });

  it('tipe dompet', () => {
    for (const t of ['bank', 'cash', 'ewallet']) expect(exists(walletTileKey(t)), t).toBe(true);
  });

  it('semua pilihan ikon dan nama ikon tersimpan menuju berkas yang ada', () => {
    for (const { name } of ICON_CHOICES)
      expect(exists(iconTileKey(name, undefined)), name).toBe(true);
    expect(iconTileKey('MeongBoba', undefined)).toBe('boba');
    expect(exists('boba')).toBe(true);
    expect(iconTileKey('TidakAda', 'Gaji')).toBe('gaji');
    expect(iconTileKey('TidakAda', undefined)).toBe('label');
  });

  it('setiap ikon garis punya berkas reguler, bold, dan fill', async () => {
    const fs = await import('node:fs');
    const keys: (string | undefined)[] = fs
      .readdirSync(path.join(__dirname, 'icons'))
      .map((f) => fs.readFileSync(path.join(__dirname, 'icons', f), 'utf8'))
      .map((src) => /makeIcon\('([a-z-]+)'\)/.exec(src)?.[1]);
    expect(keys.length).toBeGreaterThan(60);
    for (const key of keys.filter((k): k is string => k !== undefined)) {
      for (const sfx of ['', '-bold', '-fill'])
        expect(existsSync(path.join(DIR, 'glyph', `${key}${sfx}.svg`)), `${key}${sfx}`).toBe(true);
    }
  });

  it('semua berkas bernama huruf kecil dan berisi SVG', () => {
    for (const f of readdirSync(DIR).filter((f) => f !== 'glyph'))
      expect(f).toMatch(/^[a-z-]+\.svg$/);
  });
});
