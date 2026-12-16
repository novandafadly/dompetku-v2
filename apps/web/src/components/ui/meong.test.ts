// @vitest-environment node
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { categoryTileKey, walletTileKey } from './meong';
import { ALL_ICON_CHOICES } from './meong-choices';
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
    expect(ALL_ICON_CHOICES).toHaveLength(67);
    expect(new Set(ALL_ICON_CHOICES.map((c) => c.name)).size).toBe(67);
    for (const { name } of ALL_ICON_CHOICES) {
      expect(name, name).toMatch(/^[A-Z][A-Za-z0-9]{0,39}$/);
      expect(exists(iconTileKey(name, undefined)), name).toBe(true);
    }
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

describe('kunci ubin di sumber', () => {
  it('semua art="..." dan ubin ruang/aset/pocket menunjuk berkas yang ada', async () => {
    const fs = await import('node:fs');
    const root = path.resolve(__dirname, '../..');
    const keys = new Set<string>();
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (e.name.endsWith('.tsx') && !e.name.endsWith('.test.tsx')) {
          for (const m of fs
            .readFileSync(p, 'utf8')
            .matchAll(/art[=:]\s*[{]?\s*['"]([a-z-]+)['"]/g))
            if (m[1] !== undefined) keys.add(m[1]);
          for (const m of fs.readFileSync(p, 'utf8').matchAll(/tile="([a-z-]+)"/g))
            if (m[1] !== undefined) keys.add(m[1]);
        }
      }
    };
    walk(root);
    expect(keys.size).toBeGreaterThan(10);
    for (const k of keys) expect(exists(k), k).toBe(true);
    for (const k of [
      'ruang-pribadi',
      'ruang-bersama',
      'meong-kaget',
      'meong-tidur',
      'meong-berdua',
    ])
      expect(exists(k), k).toBe(true);
    for (const k of ['emas', 'properti', 'kendaraan', 'reksa-dana', 'deposito', 'saham', 'lainnya'])
      expect(exists(`aset-${k}`), k).toBe(true);
    for (const [t, p] of [
      ['bank', 'tabungan'],
      ['bank', 'trading'],
      ['bank', 'patungan'],
      ['bank', 'kantor'],
    ] as const)
      expect(exists(walletTileKey(t, p)), p).toBe(true);
  });
});
