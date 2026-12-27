/**
 * Pasangan warna yang wajib lulus WCAG di kedua tema; dibaca oleh contrast.test.ts.
 * `handoff` = rasio yang tertulis di docs/design/panel-malam (Spesifikasi), [gelap, terang];
 * diuji sampai satu desimal agar token tidak bergeser diam-diam dari handoff.
 */
export interface Pair {
  fg: string;
  bg: string;
  min: number;
  /** Rasio tertulis di handoff untuk [gelap, terang]; null bila handoff tidak menyebutnya. */
  handoff?: [number | null, number | null];
  /** Tema tempat pasangan ini dipakai; bawaan keduanya. */
  only?: 'light';
  note: string;
}

const TEXT = 4.5;
const NON_TEXT = 3;

function pair(
  fg: string,
  bg: string,
  min: number,
  handoff?: [number | null, number | null],
  only?: 'light',
): Pair {
  return {
    fg,
    bg,
    min,
    note: `${fg} di ${bg} (${min === TEXT ? 'teks' : 'non-teks'})`,
    ...(handoff ? { handoff } : {}),
    ...(only ? { only } : {}),
  };
}

export const pairs: Pair[] = [
  // Teks utama, sekunder, dan metadata di semua lapisan.
  pair('text', 'bg', TEXT, [16.5, 16.4]),
  pair('text', 'surface', TEXT, [14.6, 17.8]),
  pair('text', 'surface-2', TEXT, [13.0, 15.3]),
  pair('text', 'surface-3', TEXT),
  pair('text', 'hover', TEXT),
  pair('text', 'tab', TEXT),
  pair('text-soft', 'bg', TEXT, [12.1, 9.6]),
  pair('text-soft', 'surface', TEXT, [10.7, 10.4]),
  pair('text-soft', 'surface-2', TEXT, [9.5, 9.0]),
  pair('text-soft', 'tab', TEXT),
  pair('text-muted', 'bg', TEXT, [7.4, 6.0]),
  pair('text-muted', 'surface', TEXT, [6.6, 6.5]),
  pair('text-muted', 'surface-2', TEXT, [5.8, 5.6]),
  pair('text-muted', 'tab', TEXT),
  pair('text-muted', 'hover', TEXT),
  // Tombol primer, Catat, pil ruang aktif.
  pair('on-accent', 'accent', TEXT, [13.8, 13.8]),
  pair('on-pribadi', 'pribadi-fill', TEXT, [13.8, 13.8]),
  pair('on-bersama', 'bersama-fill', TEXT, [8.4, 6.7]),
  pair('on-danger', 'danger', TEXT, [8.7, 6.0]),
  // Tautan, ikon tab aktif, total aman.
  pair('accent-text', 'bg', TEXT, [14.2, 5.8]),
  pair('accent-text', 'surface', TEXT, [12.6, 6.3]),
  pair('accent-text', 'surface-2', TEXT),
  pair('accent-text', 'tab', TEXT),
  pair('accent-text', 'accent-tint', TEXT),
  // Status.
  // Terang: income digelapkan dari handoff (1B7A4B) agar lolos di surface-3 (4,22 menjadi 4,6); rasio terang tidak lagi dicocokkan.
  pair('income', 'bg', TEXT, [10.6, null]),
  pair('income', 'surface', TEXT, [9.4, null]),
  pair('income', 'surface-2', TEXT),
  pair('income', 'surface-3', TEXT),
  pair('income', 'hover', TEXT),
  pair('danger', 'bg', TEXT),
  pair('danger', 'surface', TEXT, [7.5, 6.0]),
  pair('danger', 'surface-2', TEXT),
  pair('danger', 'danger-tint', TEXT, [6.8, 5.0]),
  pair('warning', 'bg', TEXT),
  // Terang: warning digelapkan dari handoff (9A5B00), alasan sama dengan income.
  pair('warning', 'surface', TEXT, [9.0, null]),
  pair('warning', 'surface-2', TEXT),
  pair('warning', 'surface-3', TEXT),
  pair('warning', 'warning-tint', TEXT, [7.7, null]),
  // Sebab status Hati-hati di kartu Aman (S9-BR1).
  pair('text-soft', 'warning-tint', TEXT),
  // Warna ruang: label, tag, chip terpilih, judul Catat.
  pair('pribadi', 'surface', TEXT, [12.6, 6.3]),
  pair('pribadi', 'pribadi-tint', TEXT, [10.4, 5.5]),
  pair('bersama', 'surface', TEXT, [7.7, 6.7]),
  pair('bersama', 'bersama-tint', TEXT, [6.7, 5.6]),
  pair('bersama', 'surface-3', TEXT),
  // Isi bilah progres tujuan (bg-pribadi/bg-bersama) terhadap jalur bilah (surface-2), S13.
  pair('pribadi', 'surface-2', NON_TEXT),
  pair('bersama', 'surface-2', NON_TEXT),
  // Toast dibalik dari tema.
  pair('toast-text', 'toast-bg', TEXT, [16.5, 16.4]),
  pair('toast-action', 'toast-bg', TEXT, [6.9, 13.4]),
  // Batas kontrol (input, chip, tombol sekunder, IconButton) dan cincin fokus.
  pair('border', 'bg', NON_TEXT, [4.5, 3.4]),
  pair('border', 'surface', NON_TEXT, [4.0, 3.7]),
  pair('border', 'surface-2', NON_TEXT),
  pair('border', 'tab', NON_TEXT),
  pair('focus', 'bg', NON_TEXT, [14.2, 6.8]),
  pair('focus', 'surface', NON_TEXT, [12.6, 7.4]),
  pair('focus', 'surface-2', NON_TEXT),
  // Bilah proporsi (grafik non-teks, WCAG 1.4.11): hanya segmen aman yang diuji; segmen lain dikecualikan karena nilainya diulang sebagai teks.
  pair('chart-aman', 'surface', NON_TEXT),
  // Grafik Laporan (S9): batang pengeluaran dan tepi batang pemasukan membawa informasi; isi pemasukan (tint) dekoratif.
  pair('chart-expense', 'surface', NON_TEXT),
  pair('chart-expense', 'surface-2', NON_TEXT),
  pair('chart-income', 'surface', NON_TEXT),
  pair('chart-income', 'surface-2', NON_TEXT),
  pair('chart-income', 'chart-income-tint', NON_TEXT),
  // Tema terang: lime tidak terbaca di latar terang, jadi tombol primer diberi garis accent-edge.
  pair('accent-edge', 'bg', NON_TEXT, [null, 5.8], 'light'),
  pair('accent-edge', 'surface', NON_TEXT, [null, 6.3], 'light'),
  pair('accent-edge', 'tab', NON_TEXT, undefined, 'light'),
];

/**
 * Teks di atas langit kartu Aman dipakai (docs/design/meong-redesign): `lt` utama, `ls` lunak,
 * `lm` merah. Langit = `langit1` sampai separuh kartu, lalu gradasi ke `langit2` di dasar
 * (`meong-langit` di meong.css). Teks tinggal di separuh atas, tapi diuji juga di `langit-tengah`
 * (30% jalan dari `langit1` ke `langit2`, kira-kira 65% tinggi kartu) untuk teks yang diperbesar.
 * Diuji untuk tiap waktu x ruang x tema dengan nilai dari styles/meong.css (contrast.test.ts).
 */
export const skyPairs: { fg: string; bg: string; min: number }[] = [
  { fg: 'lt', bg: 'langit1', min: TEXT },
  { fg: 'lt', bg: 'langit-tengah', min: TEXT },
  { fg: 'ls', bg: 'langit1', min: TEXT },
  { fg: 'ls', bg: 'langit-tengah', min: TEXT },
  { fg: 'lm', bg: 'langit1', min: TEXT },
  { fg: 'lm', bg: 'langit-tengah', min: TEXT },
];
