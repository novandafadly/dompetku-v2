/**
 * Perintah bot WhatsApp yang disebut di balasan `bantuan` dan di halaman WhatsApp: satu sumber,
 * dipakai server dan klien. Setiap contoh dijaga tes terhadap `parseMessage`
 * (`server/wa/parse.test.ts`), jadi daftar ini tidak bisa menyimpang dari kode.
 */
export interface WaCommand {
  /** Persis yang diketik pengguna. */
  contoh: string;
  /** Penjelasan singkat. */
  arti: string;
}

export const WA_COMMANDS: readonly WaCommand[] = [
  { contoh: '25rb makan siang', arti: 'catat pengeluaran' },
  { contoh: '+5jt gaji', arti: 'catat pemasukan' },
  { contoh: 'makan siang 23rb @cimb', arti: 'pilih dompet dengan @nama' },
  { contoh: '25rb makan kemarin', arti: 'tanggal lain: kemarin, tgl 9, tgl 9/11' },
  { contoh: 'b 25rb makan', arti: 'catat di ruang Bersama' },
  { contoh: 'saldo', arti: 'lihat saldo (saldo bersama untuk Bersama)' },
  { contoh: 'aman', arti: 'lihat uang aman dipakai (aman bersama untuk Bersama)' },
  { contoh: 'batal', arti: 'batalkan catatan terakhir (dalam 10 menit)' },
  { contoh: 'stop', arti: 'matikan pengingat' },
];
