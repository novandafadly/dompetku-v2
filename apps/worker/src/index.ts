import { checkConfig, loadConfig } from './config';
import { log } from './log';
import { probeDb } from './probe-db';
import { errorCode } from './run-job';
import { startWorker } from './worker';

/**
 * Entri worker (`node worker/worker.mjs`). `--check-config`: validasi env lalu keluar 0/1 tanpa
 * menyentuh DB (dipakai runbook/deployer sebelum memasang worker). `--check-config --probe-db`:
 * sesudah env valid, satu koneksi pendek + `select 1` dengan DATABASE_URL (password salah, peran
 * atau pg_hba menolak = keluar 1, log `db_probe_failed` berisi kode SQLSTATE saja); butuh jaringan
 * ke postgres, jadi deployer menjalankannya di network worker_db, terpisah dari cek tanpa jaringan.
 */
async function main(argv: readonly string[]): Promise<number> {
  const check = checkConfig(process.env);
  if (!check.ok) {
    log('config_invalid', { fields: check.fields });
    return 1;
  }
  if (argv.includes('--check-config')) {
    log('config_ok');
    if (argv.includes('--probe-db')) {
      const probe = await probeDb(loadConfig(process.env).databaseUrl);
      if (!probe.ok) {
        log('db_probe_failed', { code: probe.code });
        return 1;
      }
      log('db_probe_ok');
    }
    return 0;
  }

  const worker = await startWorker(loadConfig(process.env));
  log('worker_started');

  let stopping = false;
  const shutdown = () => {
    if (stopping) return;
    stopping = true;
    log('worker_stopping');
    worker.stop().then(
      () => {
        log('worker_stopped');
        process.exit(0);
      },
      (err: unknown) => {
        log('worker_stop_failed', { code: errorCode(err) });
        process.exit(1);
      },
    );
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
  return -1;
}

// Gagal keras: pekerjaan yang janjinya ditolak diam-diam bisa meninggalkan job_runs 'running' dan
// pesan tak terkirim. Keluar membuat container restart dan check Healthchecks melewatkan ping.
process.on('unhandledRejection', (err) => {
  log('unhandled_rejection', { code: errorCode(err) });
  process.exit(1);
});

main(process.argv.slice(2)).then(
  (code) => {
    if (code >= 0) process.exitCode = code;
  },
  (err: unknown) => {
    log('worker_start_failed', { code: errorCode(err) });
    process.exitCode = 1;
  },
);
