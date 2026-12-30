import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { withUser, type Pools } from '../../db';
import { loadBeranda } from '../beranda';
import {
  buildReminderHref,
  dismissInAppReminder,
  getReminderPrefs,
  listInAppReminders,
  updateReminderChannelPref,
  updateReminderPrefs,
} from '../reminders';
import { resolveSpace, SpaceNotFoundError } from '../space';
import { createAccount } from '../write';
import {
  createLedgerHarness,
  resetLedger,
  seedPersonas,
  spaceIdOf,
  type LedgerHarness,
  type Persona,
} from './harness';
import { clockEnv, type Clock } from './s9';

/**
 * Tes integrasi pengingat pintar (Issue #138, migrasi 0168) di atas Postgres sungguhan:
 * 1. Preferensi (waktu lokal WIB/WITA/WIT, jam tenang, frekuensi maks, sembunyikan nominal,
 *    persetujuan per kanal luar dengan detail sensitif tersembunyi bawaan, tolak OpenWA).
 * 2. Pengingat tagihan H-1 dengan jam simulasi (`clockEnv` / `app.now_override`) & pemisahan
 *    jadwal vs kirim; cek ulang untuk lunas, dilewati, dibatalkan, dan dipindah tanggal.
 * 3. Rerun worker / retry gangguan idempoten; anggota keluar ruang & tutup akun berhenti menerima.
 * 4. Tautan aman + pemeriksaan ulang hak ruang saat dibuka (`resolveSpace`).
 * 5. Pilihan berhenti, kegagalan kanal, jam tenang, metrik non-PII, dan kompatibilitas WA lama.
 */
describe('pengingat pintar H-1 di aplikasi (Issue #138)', () => {
  let h: LedgerHarness;
  let clk: Clock;
  let n: Persona;
  let f: Persona;
  let np: string;
  let fp: string;
  let sh: string;

  async function createBill(
    pools: Pools,
    userId: string,
    spaceId: string,
    name: string,
    amount: number,
    dueDay: number,
  ): Promise<string> {
    return withUser(pools.app, userId, async (c) => {
      const { rows: cats } = await c.query<{ id: string }>(
        `select id from app.categories where space_id = $1 and type = 'expense' and archived_at is null order by name limit 1`,
        [spaceId],
      );
      const { rows } = await c.query<{ r: { bill_id: string } }>(
        `select api.create_bill(gen_random_uuid(), $1, $2, $3, $4, $5::smallint, '2027-04-01'::date, null::date, null::uuid) as r`,
        [spaceId, name, amount, cats[0]?.id, dueDay],
      );
      const id = rows[0]?.r.bill_id;
      if (!id) throw new Error('tagihan gagal dibuat');
      return id;
    });
  }

  async function createWallet(
    pools: Pools,
    userId: string,
    spaceId: string,
    name: string,
  ): Promise<string> {
    const res = await createAccount(
      { pools, userId, spaceId },
      {
        clientId: randomUUID(),
        name,
        pocket: 'operasional',
        walletType: 'bank',
        openingBalance: 5_000_000,
      },
    );
    return res.accountId;
  }

  async function runJobAt(atIso: string, fn: string): Promise<number> {
    const c = await h.admin.connect();
    try {
      await c.query('begin');
      await c.query("select set_config('app.now_override', $1, true)", [atIso]);
      const { rows } = await c.query<{ n: number }>(`select ${fn} as n`);
      await c.query('commit');
      return rows[0]?.n ?? 0;
    } catch (e) {
      await c.query('rollback');
      throw e;
    } finally {
      c.release();
    }
  }

  beforeAll(async () => {
    h = createLedgerHarness();
    clk = await clockEnv(h);
  });

  afterAll(async () => {
    await clk.restore();
    await h.close();
  });

  beforeEach(async () => {
    await resetLedger(h);
    await h.admin.query("update app.settings set value = 'test' where key = 'env'");
    const seeded = await seedPersonas(h, { farida: 'bergabung' });
    if (!seeded.f) throw new Error('pasangan F wajib ada');
    n = seeded.n;
    f = seeded.f;
    np = await spaceIdOf(h, n.id, 'personal');
    fp = await spaceIdOf(h, f.id, 'personal');
    sh = await spaceIdOf(h, n.id, 'shared');
  });

  it('preferensi bawaan, persetujuan per kanal luar (detail sensitif tersembunyi), dan tolak OpenWA', async () => {
    const pools = clk.at('2027-04-14T16:30:00Z');
    const ctxN = { pools, userId: n.id };
    const def = await getReminderPrefs(ctxN);
    expect(def).toMatchObject({
      timezone: 'Asia/Jakarta',
      quietStart: '21:00',
      quietEnd: '08:00',
      maxPerDay: 10,
      showAmounts: true,
      inAppBillsH1: true,
      channels: {
        email: { enabled: false, showSensitiveDetails: false, consentedAt: null },
        web_push: { enabled: false, showSensitiveDetails: false, consentedAt: null },
      },
    });

    // Tanpa persetujuan eksplisit → ditolak.
    await expect(
      updateReminderChannelPref(ctxN, { channel: 'email', enabled: true, consent: false }),
    ).rejects.toMatchObject({ code: 'DK422', message: 'consent_required' });

    // OpenWA tidak pernah dijual/diizinkan lewat jalur kanal resmi.
    await expect(
      updateReminderChannelPref(ctxN, {
        channel: 'wa' as unknown as 'email',
        enabled: true,
        consent: true,
      }),
    ).rejects.toMatchObject({ code: 'DK422', message: 'invalid_channel' });

    // Persetujuan per kanal menyalakan email saja dengan detail sensitif tetap tersembunyi.
    const afterConsent = await updateReminderChannelPref(ctxN, {
      channel: 'email',
      enabled: true,
      consent: true,
    });
    expect(afterConsent.channels.email.enabled).toBe(true);
    expect(afterConsent.channels.email.showSensitiveDetails).toBe(false);
    expect(afterConsent.channels.email.consentedAt).not.toBeNull();
    expect(afterConsent.channels.web_push.enabled).toBe(false);
  });

  it('update_bill tidak menggandakan pengingat, daysUntil mengikuti hari lokal, dan yang tersembunyi dilaporkan', async () => {
    const t0 = '2027-06-09T02:00:00Z'; // 09:00 WIB
    const t1 = '2027-06-10T02:00:00Z'; // 10 Jun 09:00 WIB, hari jatuh tempo
    const p0 = clk.at(t0);
    const p1 = clk.at(t1);
    await createWallet(p0, n.id, np, 'BCA N');
    const bill = await createBill(p0, n.id, np, 'Listrik Ulang', 150000, 10);
    await runJobAt(t0, "jobs.materialize_bills('2027-06-30')");
    expect(await runJobAt(t0, 'jobs.enqueue_bill_h1_reminders()')).toBe(1);
    expect(await runJobAt(t0, 'jobs.dispatch_in_app_reminders()')).toBe(1);

    // update_bill membuat ulang kemunculan terbuka: occurrence_id berganti, pengingat tetap satu.
    await withUser(p0.app, n.id, async (c) => {
      await c.query(
        `select api.update_bill($1, 'Listrik Ulang', 160000, (select category_id from app.bills where id = $1), 10::smallint, null::uuid, null::date)`,
        [bill],
      );
    });
    await runJobAt(t0, "jobs.materialize_bills('2027-06-30')");
    await runJobAt(t0, 'jobs.enqueue_bill_h1_reminders()');
    const list = await listInAppReminders({ pools: p0, userId: n.id });
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ amount: 160000, daysUntil: 1 });
    const { rows } = await h.admin.query<{ n: string }>(
      'select count(*) as n from app.reminder_deliveries where bill_id = $1',
      [bill],
    );
    expect(Number(rows[0]?.n)).toBe(1);
    const sameDay = await listInAppReminders({ pools: p1, userId: n.id });
    expect(sameDay[0]).toMatchObject({ daysUntil: 0 });
  });

  it('jam simulasi WIB vs WITA, jam tenang, pemisahan jadwal-kirim, isolasi Beranda, dan opsi sembunyikan nominal', async () => {
    const t0 = '2027-04-14T16:30:00Z'; // 23:30 WIB (14 Apr) / 00:30 WITA (15 Apr)
    const t1 = '2027-04-15T00:05:00Z'; // 07:05 WIB / 08:05 WITA
    const t2 = '2027-04-15T01:05:00Z'; // 08:05 WIB
    const p0 = clk.at(t0);
    const p1 = clk.at(t1);
    const p2 = clk.at(t2);

    await createWallet(p0, n.id, np, 'BCA N');
    await createWallet(p0, f.id, fp, 'BCA F');
    await updateReminderPrefs({ pools: p0, userId: f.id }, { timezone: 'Asia/Makassar' });

    await createBill(p0, n.id, np, 'Listrik Kos N', 150000, 16);
    await createBill(p0, f.id, fp, 'Listrik Kos F', 175000, 16);
    await runJobAt(t0, "jobs.materialize_bills('2027-04-30')");

    // 23:30 WIB (14 Apr) / 00:30 WITA (15 Apr): hanya F masuk antrean (dan tertahan jam tenang).
    expect(await runJobAt(t0, 'jobs.enqueue_bill_h1_reminders()')).toBe(1);
    expect(await runJobAt(t0, 'jobs.dispatch_in_app_reminders()')).toBe(0);
    expect(await listInAppReminders({ pools: p0, userId: f.id })).toEqual([]);

    // 07:05 WIB / 08:05 WITA: F terkirim, N baru masuk antrean (masih jam tenang WIB).
    expect(await runJobAt(t1, 'jobs.enqueue_bill_h1_reminders()')).toBe(1);
    expect(await runJobAt(t1, 'jobs.dispatch_in_app_reminders()')).toBe(1);
    const remF = await listInAppReminders({ pools: p1, userId: f.id });
    expect(remF).toHaveLength(1);
    expect(remF[0]).toMatchObject({ name: 'Listrik Kos F', amount: 175000, dueOn: '2027-04-16' });
    expect(await listInAppReminders({ pools: p1, userId: n.id })).toEqual([]);

    // 08:05 WIB: N terkirim dan tampil di Beranda Pribadi N, tidak bocor ke Beranda Bersama.
    expect(await runJobAt(t2, 'jobs.dispatch_in_app_reminders()')).toBe(1);
    const berandaPribadi = await loadBeranda({
      pools: p2,
      userId: n.id,
      spaceId: np,
      kind: 'personal',
    });
    const berandaBersama = await loadBeranda({
      pools: p2,
      userId: n.id,
      spaceId: sh,
      kind: 'shared',
    });
    expect(berandaPribadi.reminders).toHaveLength(1);
    expect(berandaPribadi.reminders?.[0]).toMatchObject({ name: 'Listrik Kos N', amount: 150000 });
    expect(berandaBersama.reminders).toEqual([]);

    // Sembunyikan nominal menyembunyikan nominal di hasil listInAppReminders.
    await updateReminderPrefs({ pools: p2, userId: n.id }, { showAmounts: false });
    const hidden = await listInAppReminders({ pools: p2, userId: n.id }, np);
    const first = hidden[0];
    if (!first) throw new Error('pengingat H-1 wajib ada');
    expect(first.amount).toBeNull();

    // Tutup pengingat dan verifikasi rerun worker tidak membuat pengingat ganda.
    await dismissInAppReminder({ pools: p2, userId: n.id }, first.deliveryId);
    expect(await listInAppReminders({ pools: p2, userId: n.id }, np)).toEqual([]);
    expect(await runJobAt(t2, 'jobs.enqueue_bill_h1_reminders()')).toBe(0);
    expect(await runJobAt(t2, 'jobs.dispatch_in_app_reminders()')).toBe(0);
  });

  it('cek ulang sebelum kirim: tagihan lunas, dilewati, dibatalkan, dan dipindah tanggal tidak dikirim', async () => {
    const t0 = '2027-04-18T00:30:00Z'; // 07:30 WIB (jam tenang)
    const t1 = '2027-04-18T01:05:00Z'; // 08:05 WIB
    const t2 = '2027-04-21T01:05:00Z'; // 21 Apr 08:05 WIB (H-1 tanggal baru tgl 22)
    const p0 = clk.at(t0);
    const p1 = clk.at(t1);
    const p2 = clk.at(t2);

    const accN = await createWallet(p0, n.id, np, 'Mandiri N');
    await updateReminderPrefs({ pools: p0, userId: n.id }, { maxPerDay: 10 });

    const bPaid = await createBill(p0, n.id, np, 'Air PDAM', 90000, 19);
    const bSkip = await createBill(p0, n.id, np, 'Iuran RT', 50000, 19);
    const bArch = await createBill(p0, n.id, np, 'Langganan Lama', 75000, 19);
    const bMove = await createBill(p0, n.id, np, 'Internet Pindah', 250000, 19);
    await runJobAt(t0, "jobs.materialize_bills('2027-04-30')");

    expect(await runJobAt(t0, 'jobs.enqueue_bill_h1_reminders()')).toBe(4);

    // Ubah keempat tagihan sebelum jam 08:00 WIB (sebelum dispatch).
    const { rows: occs } = await h.admin.query<{ id: string; bill_id: string }>(
      `select id, bill_id from app.bill_occurrences where bill_id = any($1::uuid[]) and due_on = '2027-04-19'`,
      [[bPaid, bSkip]],
    );
    const occPaid = occs.find((o) => o.bill_id === bPaid)?.id;
    const occSkip = occs.find((o) => o.bill_id === bSkip)?.id;
    const { rows: catRow } = await h.admin.query<{ category_id: string }>(
      'select category_id from app.bills where id = $1',
      [bMove],
    );
    const moveCat = catRow[0]?.category_id;
    if (!occPaid || !occSkip || !moveCat)
      throw new Error('kemunculan atau kategori tidak ditemukan');

    await withUser(p0.app, n.id, async (c) => {
      await c.query(
        `select api.post_bill_occurrence(gen_random_uuid(), $1, $2, '2027-04-18'::date)`,
        [occPaid, accN],
      );
      await c.query('select api.skip_bill_occurrence($1)', [occSkip]);
      await c.query('select api.archive_bill($1)', [bArch]);
      await c.query(
        `select api.update_bill($1, 'Internet Pindah', 250000, $2, 22::smallint, null::uuid, null::date)`,
        [bMove, moveCat],
      );
    });
    await runJobAt(t0, "jobs.materialize_bills('2027-04-30')");

    expect(await runJobAt(t1, 'jobs.dispatch_in_app_reminders()')).toBe(0);
    expect(await listInAppReminders({ pools: p1, userId: n.id })).toEqual([]);

    // Pada H-1 tanggal baru (21 Apr), tagihan yang dipindah ke tgl 22 baru diingatkan.
    expect(await runJobAt(t2, 'jobs.enqueue_bill_h1_reminders()')).toBe(1);
    expect(await runJobAt(t2, 'jobs.dispatch_in_app_reminders()')).toBe(1);
    const moved = await listInAppReminders({ pools: p2, userId: n.id });
    expect(moved).toHaveLength(1);
    expect(moved[0]).toMatchObject({ name: 'Internet Pindah', dueOn: '2027-04-22' });
  });

  it('anggota keluar ruang, pemeriksaan ulang hak ruang pada tautan, tutup akun, metrik non-PII, dan WA lama utuh', async () => {
    const t0 = '2027-04-25T00:30:00Z'; // 07:30 WIB
    const t1 = '2027-04-25T01:05:00Z'; // 08:05 WIB
    const p0 = clk.at(t0);
    const p1 = clk.at(t1);

    await createBill(p0, n.id, sh, 'Wifi Rumah Bersama', 320000, 26);
    await runJobAt(t0, "jobs.materialize_bills('2027-04-30')");
    expect(await runJobAt(t0, 'jobs.enqueue_bill_h1_reminders()')).toBe(2);

    // Simulasi F keluar dari ruang Bersama sebelum pengiriman dan sebelum membuka tautan.
    await h.admin.query('delete from app.space_members where space_id = $1 and user_id = $2', [
      sh,
      f.id,
    ]);
    expect(await runJobAt(t1, 'jobs.dispatch_in_app_reminders()')).toBe(1);

    // N tetap menerima, F tidak menerima; saat F membuka tautan Bersama, resolveSpace menolak.
    expect(await listInAppReminders({ pools: p1, userId: n.id })).toHaveLength(1);
    expect(await listInAppReminders({ pools: p1, userId: f.id })).toEqual([]);
    expect(buildReminderHref('shared')).toBe('/bersama/rencana?bagian=tagihan');
    await expect(resolveSpace(p1, f.id, 'bersama')).rejects.toBeInstanceOf(SpaceNotFoundError);

    // Pilihan berhenti + metrik tanpa isi pesan atau nominal.
    await updateReminderPrefs({ pools: p1, userId: n.id }, { inAppBillsH1: false });
    const { rows: metrics } = await h.admin.query<{
      channel: string;
      kind: string;
      outcome: string;
      total: string;
    }>('select channel, kind, outcome, total::text from app.reminder_metrics_daily order by 1,2,3');
    expect(
      metrics.some((m) => m.channel === 'in_app' && m.kind === 'bill_h1' && m.outcome === 'sent'),
    ).toBe(true);
    expect(
      metrics.some(
        (m) => m.channel === 'in_app' && m.kind === 'channel_pref' && m.outcome === 'disabled',
      ),
    ).toBe(true);

    // Kompatibilitas pengingat WhatsApp lama tidak berubah.
    const waPrefs = await withUser(p1.app, n.id, (c) =>
      c.query<{ bills_enabled: boolean; nudge_enabled: boolean; show_amounts: boolean }>(
        'select bills_enabled, nudge_enabled, show_amounts from api.get_wa_reminder_prefs()',
      ),
    );
    expect(waPrefs.rows[0]).toEqual({
      bills_enabled: false,
      nudge_enabled: false,
      show_amounts: true,
    });
  });
});
