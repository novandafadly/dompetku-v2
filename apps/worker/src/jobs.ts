import type { PriceMode } from './price-refresh';

/**
 * Job terjadwal worker (AFD §5, BSD §10). Semua WIB; jendela 01:00–01:30 WIB tidak bentrok
 * dengan base backup 02:00 dan uji restore Minggu 04:00 (runbook S2). materialize_bills (S9, K3)
 * jalan 00:05 WIB, sesudah pergantian hari WIB dan sebelum jendela itu, supaya dq_reconcile 01:00
 * melihat kemunculan hari ini. statement_timeout role worker 60 s, jadi tiap job selesai jauh
 * sebelum job berikutnya dan sebelum 02:00. net_worth_snapshot (S14, K10) 00:10 WIB untuk H−1, sesudah
 * materialize_bills. price_refresh (S14, K9) 16:30 dan 19:30 WIB Senin–Jumat, di luar jendela malam.
 */
export type JobName =
  | 'dq_reconcile'
  | 'purge_idempotency'
  | 'purge_unfinished_users'
  | 'purge_beta_waitlist'
  | 'purge_audit'
  | 'purge_voided'
  | 'materialize_bills'
  | 'purge_wa_messages'
  | 'purge_closed_accounts'
  | 'purge_beta_invites'
  | 'wa_bills'
  | 'wa_nudge'
  | 'wa_outbox_check'
  | 'bill_reminders_enqueue'
  | 'bill_reminders_dispatch'
  | 'purge_reminders'
  | 'net_worth_snapshot'
  | 'price_refresh'
  | 'price_intraday'
  | 'price_request';

interface JobBase {
  name: JobName;
  cron: string;
  tz: 'Asia/Jakarta';
  /** Check Healthchecks: `dq` (dompetku-dq) atau `jobs` (dompetku-jobs). */
  check: 'dq' | 'jobs';
}

/**
 * `count`: fungsi mengembalikan int (baris terhapus/dibuat); `dq`: tabel cek DQ; `price`: harga dari
 * PriceSource lewat jobs.price_targets/price_ingest (price-refresh.ts), tanpa SQL tetap.
 */
export type JobDef =
  | (JobBase & { kind: 'count' | 'dq'; sql: string })
  | (JobBase & { kind: 'price'; mode: PriceMode });

const TZ = 'Asia/Jakarta';

export const JOBS: readonly JobDef[] = [
  {
    name: 'dq_reconcile',
    cron: '0 1 * * *',
    tz: TZ,
    check: 'dq',
    kind: 'dq',
    sql: 'select check_id, severity, violations from jobs.dq_reconcile()',
  },
  {
    name: 'purge_idempotency',
    cron: '20 1 * * *',
    tz: TZ,
    check: 'jobs',
    kind: 'count',
    sql: 'select jobs.purge_idempotency() as n',
  },
  {
    name: 'purge_unfinished_users',
    cron: '25 1 * * *',
    tz: TZ,
    check: 'jobs',
    kind: 'count',
    sql: 'select jobs.purge_unfinished_users() as n',
  },
  {
    // Daftar tunggu beta Sakuvo (0174): alamat paling lama 6 bulan sesudah konfirmasi atau segera bila
    // sudah punya akun, tantangan > 1 jam dibuang. 01:24 WIB, di dalam jendela sebelum backup 02:00.
    name: 'purge_beta_waitlist',
    cron: '24 1 * * *',
    tz: TZ,
    check: 'jobs',
    kind: 'count',
    sql: 'select jobs.purge_beta_waitlist() as n',
  },
  {
    name: 'purge_audit',
    cron: '30 1 * * *',
    tz: TZ,
    check: 'jobs',
    kind: 'count',
    sql: 'select jobs.purge_audit() as n',
  },
  {
    // AFD §5 "mingguan": Senin.
    name: 'purge_voided',
    cron: '15 1 * * 1',
    tz: TZ,
    check: 'jobs',
    kind: 'count',
    sql: 'select jobs.purge_voided() as n',
  },
  {
    // S9 (K3): kemunculan tagihan aktif sampai akhir periode gajian berikutnya (idempoten).
    name: 'materialize_bills',
    cron: '5 0 * * *',
    tz: TZ,
    check: 'jobs',
    kind: 'count',
    sql: 'select jobs.materialize_bills() as n',
  },
  {
    // S10 (K7): retensi pesan WhatsApp 14 hari (di dalam retensi idempotensi 30 hari).
    name: 'purge_wa_messages',
    cron: '27 1 * * *',
    tz: TZ,
    check: 'jobs',
    kind: 'count',
    sql: 'select jobs.purge_wa_messages() as n',
  },
  {
    // Hapus akun (0155): akun yang masa tenggang 30 harinya habis dianonimkan dan ruang
    // Pribadinya dihapus. Harian 01:29 WIB, di dalam jendela sebelum backup 02:00.
    name: 'purge_closed_accounts',
    cron: '29 1 * * *',
    tz: TZ,
    check: 'jobs',
    kind: 'count',
    sql: 'select jobs.purge_closed_accounts() as n',
  },
  {
    // Pengingat WhatsApp (0163): 08:00 WIB mengisi antrean tagihan hari ini. Worker hanya mengisi
    // tabel; yang mengirim proses web (instrumentation.ts). Tanpa saklar menyala tidak ada baris.
    name: 'wa_bills',
    cron: '0 8 * * *',
    tz: TZ,
    check: 'jobs',
    kind: 'count',
    sql: "select jobs.wa_enqueue_reminders('bills') as n",
  },
  {
    // Pengingat WhatsApp (0163): 19:30 WIB mengisi antrean ajakan mencatat (paling lambat terkirim
    // 20:45, lewat itu dibatalkan). Syarat per orang dihitung SQL; sekali per masa kosong.
    name: 'wa_nudge',
    cron: '30 19 * * *',
    tz: TZ,
    check: 'jobs',
    kind: 'count',
    sql: "select jobs.wa_enqueue_reminders('nudge') as n",
  },
  {
    // Pengingat WhatsApp (0163): 20:50 WIB (sesudah batas kirim terakhir 20:45) galat bila ada baris
    // macet; kode galat DK500 sampai ke Healthchecks tanpa nama, nominal, atau nomor.
    name: 'wa_outbox_check',
    cron: '50 20 * * *',
    tz: TZ,
    check: 'jobs',
    kind: 'count',
    sql: 'select jobs.wa_outbox_check() as n',
  },
  {
    // Pengingat pintar (0168): penjadwalan tagihan H-1 tiap 30 menit (di luar jendela backup/restore
    // 02:00–04:59 WIB) agar melayani WIB/WITA/WIT serta transisi jam tenang per pengguna.
    name: 'bill_reminders_enqueue',
    cron: '0,30 0-1,5-23 * * *',
    tz: TZ,
    check: 'jobs',
    kind: 'count',
    sql: 'select jobs.enqueue_bill_h1_reminders() as n',
  },
  {
    // Pengingat pintar (0168): pengiriman dalam aplikasi, 5 menit sesudah penjadwalan; memeriksa
    // ulang tagihan, keanggotaan ruang, tutup akun, jam tenang, dan frekuensi maksimal.
    name: 'bill_reminders_dispatch',
    cron: '5,35 0-1,5-23 * * *',
    tz: TZ,
    check: 'jobs',
    kind: 'count',
    sql: 'select jobs.dispatch_in_app_reminders() as n',
  },
  {
    // Undangan beta (0173): email undangan yang tidak dipakai dianonimkan 30 hari sesudah kedaluwarsa
    // atau dicabut. 01:26 WIB, di dalam jendela sebelum backup 02:00.
    name: 'purge_beta_invites',
    cron: '26 1 * * *',
    tz: TZ,
    check: 'jobs',
    kind: 'count',
    sql: 'select jobs.purge_beta_invites() as n',
  },
  {
    // Pengingat pintar (0168): retensi 30 hari baris pengiriman; 01:28 WIB sebelum backup 02:00.
    name: 'purge_reminders',
    cron: '28 1 * * *',
    tz: TZ,
    check: 'jobs',
    kind: 'count',
    sql: 'select jobs.purge_reminder_deliveries() as n',
  },
  {
    // S14 (K10): snapshot kekayaan bersih H−1 + hari kotor (maks 400 hari), idempoten.
    name: 'net_worth_snapshot',
    cron: '10 0 * * *',
    tz: TZ,
    check: 'jobs',
    kind: 'count',
    sql: 'select jobs.net_worth_snapshot() as n',
  },
  {
    // S14 (K9): sesudah tutup bursa; 19:30 hanya bila 16:30 belum mendapat harga hari itu, dan hari
    // di app.holidays dilewati (price-refresh.ts). Tanpa PRICE_PROVIDER: dilewati tanpa job_runs.
    name: 'price_refresh',
    cron: '30 16,19 * * 1-5',
    tz: TZ,
    check: 'jobs',
    kind: 'price',
    mode: 'close',
  },
  {
    // Harga berjalan saat bursa buka (09:30 dan 14:30 WIB, Senin–Jumat): bertanda sementara, ditimpa
    // penutupan 16:30. Di luar jam 09:00–16:15 atau hari libur dilewati (price-refresh.ts).
    name: 'price_intraday',
    cron: '30 9,14 * * 1-5',
    tz: TZ,
    check: 'jobs',
    kind: 'price',
    mode: 'intraday',
  },
  {
    // Tombol "Perbarui harga" (batas 15 menit per ruang di SQL): poll tiap menit; tanpa permintaan tertunda
    // tidak ada job_runs, ping, atau log (run-job.ts), jadi tidak berisik.
    name: 'price_request',
    cron: '* * * * *',
    tz: TZ,
    check: 'jobs',
    kind: 'price',
    mode: 'request',
  },
];

export function jobDef(name: JobName): JobDef {
  const job = JOBS.find((j) => j.name === name);
  if (!job) throw new Error(`job tidak dikenal: ${name}`);
  return job;
}

export interface DqRow {
  check_id: string;
  severity: 'error' | 'warn';
  violations: number;
}

/** DQ07 (saldo negatif, warn) tidak memicu alert; jumlahnya hanya dicantumkan di ping sukses. */
const INFO_ONLY = new Set(['DQ07']);

/**
 * R20: `fail` bila ada cek dengan pelanggaran > 0 (error atau warn) selain DQ07.
 * `lines` = semua cek > 0 dalam urutan keluaran dq_run.
 */
export function dqVerdict(rows: readonly DqRow[]): {
  status: 'ok' | 'fail';
  lines: string[];
  total: number;
} {
  const hits = rows.filter((r) => r.violations > 0);
  return {
    status: hits.some((r) => !INFO_ONLY.has(r.check_id)) ? 'fail' : 'ok',
    lines: hits.map((r) => `${r.check_id} ${r.severity} ${String(r.violations)}`),
    total: rows.reduce((s, r) => s + r.violations, 0),
  };
}
