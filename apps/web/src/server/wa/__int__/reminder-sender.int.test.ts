import { randomUUID } from 'node:crypto';
import { addDays, todayWIB } from '@dompetku/domain';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { withAnon, withUser } from '../../db';
import {
  createLedgerHarness,
  resetLedger,
  seedPersonas,
  spaceIdOf,
  type Persona,
} from '../../ledger/__int__/harness';
import { createBill, payBill } from '../../ledger/rencana';
import { createAccount, createEntry, type LedgerCtx } from '../../ledger/write';
import { WaSendError } from '../openwa';
import { processClaimed, runTick, type SenderDeps } from '../reminder-sender';
import type { WaTransport } from '../transport';

vi.mock('server-only', () => ({}));

const h = createLedgerHarness();
afterAll(async () => {
  await h.close();
});

const N_PHONE = '+6281234567890';
const F_PHONE = '+6285711112222';
/** 10:00 WIB, di dalam jendela kirim. */
const IN_WINDOW = new Date('2026-12-24T03:00:00Z');
const NIGHT = new Date('2026-12-24T16:00:00Z'); // 23:00 WIB

let n: Persona;
let f: Persona;
let nPribadi: LedgerCtx;
let nBersama: LedgerCtx;
let fPribadi: LedgerCtx;
let nAccount: string;

interface Sent {
  to: string;
  text: string;
}

function rig(send?: () => Promise<void>) {
  const sent: Sent[] = [];
  const logs: string[] = [];
  const sleeps: number[] = [];
  const sendText = vi.fn<WaTransport['sendText']>(async (to, text) => {
    if (send) await send();
    sent.push({ to, text });
  });
  const deps: SenderDeps = {
    pools: h.pools,
    transport: { verify: () => true, toInbound: () => null, sendText },
    now: () => IN_WINDOW,
    sleep: (ms) => {
      sleeps.push(ms);
      return Promise.resolve();
    },
    log: (event, code) => logs.push(code === undefined ? event : `${event} ${code}`),
  };
  return { deps, sent, logs, sleeps, sendText };
}

async function link(p: Persona, phone: string): Promise<void> {
  const code = await withUser(h.pools.app, p.id, async (c) => {
    const { rows } = await c.query<{ r: { code: string } }>(
      'select api.wa_create_link_code() as r',
    );
    return rows[0]?.r.code ?? '';
  });
  await withAnon(h.pools.app, (c) => c.query('select api.wa_confirm_link($1, $2)', [code, phone]));
}

async function setPrefs(p: Persona, bills: boolean, amounts = true, nudge = false): Promise<void> {
  await withUser(h.pools.app, p.id, (c) =>
    c.query('select api.update_wa_reminder_prefs($1, $3, $2)', [bills, amounts, nudge]),
  );
}

async function wallet(ctx: LedgerCtx): Promise<string> {
  const { accountId } = await createAccount(ctx, {
    clientId: randomUUID(),
    name: `Dompet ${randomUUID().slice(0, 4)}`,
    pocket: 'operasional',
    walletType: 'cash',
    openingBalance: 5_000_000,
  });
  return accountId;
}

/** Tagihan yang jatuh tempo `offset` hari dari hari ini WIB (kemunculan diset langsung). */
async function bill(
  ctx: LedgerCtx,
  name: string,
  amount: number,
  offset: number,
): Promise<{ occurrenceId: string }> {
  const cat = await h.admin.query<{ id: string }>(
    `select id from app.categories where space_id = $1 and type = 'expense' limit 1`,
    [ctx.spaceId],
  );
  const { billId } = await createBill(ctx, {
    clientId: randomUUID(),
    name,
    amount,
    categoryId: cat.rows[0]?.id ?? '',
    dayOfMonth: 1,
    startsOn: todayWIB(),
  });
  const due = addDays(todayWIB(), offset);
  const { rows } = await h.admin.query<{ id: string }>(
    `update app.bill_occurrences set due_on = $2 where id = (
       select id from app.bill_occurrences where bill_id = $1 order by due_on limit 1)
     returning id`,
    [billId, due],
  );
  return { occurrenceId: rows[0]?.id ?? '' };
}

async function enqueue(p: Persona, status = 'queued', kind = 'bills'): Promise<string> {
  const { rows } = await h.admin.query<{ id: string }>(
    `insert into app.wa_outbox (user_id, kind, for_date, send_after, expires_at, status)
     values ($1, $4, $2, now() - interval '1 minute', now() + interval '2 hours', $3)
     returning id`,
    [p.id, todayWIB(), status, kind],
  );
  return rows[0]?.id ?? '';
}

async function outbox(): Promise<{ status: string; last_code: string | null }[]> {
  const { rows } = await h.admin.query<{ status: string; last_code: string | null }>(
    'select status, last_code from app.wa_outbox order by for_date, id',
  );
  return rows;
}

beforeEach(async () => {
  await resetLedger(h);
  const personas = await seedPersonas(h, { farida: 'bergabung' });
  n = personas.n;
  if (!personas.f) throw new Error('Farida tidak ada');
  f = personas.f;
  nPribadi = { pools: h.pools, userId: n.id, spaceId: await spaceIdOf(h, n.id, 'personal') };
  nBersama = { pools: h.pools, userId: n.id, spaceId: await spaceIdOf(h, n.id, 'shared') };
  fPribadi = { pools: h.pools, userId: f.id, spaceId: await spaceIdOf(h, f.id, 'personal') };
  nAccount = await wallet(nPribadi);
  await link(n, N_PHONE);
  await link(f, F_PHONE);
});

describe('pengirim pengingat tagihan', () => {
  it('sukses: satu pesan ke nomor pengguna, baris `sent`, isi dari SQL (total dijumlah DB)', async () => {
    await bill(nBersama, 'Internet', 350_000, 1);
    await bill(nPribadi, 'Kos', 1_500_000, -1);
    await setPrefs(n, true);
    await enqueue(n);
    const r = rig();
    expect(await runTick(r.deps)).toBe(1);
    expect(r.sent).toHaveLength(1);
    expect(r.sent[0]?.to).toBe(N_PHONE);
    const text = (r.sent[0]?.text ?? '').replaceAll('\u00a0', ' ');
    expect(text).toContain('2 tagihan menunggu');
    expect(text).toContain('- Kos Rp 1.500.000 · Pribadi');
    expect(text).toContain('- Internet Rp 350.000 · Bersama');
    expect(text).toContain('Total Rp 1.850.000');
    expect(await outbox()).toEqual([{ status: 'sent', last_code: 'ok' }]);
    expect(r.sleeps).toEqual([20_000]);
    // Log tanpa nomor, nama, nominal, atau isi pesan.
    for (const line of r.logs) expect(line).not.toMatch(/\d{6}|Internet|Kos|Rp/);
  });

  it('tagihan sudah dibayar antara antre dan kirim: tidak ikut; tidak ada sisa → skipped, tanpa kirim', async () => {
    const { occurrenceId } = await bill(nPribadi, 'Listrik', 420_000, 0);
    await setPrefs(n, true);
    await enqueue(n);
    await payBill(nPribadi, {
      clientId: randomUUID(),
      occurrenceId,
      accountId: nAccount,
    });
    const r = rig();
    await runTick(r.deps);
    expect(r.sendText).not.toHaveBeenCalled();
    expect(await outbox()).toEqual([{ status: 'skipped', last_code: 'no_bills' }]);
  });

  it('tagihan Pribadi tidak pernah ke nomor pasangan; tagihan Bersama ke keduanya', async () => {
    await bill(nPribadi, 'Rahasia Novanda', 111_000, 0);
    await bill(nBersama, 'Air', 90_000, 0);
    await setPrefs(n, true);
    await setPrefs(f, true);
    await enqueue(n);
    await enqueue(f);
    const r = rig();
    await runTick(r.deps);
    const toF = r.sent.find((s) => s.to === F_PHONE);
    const toN = r.sent.find((s) => s.to === N_PHONE);
    expect(toF?.text).toContain('Air');
    expect(toF?.text).not.toContain('Rahasia');
    expect(toN?.text).toContain('Rahasia Novanda');
    expect(fPribadi.spaceId).not.toBe(nPribadi.spaceId);
  });

  it('show_amounts mati: tanpa angka dan tanpa total', async () => {
    await bill(nBersama, 'Internet', 350_000, 1);
    await bill(nBersama, 'Air', 90_000, 0);
    await setPrefs(n, true, false);
    await enqueue(n);
    const r = rig();
    await runTick(r.deps);
    expect(r.sent[0]?.text).not.toMatch(/Rp|Total/);
    expect(r.sent[0]?.text).toContain('Internet');
  });

  it('OpenWA menolak jelas (4xx/tidak terhubung): failed → antre ulang, bukan unknown', async () => {
    await bill(nBersama, 'Internet', 350_000, 1);
    await setPrefs(n, true);
    const id = await enqueue(n);
    const r = rig(() => Promise.reject(new WaSendError('x', true)));
    await runTick(r.deps);
    const [row] = await outbox();
    expect(row?.status).toBe('queued');
    const { rows } = await h.admin.query<{ attempts: number }>(
      'select attempts from app.wa_outbox where id = $1',
      [id],
    );
    expect(rows[0]?.attempts).toBe(1);
    expect(r.logs).toContain('reminder_send_failed clear');
  });

  it('habis waktu (tidak jelas): unknown, tidak pernah diulang', async () => {
    await bill(nBersama, 'Internet', 350_000, 1);
    await setPrefs(n, true);
    await enqueue(n);
    const r = rig(() => Promise.reject(new WaSendError('timeout', false)));
    await runTick(r.deps);
    expect(await outbox()).toEqual([{ status: 'unknown', last_code: 'send_unclear' }]);
    const r2 = rig();
    await runTick(r2.deps);
    expect(r2.sendText).not.toHaveBeenCalled();
  });

  it('restart di tengah kirim: baris tetap sending, tidak dikirim dobel, jadi unknown', async () => {
    await bill(nBersama, 'Internet', 350_000, 1);
    await setPrefs(n, true);
    await enqueue(n);
    // Proses mati sesudah klaim: klaim tanpa finish.
    const claimed = await withAnon(h.pools.app, (c) =>
      c.query('select id from api.wa_outbox_claim()'),
    );
    expect(claimed.rows).toHaveLength(1);
    const r = rig();
    await runTick(r.deps);
    expect(r.sendText).not.toHaveBeenCalled();
    await h.admin.query(`update app.wa_outbox set claimed_at = now() - interval '3 minutes'`);
    await runTick(r.deps);
    expect(r.sendText).not.toHaveBeenCalled();
    expect((await outbox())[0]?.status).toBe('unknown');
  });

  it('stop sesudah klaim, sebelum kirim: tidak dikirim (skipped disabled)', async () => {
    await bill(nBersama, 'Internet', 350_000, 1);
    await setPrefs(n, true);
    await enqueue(n);
    const claimed = await withAnon(h.pools.app, (c) =>
      c.query<{ id: string; user_id: string; kind: 'bills'; for_date: string }>(
        'select id, user_id, kind, for_date::text as for_date from api.wa_outbox_claim()',
      ),
    );
    const row = claimed.rows[0];
    expect(row).toBeDefined();
    // Pemilik membalas stop sesudah klaim.
    await withUser(h.pools.app, n.id, (c) =>
      c.query('select api.update_wa_reminder_prefs(false, false, null)'),
    );
    const r = rig();
    if (row) await processClaimed(r.deps, row);
    expect(r.sendText).not.toHaveBeenCalled();
    expect(await outbox()).toEqual([{ status: 'skipped', last_code: 'disabled' }]);
  });

  describe('ajakan mencatat', () => {
    async function expense(ctx: LedgerCtx, accountId: string, description: string) {
      const cat = await h.admin.query<{ id: string }>(
        `select id from app.categories where space_id = $1 and type = 'expense' limit 1`,
        [ctx.spaceId],
      );
      return createEntry(ctx, {
        clientId: randomUUID(),
        accountId,
        kind: 'expense',
        amount: 10_000,
        categoryId: cat.rows[0]?.id ?? '',
        description,
      });
    }

    /** Saldo awal dompet juga entri buatannya: tuakan semua agar "belum mencatat" benar. */
    async function ageAll(daysAgo: number): Promise<void> {
      await h.admin.query(
        `update app.entries set created_at = now() - make_interval(days => $2) where created_by = $1`,
        [n.id, daysAgo],
      );
    }

    it('belum mencatat 3 hari: pesan terkirim ke nomor orang itu, tanpa nominal, baris sent', async () => {
      await ageAll(3);
      await setPrefs(n, false, true, true);
      await enqueue(n, 'queued', 'nudge');
      const r = rig();
      await runTick(r.deps);
      expect(r.sent).toHaveLength(1);
      expect(r.sent[0]?.to).toBe(N_PHONE);
      expect(r.sent[0]?.text.split('\n')[0]).toMatch(/^Belum ada catatan sejak /);
      expect(r.sent[0]?.text).not.toMatch(/Rp|\d{3}\.\d{3}/);
      expect(await outbox()).toEqual([{ status: 'sent', last_code: 'ok' }]);
    });

    it('catatan terakhir 5 hari lalu: pesan menyebut tanggalnya', async () => {
      await ageAll(5);
      await setPrefs(n, false, true, true);
      await enqueue(n, 'queued', 'nudge');
      const r = rig();
      await runTick(r.deps);
      expect(r.sent[0]?.text).toMatch(/^Belum ada catatan sejak \S+, \d+ \S+/);
    });

    it('mencatat di antara antre dan kirim: tidak dikirim (skipped recorded)', async () => {
      await ageAll(5);
      await setPrefs(n, false, true, true);
      await enqueue(n, 'queued', 'nudge');
      await expense(nPribadi, nAccount, 'baru');
      const r = rig();
      await runTick(r.deps);
      expect(r.sendText).not.toHaveBeenCalled();
      expect(await outbox()).toEqual([{ status: 'skipped', last_code: 'recorded' }]);
    });

    it('menandai hari tanpa pengeluaran di antara antre dan kirim: tidak dikirim', async () => {
      await ageAll(3);
      await setPrefs(n, false, true, true);
      await enqueue(n, 'queued', 'nudge');
      await withUser(h.pools.app, n.id, (c) =>
        c.query('select api.mark_no_spend_day($1, null)', [nPribadi.spaceId]),
      );
      const r = rig();
      await runTick(r.deps);
      expect(r.sendText).not.toHaveBeenCalled();
      expect(await outbox()).toEqual([{ status: 'skipped', last_code: 'recorded' }]);
    });

    it('catatan pasangan di ruang Bersama tidak menghapus syarat ajakan orang ini', async () => {
      await setPrefs(n, false, true, true);
      await enqueue(n, 'queued', 'nudge');
      await expense(
        { pools: h.pools, userId: f.id, spaceId: nBersama.spaceId },
        await wallet(nBersama),
        'pasangan',
      );
      await ageAll(3);
      const r = rig();
      await runTick(r.deps);
      expect(r.sent).toHaveLength(1);
    });

    it('saklar ajakan mati sesudah antre: tidak dikirim; saklar tagihan saja menyala tidak cukup', async () => {
      await setPrefs(n, true, true, false);
      await enqueue(n, 'queued', 'nudge');
      const r = rig();
      await runTick(r.deps);
      expect(r.sendText).not.toHaveBeenCalled();
      expect((await outbox())[0]?.status).toBe('skipped');
    });

    it('di luar jendela 08.00–21.00 WIB tidak dikirim', async () => {
      await setPrefs(n, false, true, true);
      await enqueue(n, 'queued', 'nudge');
      const r = rig();
      r.deps.now = () => NIGHT;
      expect(await runTick(r.deps)).toBe(0);
      expect((await outbox())[0]?.status).toBe('queued');
    });
  });

  it('semua sakelar mati: tidak ada yang antre dan tidak ada yang terkirim', async () => {
    await bill(nBersama, 'Internet', 350_000, 1);
    // Baris antre lama tanpa sakelar menyala ditutup skipped oleh klaim, tanpa kirim.
    await enqueue(n);
    const r = rig();
    await runTick(r.deps);
    expect(r.sendText).not.toHaveBeenCalled();
    expect((await outbox())[0]?.status).toBe('skipped');
  });

  it('di luar jendela 08.00–21.00 WIB: tidak mengklaim apa pun', async () => {
    await bill(nBersama, 'Internet', 350_000, 1);
    await setPrefs(n, true);
    await enqueue(n);
    const r = rig();
    r.deps.now = () => NIGHT;
    expect(await runTick(r.deps)).toBe(0);
    expect((await outbox())[0]?.status).toBe('queued');
  });

  it('tanpa nomor terhubung: skipped', async () => {
    await bill(nBersama, 'Internet', 350_000, 1);
    await setPrefs(n, true);
    await enqueue(n);
    await h.admin.query('delete from app.wa_links where user_id = $1', [n.id]);
    const r = rig();
    // Klaim menutup baris tanpa nomor sebagai skipped (disabled) atau prepare melakukannya.
    await runTick(r.deps);
    expect(r.sendText).not.toHaveBeenCalled();
    expect((await outbox())[0]?.status).toBe('skipped');
  });
});
