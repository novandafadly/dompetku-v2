import type { ReceiptApplied, ReceiptReadErrorCode, ReceiptReadPreview } from './source';

/**
 * Salinan Catat dari foto struk. Bahasa Indonesia, tanpa `!`, tanpa emoji. Kalimat pengungkapan
 * (foto dikirim ke Gemini/Claude) selalu terlihat di dekat tombol "Baca struk".
 */

const FIELD_LABEL = {
  amount: 'nominal',
  category: 'kategori',
  date: 'tanggal',
  description: 'keterangan',
} as const;

const list = (fields: readonly (keyof typeof FIELD_LABEL)[]): string =>
  fields.map((f) => FIELD_LABEL[f]).join(', ');

export const FOTO_COPY = {
  title: 'Foto struk',
  camera: 'Ambil foto',
  gallery: 'Pilih dari galeri',
  replace: 'Ganti foto',
  remove: 'Hapus foto',
  read: 'Baca struk',
  reading: 'Membaca struk…',
  preparing: 'Memproses foto…',
  ready: 'Foto siap. Akan menempel di transaksi saat kamu menyimpan.',
  /** Pengungkapan: satu kalimat, selalu tampil dekat tombol Baca struk. */
  disclosure:
    'Saat kamu menekan Baca struk, foto dikirim ke Google Gemini atau Anthropic Claude untuk dibaca. Tanpa itu, foto hanya menempel di transaksi.',
  incomeNote: 'Foto akan menempel di transaksi. Baca struk hanya untuk pengeluaran.',
  offline: 'Baca struk perlu internet. Foto tetap bisa menempel di transaksi.',
  prepError: {
    type: 'Format berkas tidak didukung. Pakai foto JPG, PNG, atau WebP (foto HEIC dari iPhone: ubah ke JPG dulu).',
    unreadable: 'Foto tidak bisa dibuka (rusak atau formatnya tidak didukung). Pilih foto lain.',
    too_large: 'Foto terlalu besar untuk dikecilkan. Pilih foto yang lebih kecil.',
    unsupported: 'Browser ini belum bisa menyiapkan foto. Perbarui browser lalu coba lagi.',
  },
  readError(code: ReceiptReadErrorCode): string {
    switch (code) {
      case 'offline':
        return 'Baca struk perlu internet. Foto tetap bisa menempel di transaksi.';
      case 'quota_exceeded':
        return 'Kuota AI hari ini habis. Isi manual; foto tetap bisa menempel di transaksi.';
      case 'not_configured':
        return 'Baca struk belum aktif di server ini. Isi manual; foto tetap bisa menempel di transaksi.';
      case 'rate_limited':
        return 'Terlalu sering membaca struk. Coba lagi dalam satu jam atau isi manual.';
      case 'unreadable':
        return 'Struk atau totalnya tidak terbaca. Coba foto yang lebih jelas, atau isi manual.';
      case 'invalid_image':
      case 'file_too_large':
        return 'Foto ini tidak bisa dibaca. Pilih foto lain atau isi manual.';
      case 'network':
        return 'Belum bisa membaca struk. Isi manual atau coba lagi.';
    }
  },
  readDone(p: ReceiptReadPreview, applied: ReceiptApplied): string {
    const who = p.source === 'gemini' ? 'Gemini' : 'Claude';
    const parts = [`Terbaca dengan ${who}. Periksa isian sebelum simpan.`];
    if (p.amount === null) {
      parts.push(
        'Total tidak terbaca. Isi nominal sendiri; isian lain yang terbaca sudah dipakai.',
      );
    } else if (p.needsCheck) {
      parts.push('Perlu cek: total pada foto kurang jelas, pastikan nominalnya benar.');
    }
    if (applied.filled.length > 0) parts.push(`Terisi: ${list(applied.filled)}.`);
    if (applied.kept.length > 0) {
      parts.push(`Tidak diubah karena sudah kamu isi: ${list(applied.kept)}.`);
    }
    if (p.dateIssue !== undefined) {
      parts.push('Tanggal pada struk tidak dipakai. Pilih tanggal sendiri bila perlu.');
    }
    return parts.join(' ');
  },
  quotaRemaining(remaining: number, limit: number): string {
    return `Sisa bantuan AI hari ini: ${String(remaining)} dari ${String(limit)}.`;
  },
} as const;
