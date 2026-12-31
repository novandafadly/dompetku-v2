import { PgBoss } from 'pg-boss';
import { describe, expect, it } from 'vitest';
import { dqVerdict, jobDef, JOBS } from './jobs';

// previewSchedule memakai parser cron pg-boss sendiri (tanpa koneksi DB).
const boss = new PgBoss({
  connectionString: 'postgres://x@127.0.0.1:1/x',
  schema: 'pgboss',
  createSchema: false,
});
const next = (cron: string, from: string, count = 1) =>
  boss
    .previewSchedule(cron, { tz: 'Asia/Jakarta', from: new Date(from), count })
    .map((d) => d.toISOString());

describe('JOBS', () => {
  it('jadwal tetap, semua WIB', () => {
    expect(JOBS.map((j) => [j.name, j.cron, j.tz, j.check])).toEqual([
      ['dq_reconcile', '0 1 * * *', 'Asia/Jakarta', 'dq'],
      ['purge_idempotency', '20 1 * * *', 'Asia/Jakarta', 'jobs'],
      ['purge_unfinished_users', '25 1 * * *', 'Asia/Jakarta', 'jobs'],
      ['purge_beta_waitlist', '24 1 * * *', 'Asia/Jakarta', 'jobs'],
      ['purge_audit', '30 1 * * *', 'Asia/Jakarta', 'jobs'],
      ['purge_voided', '15 1 * * 1', 'Asia/Jakarta', 'jobs'],
      ['materialize_bills', '5 0 * * *', 'Asia/Jakarta', 'jobs'],
      ['purge_wa_messages', '27 1 * * *', 'Asia/Jakarta', 'jobs'],
      ['purge_closed_accounts', '29 1 * * *', 'Asia/Jakarta', 'jobs'],
      ['wa_bills', '0 8 * * *', 'Asia/Jakarta', 'jobs'],
      ['wa_nudge', '30 19 * * *', 'Asia/Jakarta', 'jobs'],
      ['wa_outbox_check', '50 20 * * *', 'Asia/Jakarta', 'jobs'],
      ['bill_reminders_enqueue', '0,30 0-1,5-23 * * *', 'Asia/Jakarta', 'jobs'],
      ['bill_reminders_dispatch', '5,35 0-1,5-23 * * *', 'Asia/Jakarta', 'jobs'],
      ['purge_beta_invites', '26 1 * * *', 'Asia/Jakarta', 'jobs'],
      ['purge_reminders', '28 1 * * *', 'Asia/Jakarta', 'jobs'],
      ['net_worth_snapshot', '10 0 * * *', 'Asia/Jakarta', 'jobs'],
      ['price_refresh', '30 16,19 * * 1-5', 'Asia/Jakarta', 'jobs'],
      ['price_intraday', '30 9,14 * * 1-5', 'Asia/Jakarta', 'jobs'],
      ['price_request', '* * * * *', 'Asia/Jakarta', 'jobs'],
    ]);
  });

  it('nama job cocok dengan CHECK jobs.job_runs.job', () => {
    for (const j of JOBS) expect(j.name).toMatch(/^[a-z_]{1,40}$/);
  });

  it('cron 0 1 * * * WIB: dari 17:59Z berikutnya 18:00Z hari yang sama (01:00 WIB)', () => {
    expect(next('0 1 * * *', '2026-11-03T17:59:00Z')).toEqual(['2026-11-03T18:00:00.000Z']);
  });

  it('purge_voided hanya Senin 01:15 WIB', () => {
    // 2026-11-03 Selasa WIB; Senin berikutnya 2026-11-09 01:15 WIB = 2026-11-08T18:15Z.
    expect(next('15 1 * * 1', '2026-11-03T17:59:00Z', 2)).toEqual([
      '2026-11-08T18:15:00.000Z',
      '2026-11-15T18:15:00.000Z',
    ]);
  });

  it('pengingat WhatsApp: wa_bills 08:00 WIB mengisi antrean, wa_outbox_check 20:50 WIB sesudah batas kirim terakhir 20:45', () => {
    expect(JOBS.find((x) => x.name === 'wa_bills')).toMatchObject({
      kind: 'count',
      sql: "select jobs.wa_enqueue_reminders('bills') as n",
    });
    expect(JOBS.find((x) => x.name === 'wa_nudge')).toMatchObject({
      kind: 'count',
      sql: "select jobs.wa_enqueue_reminders('nudge') as n",
    });
    // 19:30 WIB = 12:30Z, sebelum batas kirim terakhir 20:45 WIB dan alert antrean 20:50 WIB.
    expect(next('30 19 * * *', '2026-11-03T12:29:00Z')).toEqual(['2026-11-03T12:30:00.000Z']);
    expect(JOBS.find((x) => x.name === 'wa_outbox_check')).toMatchObject({
      kind: 'count',
      sql: 'select jobs.wa_outbox_check() as n',
    });
    expect(next('0 8 * * *', '2026-11-03T00:59:00Z')).toEqual(['2026-11-03T01:00:00.000Z']);
    expect(next('50 20 * * *', '2026-11-03T13:49:00Z')).toEqual(['2026-11-03T13:50:00.000Z']);
  });

  it('pengingat pintar (0168): penjadwalan terpisah dari pengiriman, melewati 02:00–04:59 WIB, dan retensi 01:28 WIB', () => {
    expect(jobDef('bill_reminders_enqueue')).toMatchObject({
      kind: 'count',
      sql: 'select jobs.enqueue_bill_h1_reminders() as n',
    });
    expect(jobDef('bill_reminders_dispatch')).toMatchObject({
      kind: 'count',
      sql: 'select jobs.dispatch_in_app_reminders() as n',
    });
    expect(jobDef('purge_reminders')).toMatchObject({
      kind: 'count',
      sql: 'select jobs.purge_reminder_deliveries() as n',
    });
    // Dari 01:30 WIB (18:30Z), jadwal berikutnya meloncat ke 05:00 WIB (22:00Z), bebas backup 02:00–04:00 WIB.
    expect(next('0,30 0-1,5-23 * * *', '2026-11-03T18:29:00Z', 2)).toEqual([
      '2026-11-03T18:30:00.000Z',
      '2026-11-03T22:00:00.000Z',
    ]);
    expect(next('5,35 0-1,5-23 * * *', '2026-11-03T18:34:00Z', 2)).toEqual([
      '2026-11-03T18:35:00.000Z',
      '2026-11-03T22:05:00.000Z',
    ]);
    expect(next('28 1 * * *', '2026-11-04T17:00:00Z')).toEqual(['2026-11-04T18:28:00.000Z']);
  });

  it('purge_beta_waitlist harian 01:24 WIB (0174), di dalam jendela 01:00–01:30 sebelum backup 02:00', () => {
    const j = JOBS.find((x) => x.name === 'purge_beta_waitlist');
    expect(j).toMatchObject({ kind: 'count', sql: 'select jobs.purge_beta_waitlist() as n' });
    expect(next('24 1 * * *', '2026-11-03T18:00:00Z')).toEqual(['2026-11-03T18:24:00.000Z']);
  });

  it('purge_beta_invites harian 01:26 WIB (0173), di dalam jendela 01:00–01:30 sebelum backup 02:00', () => {
    const j = JOBS.find((x) => x.name === 'purge_beta_invites');
    expect(j).toMatchObject({ kind: 'count', sql: 'select jobs.purge_beta_invites() as n' });
    expect(next('26 1 * * *', '2026-11-03T18:00:00Z')).toEqual(['2026-11-03T18:26:00.000Z']);
  });

  it('purge_wa_messages harian 01:27 WIB (K7 S10), jam di dalam jendela 01:00–01:30, sebelum backup 02:00', () => {
    const j = JOBS.find((x) => x.name === 'purge_wa_messages');
    expect(j).toMatchObject({ kind: 'count', sql: 'select jobs.purge_wa_messages() as n' });
    expect(next('27 1 * * *', '2026-11-04T17:00:00Z', 2)).toEqual([
      '2026-11-04T18:27:00.000Z',
      '2026-11-05T18:27:00.000Z',
    ]);
  });

  it('materialize_bills harian 00:05 WIB (K3 S9): dari 17:00Z berikutnya 17:05Z = 00:05 WIB', () => {
    const j = JOBS.find((x) => x.name === 'materialize_bills');
    expect(j).toMatchObject({ kind: 'count', sql: 'select jobs.materialize_bills() as n' });
    expect(next('5 0 * * *', '2026-11-04T17:00:00Z', 2)).toEqual([
      '2026-11-04T17:05:00.000Z',
      '2026-11-05T17:05:00.000Z',
    ]);
  });

  it('net_worth_snapshot harian 00:10 WIB (K10 S14), sesudah materialize_bills 00:05', () => {
    expect(jobDef('net_worth_snapshot')).toMatchObject({
      kind: 'count',
      sql: 'select jobs.net_worth_snapshot() as n',
    });
    expect(next('10 0 * * *', '2026-11-04T17:00:00Z', 2)).toEqual([
      '2026-11-04T17:10:00.000Z',
      '2026-11-05T17:10:00.000Z',
    ]);
  });

  it('price_refresh 16:30 dan 19:30 WIB Senin–Jumat saja (K9 S14), kind price tanpa SQL', () => {
    const j = jobDef('price_refresh');
    expect(j.kind).toBe('price');
    expect('sql' in j).toBe(false);
    // Jumat 2026-11-13 WIB: 16:30 dan 19:30, lalu Senin 2026-11-16 (Sabtu/Minggu dilewati).
    expect(next(j.cron, '2026-11-13T00:00:00Z', 4)).toEqual([
      '2026-11-13T09:30:00.000Z',
      '2026-11-13T12:30:00.000Z',
      '2026-11-16T09:30:00.000Z',
      '2026-11-16T12:30:00.000Z',
    ]);
  });

  it('price_intraday 09:30 dan 14:30 WIB Senin–Jumat; price_request tiap menit, mode sesuai', () => {
    expect(jobDef('price_intraday')).toMatchObject({ kind: 'price', mode: 'intraday' });
    expect(jobDef('price_request')).toMatchObject({ kind: 'price', mode: 'request' });
    expect(jobDef('price_refresh')).toMatchObject({ kind: 'price', mode: 'close' });
    // Jumat 2026-11-13 WIB: 09:30 dan 14:30, lalu Senin 2026-11-16.
    expect(next(jobDef('price_intraday').cron, '2026-11-13T00:00:00Z', 4)).toEqual([
      '2026-11-13T02:30:00.000Z',
      '2026-11-13T07:30:00.000Z',
      '2026-11-16T02:30:00.000Z',
      '2026-11-16T07:30:00.000Z',
    ]);
  });

  it('tidak bentrok dengan backup 02:00 WIB dan uji restore Minggu 04:00 WIB', () => {
    for (const j of JOBS) {
      if (j.kind === 'price') continue; // siang/sore WIB atau tiap menit tanpa pekerjaan berat, diuji di atas
      if (j.name === 'wa_bills' || j.name === 'wa_nudge' || j.name === 'wa_outbox_check') continue; // 08:00, 19:30, 20:50 WIB, diuji di atas
      if (j.name === 'bill_reminders_enqueue' || j.name === 'bill_reminders_dispatch') {
        for (const at of next(j.cron, '2026-11-01T00:00:00Z', 96)) {
          const wib = (new Date(at).getUTCHours() + 7) % 24;
          expect(wib < 2 || wib >= 5, `${j.name} ${at}`).toBe(true);
        }
        continue;
      }
      for (const at of next(j.cron, '2026-11-01T00:00:00Z', 14)) {
        // Jam WIB = UTC + 7; semua job selesai sebelum 02:00 (statement_timeout 60 s).
        const d = new Date(at);
        const wib = (d.getUTCHours() + 7) % 24;
        if (j.name === 'materialize_bills' || j.name === 'net_worth_snapshot') {
          // 00:05/00:10 WIB: selesai (statement_timeout 60 s) jauh sebelum jendela 01:00–01:30.
          expect([wib, d.getUTCMinutes()], `${j.name} ${at}`).toEqual([
            0,
            j.name === 'materialize_bills' ? 5 : 10,
          ]);
        } else {
          expect(wib, `${j.name} ${at}`).toBe(1);
          expect(d.getUTCMinutes(), `${j.name} ${at}`).toBeLessThanOrEqual(30);
        }
      }
    }
  });
});

describe('dqVerdict (R20)', () => {
  const nol = [
    { check_id: 'DQ01', severity: 'error', violations: 0 },
    { check_id: 'DQ04b', severity: 'error', violations: 0 },
    { check_id: 'DQ07', severity: 'warn', violations: 0 },
    { check_id: 'DQ10', severity: 'warn', violations: 0 },
  ] as const;

  it('semua 0 → ok tanpa baris', () => {
    expect(dqVerdict([...nol])).toEqual({ status: 'ok', lines: [], total: 0 });
  });

  it('warn > 0 (selain DQ07) → fail', () => {
    const rows = nol.map((r) => (r.check_id === 'DQ10' ? { ...r, violations: 2 } : r));
    expect(dqVerdict(rows)).toEqual({ status: 'fail', lines: ['DQ10 warn 2'], total: 2 });
  });

  it('error > 0 → fail, semua baris > 0 dicantumkan', () => {
    const rows = nol.map((r) =>
      r.check_id === 'DQ04b'
        ? { ...r, violations: 1 }
        : r.check_id === 'DQ07'
          ? { ...r, violations: 3 }
          : r,
    );
    expect(dqVerdict(rows)).toEqual({
      status: 'fail',
      lines: ['DQ04b error 1', 'DQ07 warn 3'],
      total: 4,
    });
  });

  it('hanya DQ07 > 0 → ok, DQ07 dicantumkan di body', () => {
    const rows = nol.map((r) => (r.check_id === 'DQ07' ? { ...r, violations: 5 } : r));
    expect(dqVerdict(rows)).toEqual({ status: 'ok', lines: ['DQ07 warn 5'], total: 5 });
  });
});
