import { formatRupiah, shortDateLabel, type IsoDate, type Rupiah } from '@dompetku/domain';

/** Salinan Review berdua (rancangan 30 Des 2026). Netral: tanpa "telat", peringkat, atau saran nominal. */
export const BERDUA_COPY = {
  link: 'Review berdua',
  title: (bulan: string) => `Review berdua ${bulan}`,
  money: '1. Uang bersama kita',
  noActivity: 'Belum ada catatan di periode ini.',
  change: (delta: Rupiah) =>
    delta === 0
      ? 'Tetap selama periode ini'
      : `${delta > 0 ? 'Naik' : 'Turun'} ${formatRupiah(Math.abs(delta))} selama periode ini`,
  opening: 'Awal periode',
  deposit: (nama: string) => `Setoran ${nama}`,
  income: 'Pemasukan',
  spending: 'Belanja dari uang bersama',
  withdrawn: (nama: string) => `Diambil ${nama}`,
  other: 'Lainnya',
  closing: 'Akhir periode',
  splitPaid: (nama: string, me: boolean, amount: Rupiah) =>
    `${me ? 'Kamu' : nama} juga membayar belanja bersama ${formatRupiah(amount)} dari ${
      me ? 'dompetmu' : 'dompetnya'
    }.`,
  splitNow: 'Sisa patungan sekarang:',
  settle: 'Lunasi',
  openSplit: 'Buka patungan',
  changes: (bulan: string) => `2. Yang berubah dari ${bulan}`,
  changeRow: (delta: Rupiah) => (delta > 0 ? 'naik' : 'turun'),
  noChanges: 'Belum ada perubahan kategori yang bisa dibandingkan.',
  changesLater: 'Dibandingkan sesudah periode ini selesai.',
  days: (a: string, da: number, b: string, db: number) =>
    `${a} ${String(da)} hari, ${b} ${String(db)} hari.`,
  toReport: (bulan: string) => `Lihat Laporan ${bulan}`,
  agreementSection: (bulan: string) => `3. Kesepakatan ${bulan}`,
  depositedIn: (nama: string, bulan: string) => `${nama} setor di ${bulan}`,
  ofAgreed: (deposited: Rupiah, agreed: Rupiah | null) =>
    agreed === null
      ? formatRupiah(deposited)
      : `${formatRupiah(deposited)} dari ${formatRupiah(agreed)}`,
  goals: 'Tujuan bersama',
  goalOf: (saved: Rupiah, target: Rupiah) => `${formatRupiah(saved)} dari ${formatRupiah(target)}`,
  formTitle: (bulan: string) => `Setoran ${bulan}`,
  yourDeposit: 'Setoran kamu',
  note: 'Catatan (boleh kosong)',
  visible: (nama: string) =>
    `${nama} akan melihat angka dan catatan ini. Tidak ada uang yang berpindah.`,
  propose: (nama: string) => `Ajukan ke ${nama}`,
  proposing: 'Mengajukan…',
  cancel: 'Batal',
  proposedBy: (nama: string, bulan: string) => `${nama} mengusulkan setoran ${bulan}`,
  waiting: (nama: string) => `Menunggu ${nama}`,
  agreedOn: (on: IsoDate) => `Disepakati berdua ${shortDateLabel(on)}`,
  stillAgreed: 'Yang berlaku sekarang',
  none: 'Tidak diisi',
  approve: 'Setuju',
  approving: 'Menyimpan…',
  editProposal: 'Ubah usulan',
  proposeAgain: 'Usulkan perubahan',
  proposed: (nama: string) => `Usulan dikirim ke ${nama}.`,
  approved: (bulan: string) => `Setoran ${bulan} disepakati.`,
  sendiriMode:
    'Yang tampil Review bulanan biasa karena salah satu dari kalian masih memakai mode Sendiri. Review berdua muncul sesudah mode Berdua dipilih di Pengaturan.',
  unchanged: 'Tidak ada yang berubah.',
  stale: 'Usulan sudah berubah. Angka terbaru ditampilkan; periksa lalu coba lagi.',
  network: 'Sambungan terputus. Belum tersimpan; coba lagi.',
  failed: 'Belum bisa disimpan. Muat ulang halaman lalu coba lagi.',
  noAgreement: (bulan: string) => `Belum ada kesepakatan untuk ${bulan}.`,
  budgetLink: (bulan: string) => `Rincian anggaran ${bulan}`,
  folded: 'Rencana vs kenyataan dan tanpa anggaran',
  // Beranda
  promptTag: 'BERSAMA',
  promptTitle: (bulan: string) => `Review ${bulan} siap`,
  promptBody: (dari: IsoDate, sampai: IsoDate, berikut: string) =>
    `Lihat uang bersama periode ${shortDateLabel(dari)} sampai ${shortDateLabel(sampai)}, lalu sepakati setoran ${berikut}.`,
  promptAction: 'Buka review',
  promptLine: (bulan: string) => `Review berdua ${bulan} siap`,
} as const;
