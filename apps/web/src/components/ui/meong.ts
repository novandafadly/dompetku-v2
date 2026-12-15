// Ubin ilustrasi kucing (revamp Meong): berkas statis di `public/meong/<kunci>.svg`, dimuat lewat
// <img> sehingga tidak menambah byte JS (batas 162 kB, ADR 0002). Kunci = slug nama kategori
// (`Makan Siang & Minum` → `makan-siang-minum`) atau jenis entri (`debt_payment` →
// `debt-payment`); kunci tanpa berkas (kategori buatan pengguna) dialihkan server ke ubin Label
// (`rewrites.fallback` di next.config.ts), jadi tidak ada daftar nama di kode klien.

/** Hanya a-z dan tanda hubung: aman dipakai sebagai nama berkas. */
export const slug = (s: string): string => s.toLowerCase().replace(/[^a-z]+/g, '-');

/** Kategori menang atas jenis entri; entri tanpa kategori memakai ubin jenisnya; selain itu Label. */
export function categoryTileKey(name = '', kind = ''): string {
  if (name !== '') return slug(name);
  return kind === 'income' || kind === 'expense' || kind === '' ? 'label' : slug(kind);
}

/** Dompet khusus (tabungan, trading, patungan, Kas Terpisah) berubin sendiri; selebihnya menurut tipe. */
export function walletTileKey(type: string, pocket?: string): string {
  if (pocket === 'kantor') return 'dompet-kas-terpisah';
  if (pocket === 'tabungan' || pocket === 'trading' || pocket === 'patungan')
    return `dompet-${pocket}`;
  return `dompet-${type === 'cash' ? 'tunai' : type}`;
}
