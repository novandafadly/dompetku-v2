import { formatRupiah, shortDateLabel, type IsoDate, type Rupiah } from '@dompetku/domain';
import type { Ruang } from '@/features/ledger/types';

/**
 * Salinan UI Tujuan tabungan (S13, bingkai `docs/design/s13-bingkai.md` "Salinan final S13").
 * Istilah baku `Tujuan` (tidak pernah "Goal"), tanpa tanda seru, tanpa "rumah tangga"; galat tanpa
 * nominal (nominal yang tampil di sini selalu data, bukan pesan galat). Nominal lewat
 * `formatRupiah`; UI tidak menjumlah.
 */

const RUANG_LABEL: Record<Ruang, string> = { pribadi: 'Pribadi', bersama: 'Bersama' };

/** `25 Mar 2027` (tanggal pasti, dengan tahun). */
export function dateWithYear(d: IsoDate): string {
  return `${shortDateLabel(d)} ${d.slice(0, 4)}`;
}

const BULAN = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
] as const;

/** Nama bulan penuh dari tanggal ISO (`2027-01-24` = `Januari`): label periode gajian dari tanggal akhirnya. */
export function monthName(d: IsoDate): string {
  return BULAN[Number(d.slice(5, 7)) - 1] ?? '';
}

export const TUJUAN_COPY = {
  // Segmen dan daftar (TJ1, TJ2)
  segment: 'Tujuan',
  heading: 'Tujuan',
  add: 'Tambah tujuan',
  allHaveGoals:
    'Semua dompet tabungan sudah punya tujuan. Selesaikan atau arsipkan salah satunya, atau tambah dompet tabungan baru.',
  addWallet: 'Tambah dompet tabungan',
  emptyNoWalletTitle: 'Belum ada dompet tabungan.',
  emptyNoWalletDescription:
    'Tujuan menempel pada satu dompet tabungan. Progresnya mengikuti saldo dompet itu.',
  emptyNoGoalTitle: 'Belum ada tujuan.',
  emptyNoGoalDescription:
    'Pilih dompet tabungan, isi target, dan lihat progresnya dari saldo dompet itu.',
  closedGroup: (n: number) => `Selesai dan diarsipkan (${String(n)})`,
  completedOn: (d: IsoDate) => `Selesai ${dateWithYear(d)}`,
  archivedOn: (d: IsoDate) => `Diarsipkan ${dateWithYear(d)}`,
  targetShort: (target: Rupiah) => `target ${formatRupiah(target)}`,
  walletArchived: 'Dompet sudah diarsipkan',
  loading: 'Memuat tujuan…',
  failedTitle: 'Tujuan belum bisa dimuat.',
  failedDescription: 'Sambungan ke server terputus. Catatan yang sudah tersimpan tidak hilang.',
  // Kartu (TJ3)
  ofTarget: (target: Rupiah) => `dari ${formatRupiah(target)}`,
  pct: (n: number) => `${String(n)}%`,
  belowOne: 'Kurang dari 1%',
  nothingSaved: 'Belum ada yang terkumpul',
  targetLine: (target: Rupiah) => `Target ${formatRupiah(target)}`,
  remaining: (n: Rupiah) => `Sisa ${formatRupiah(n)}`,
  remainingUntil: (n: Rupiah, on: IsoDate) => `Sisa ${formatRupiah(n)} sampai ${dateWithYear(on)}`,
  targetUntil: (target: Rupiah, on: IsoDate) =>
    `Target ${formatRupiah(target)} sampai ${dateWithYear(on)}`,
  needPerMonth: (n: Rupiah, on: IsoDate) =>
    `Perlu ${formatRupiah(n)}/bulan sampai ${dateWithYear(on)}`,
  needOnce: (n: Rupiah, on: IsoDate) => `Perlu ${formatRupiah(n)} sampai ${dateWithYear(on)}`,
  needNote: 'Dihitung per periode gajian, jadi angkanya bisa berubah menjelang tanggal gajian.',
  fillVia: (wallet: string) => `Isi lewat Transfer ke ${wallet}.`,
  walletNegative: (wallet: string) => `Saldo ${wallet} sedang minus, jadi progres dihitung 0%.`,
  reached: 'Tercapai',
  finishHint: (wallet: string) => `Selesaikan supaya ${wallet} bisa dipakai untuk tujuan baru.`,
  finish: 'Selesaikan tujuan',
  overdue: 'Lewat tanggal target',
  overdueHint: (on: IsoDate) =>
    `Target ${dateWithYear(on)} sudah lewat. Ubah tanggal atau hapus tanggalnya.`,
  edit: 'Ubah',
  archive: 'Arsipkan',
  viewWallet: 'Lihat dompet',
  // Detail dompet (TJ9)
  viewAll: 'Lihat semua tujuan',
  walletNoGoal: (wallet: string) => `Belum ada tujuan untuk ${wallet}.`,
  walletNoGoalHint: 'Pasang target, dan progresnya mengikuti saldo dompet ini.',
  create: 'Buat tujuan',
  createdBy: (name: string) => `Dibuat ${name}`,
  progressText: (pct: number, saved: Rupiah, target: Rupiah) =>
    saved === 0
      ? `Belum ada yang terkumpul dari ${formatRupiah(target)}`
      : pct === 0
        ? `Kurang dari 1 persen, ${formatRupiah(saved)} dari ${formatRupiah(target)}`
        : `${String(pct)} persen, ${formatRupiah(saved)} dari ${formatRupiah(target)}`,
  // Sheet Tambah / Ubah (TJ4, TJ5)
  addTitle: 'Tambah tujuan',
  editTitle: 'Ubah tujuan',
  nameField: 'Nama tujuan',
  nameHint: 'Misalnya Dana darurat atau Liburan Desember.',
  nameLeft: (n: number) => `Sisa ${String(n)} huruf.`,
  targetField: 'Target',
  walletField: 'Dompet tabungan',
  walletLocked: (wallet: string) => `Dompet: ${wallet}`,
  walletHasMoney: (wallet: string, balance: Rupiah) =>
    `Sudah ada ${formatRupiah(balance)} di ${wallet}. Progres dimulai dari saldo ini.`,
  walletEmpty: (wallet: string) => `${wallet} masih kosong. Isi lewat Transfer kapan saja.`,
  walletOnlySavings:
    'Hanya dompet tabungan yang bisa punya tujuan. Untuk dompet lain, buat dompet tabungan lalu pindahkan isinya.',
  dateField: 'Tanggal target (opsional)',
  dateHint:
    'Kosongkan bila tidak ada tenggat. Dengan tanggal, DompetKu menghitung berapa perlu disisihkan per bulan.',
  clearDate: 'Hapus tanggal',
  walletLockedNote:
    'Dompet tidak bisa diganti. Arsipkan tujuan ini lalu buat tujuan baru di dompet lain.',
  save: 'Simpan tujuan',
  saveChanges: 'Simpan perubahan',
  retry: 'Coba lagi',
  // Lembar Ubah: tujuan baru diubah pihak lain sejak lembar dibuka (B2/B4). Tenang: tanpa merah dan
  // tanpa menyalahkan; angka terbaru tampil, isian tidak hilang tanpa dipilih.
  conflictTitle: (by: string | null, byYou: boolean) =>
    byYou
      ? 'Tujuan ini baru kamu ubah dari layar lain.'
      : by === null
        ? 'Tujuan ini baru diubah.'
        : `${by} baru mengubah tujuan ini.`,
  conflictBody: 'Perubahanmu belum tersimpan. Isianmu masih ada di bawah.',
  conflictLatest: 'Angka terbaru',
  conflictName: 'Nama',
  conflictTarget: 'Target',
  conflictDate: 'Tanggal target',
  conflictNoDate: 'Tanpa tanggal',
  conflictUseLatest: 'Pakai angka terbaru',
  conflictKeepMine: 'Simpan punyaku',
  goneTitle: (by: string | null, byYou: boolean, status: 'completed' | 'archived') => {
    const verb = status === 'completed' ? 'selesaikan' : 'arsipkan';
    const meVerb = status === 'completed' ? 'menyelesaikan' : 'mengarsipkan';
    return byYou
      ? `Tujuan ini baru kamu ${verb} dari layar lain.`
      : by === null
        ? `Tujuan ini baru di${verb}.`
        : `${by} baru ${meVerb} tujuan ini.`;
  },
  goneBody: 'Perubahanmu tidak disimpan.',
  goneClose: 'Tutup',
  createdToast: (name: string, ruang: Ruang) => `Tujuan ${name} dibuat di ${RUANG_LABEL[ruang]}`,
  updatedToast: (name: string, ruang: Ruang) =>
    `Tujuan ${name} diperbarui di ${RUANG_LABEL[ruang]}`,
  sheetTitle: (base: string, ruang: Ruang) => `${base} · ${RUANG_LABEL[ruang]}`,
  // Dialog (TJ6, TJ7) dan Pulihkan (TJ8)
  finishTitle: (name: string) => `Selesaikan ${name}?`,
  finishBody: (wallet: string) =>
    `Tujuan pindah ke Selesai dan diarsipkan. Saldo ${wallet} tidak berubah, dan ${wallet} bisa dipakai untuk tujuan baru.`,
  finishConfirm: 'Selesaikan',
  back: 'Kembali',
  completedToast: (name: string) => `Tujuan ${name} selesai`,
  undo: 'Urungkan',
  // Porsi setoran Tujuan Bersama (0164): kartu dan lembar Atur porsi. Tanpa merah, peringkat, atau
  // kata penagih; nama dan nominal hanya sebagai data.
  // Setor (PR 3): membuka Transfer antar ruang dengan dompet tujuan terisi; tanpa kata penagih.
  setorButton: 'Setor',
  setorButtonLabel: (name: string) => `Setor ke tujuan ${name}`,
  shareButton: 'Atur porsi',
  shareButtonLabel: (name: string) => `Atur porsi tujuan ${name}`,
  shareHeading: 'Porsi setoran',
  shareYou: 'Kamu',
  sharePerson: (who: string, pct: number) =>
    pct === 0 ? `${who} · Tanpa porsi` : `${who} · porsi ${String(pct)}%`,
  shareProgress: (net: Rupiah, share: Rupiah) => `${formatRupiah(net)} dari ${formatRupiah(share)}`,
  shareMonth: (label: string, period: string, done: Rupiah | null, left: Rupiah) =>
    done === null
      ? `${label} (${period}): sisa ${formatRupiah(left)}`
      : `${label} (${period}): sudah ${formatRupiah(done)}, sisa ${formatRupiah(left)}`,
  shareMonthDone: (label: string, period: string) => `${label} (${period}): sudah terpenuhi`,
  shareNotInSafe: 'Sisa ini belum dikurangi dari Aman dipakai.',
  shareOver: (n: Rupiah) => `${formatRupiah(n)} di atas porsi`,
  shareInOut: (inn: Rupiah, out: Rupiah) =>
    `Setor ${formatRupiah(inn)}, diambil ${formatRupiah(out)}`,
  shareInOnly: (inn: Rupiah) => `Setor ${formatRupiah(inn)}`,
  /** `Saldo awal, Kas Rumah, dan lainnya` (nama dari SQL; paling banyak dua nama). */
  sharedSources: (names: readonly string[], other: boolean) => {
    const shown = names.slice(0, 2);
    const more = other || names.length > 2;
    if (shown.length === 0) return '';
    if (more) return `${shown.join(', ')}, dan lainnya`;
    return shown.join(' dan ');
  },
  sharedMoney: 'Uang bersama',
  shareSetBy: (name: string, on: IsoDate) => `Porsi diatur ${name}, ${dateWithYear(on)}.`,
  shareChangedBy: (name: string, on: IsoDate) => `Porsi diubah ${name}, ${dateWithYear(on)}.`,
  sharePrevious: (parts: readonly { name: string; percent: number }[]) =>
    `Sebelumnya ${parts.map((p) => `${p.name} ${String(p.percent)}%`).join(', ')}.`,
  shareStopped: 'Porsi dihentikan',
  // Lembar Atur porsi
  shareSheetTitle: 'Atur porsi',
  shareSheetIntro: (goal: string) =>
    `Porsi setoran untuk ${goal}. Total dua orang selalu 100%. Uang di dompet tujuan yang bukan atas nama siapa pun tetap uang bersama.`,
  shareSplitEven: 'Bagi rata 50:50',
  shareSplitCustom: 'Atur sendiri',
  sharePercentField: (who: string) => `Porsi ${who} (%)`,
  sharePercentHint: 'Isian lain menyesuaikan, total tetap 100.',
  shareStartLegend: 'Dihitung sejak',
  shareStartGoal: 'Sejak tujuan dibuat',
  shareStartToday: 'Mulai hari ini',
  shareStartNote: 'Tanggal mulai tidak berubah lagi sesudah porsi pertama diatur.',
  sharePreviewHeading: 'Pratinjau',
  sharePreviewLoading: 'Menghitung…',
  sharePreviewFailed: 'Pratinjau belum bisa dimuat. Simpan tetap aman dicoba.',
  shareToShare: 'Yang dibagi',
  shareToShareFormula: (target: Rupiah, shared: Rupiah) =>
    `Target ${formatRupiah(target)} dikurangi uang bersama ${formatRupiah(shared)}`,
  shareToShareReached: (target: Rupiah, shared: Rupiah) =>
    `Uang bersama ${formatRupiah(shared)} sudah mencapai target ${formatRupiah(target)}, jadi tidak ada yang perlu dibagi`,
  shareStartGoalOn: (on: IsoDate) => `Sejak tujuan dibuat, ${dateWithYear(on)}`,
  shareVisible: (partner: string) =>
    `${partner} melihat porsi ini di kartu. Uang yang sudah masuk tidak berubah.`,
  shareNeedThisMonth: (n: Rupiah) => `Perlu ${formatRupiah(n)} bulan ini`,
  shareSave: 'Simpan porsi',
  shareSavedToast: (name: string) => `Porsi ${name} disimpan`,
  shareStop: 'Hentikan porsi',
  shareStopTitle: 'Hentikan porsi?',
  shareStopBody:
    'Kartu kembali ke angka perlu per bulan dari tujuan. Setoran yang sudah tercatat tidak berubah, dan porsi bisa diatur lagi kapan saja.',
  shareStopConfirm: 'Hentikan',
  shareStoppedToast: (name: string) => `Porsi ${name} dihentikan`,
  shareChangedNotice:
    'Porsi baru saja diubah di perangkat lain. Angka terbaru sudah ditampilkan, periksa lalu simpan lagi bila perlu.',
  shareUnchanged: 'Porsi sudah sama, tidak ada yang berubah.',
  archiveTitle: (name: string) => `Arsipkan ${name}?`,
  archiveBody: (wallet: string) =>
    `Tujuan berhenti dilacak. Saldo ${wallet} tidak berubah. Kamu bisa memulihkannya dari Selesai dan diarsipkan.`,
  archiveShared: (partner: string) => `Tujuan ini juga hilang dari Rencana ${partner}.`,
  archiveConfirm: 'Arsipkan',
  archivedToast: (name: string) => `Tujuan ${name} diarsipkan`,
  restore: 'Pulihkan',
  restoreLabel: (name: string) => `Pulihkan tujuan ${name}`,
  restoredToast: (name: string) => `Tujuan ${name} aktif lagi`,
  undoFailed: 'Belum bisa diurungkan. Muat ulang halaman, lalu coba lagi.',
} as const;
