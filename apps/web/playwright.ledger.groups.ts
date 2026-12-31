/**
 * Pembagian spec e2e:ledger ke mesin CI. `kosong` = semua spec yang TIDAK tercantum di sini (berasumsi ruang
 * Pribadi/Bersama kosong); spec di bawah mengisi data tanpa membersihkan dan sebelumnya jalan sesudah `kosong`.
 * Tiap spec data harus berdiri sendiri pada database yang bersih dari global-setup: bergantung pada data spec
 * lain = salah (perbaiki specnya, jangan pindahkan grup). Glob mencocokkan nama berkas utuh, jadi
 * `screens-s9-tagihan.spec.ts` tetap di `kosong`.
 *
 * Perubahan daftar ini WAJIB lewat `node scripts/ledger-groups-check.mjs` (dijalankan CI di job `auth-ledger`):
 * setiap berkas spec ada di tepat satu grup dan jumlah tes sebelum/sesudah sama.
 * Bobot (detik, ukur CI 2026-12-31): data-a ~282, data-b ~279, kosong ~245.
 */
const spec = (name: string) => `**/${name}.spec.ts`; // glob Playwright: cocok nama berkas utuh, tanpa regex dinamis

export const DATA_GROUP_NAMES = {
  'data-a': [
    'beranda-s9',
    's9-keluar',
    'tagihan',
    'trading',
    'utang',
    'zz-aksesibilitas',
    'zz-aset',
    'zz-dompet-tujuan',
    'zz-s16',
    'zz-s18',
    'zz-luring',
    'screens-wa-bantuan',
    'screens-foto-struk',
  ],
  'data-b': [
    'laporan',
    'tujuan',
    'utang2',
    'vitals',
    'zz-saham',
    'zz-trip',
    'zz-transaksi-lingkup',
    'zz-tombol-kembali',
    'zz-s17',
    'zz-foto-struk',
    'zz-struk-resize',
    'zz-wa-pengingat',
  ],
} as const;

export const DATA_GROUPS = {
  'data-a': DATA_GROUP_NAMES['data-a'].map(spec),
  'data-b': DATA_GROUP_NAMES['data-b'].map(spec),
};
export const DATA_SPECS = [...DATA_GROUPS['data-a'], ...DATA_GROUPS['data-b']];
