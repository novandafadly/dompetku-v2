import 'server-only';
import { addDays, nowTimeWIB, type IsoDate, type Rupiah } from '@dompetku/domain';
import { z } from 'zod';
import { createPools, withAnon, withUser, type Pools } from '../db';
import { readServerEnv } from '../env';
import { readWaEnv } from './config';
import { createOpenWaTransport, WaSendError } from './openwa';
import { buildBillsReminder, buildNudge, type ReminderBill } from './reminder-text';
import type { WaTransport } from './transport';

/**
 * Pengirim pengingat tagihan (PR 3 Pengingat WhatsApp; desain: antrean `app.wa_outbox`, 0163).
 * Berjalan di proses web (instrumentation.ts), bukan worker: worker tidak menghubungi web.
 * Urutan per pesan: klaim (commit sendiri, status `sending`), susun isi sebagai pengguna yang dituju
 * tepat sebelum kirim (`api.wa_reminder_bills`, RLS), baca nomor sebagai pengguna itu, kirim, lalu
 * `api.wa_outbox_finish`. Mati di tengah kirim = baris tetap `sending`, menjadi `unknown` sesudah
 * 2 menit dan tidak pernah dikirim ulang. Log hanya berisi nama kejadian dan kode mesin.
 */

/** Antara 08:00 dan 21:00 WIB; baris sendiri punya batas batal lebih ketat di SQL. */
const WINDOW_START_HOUR = 8;
const WINDOW_END_HOUR = 21;
export const TICK_MS = 30_000;
/** Jeda minimal antar pesan yang benar-benar dikirim. */
export const GAP_MS = 20_000;
/** Batas pengaman satu putaran. */
const MAX_PER_TICK = 50;

const Claimed = z.object({
  id: z.uuid(),
  user_id: z.uuid(),
  kind: z.enum(['bills', 'nudge']),
  for_date: z.string(),
});
type Claimed = z.infer<typeof Claimed>;

const BillRow = z.object({
  space_kind: z.enum(['personal', 'shared']),
  name: z.string(),
  amount: z.number().int().nullable(),
  due_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  days_until: z.number().int(),
  total: z.number().int().nullable(),
});

export interface SenderDeps {
  pools: Pools;
  transport: WaTransport;
  now: () => Date;
  sleep: (ms: number) => Promise<void>;
  log: (event: string, code?: string) => void;
}

const SAFE_CODE = /^[A-Za-z0-9_]{1,32}$/;
function errCode(e: unknown): string {
  if (typeof e === 'object' && e !== null) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === 'string' && SAFE_CODE.test(code)) return code;
    if (e instanceof z.ZodError) return 'zod';
  }
  return 'unknown';
}

export function inSendWindow(now: Date): boolean {
  const hour = Number(nowTimeWIB(now).slice(0, 2));
  return hour >= WINDOW_START_HOUR && hour < WINDOW_END_HOUR;
}

async function claim(deps: SenderDeps): Promise<Claimed | null> {
  const { rows } = await withAnon(deps.pools.app, (c) =>
    c.query('select id, user_id, kind, for_date::text as for_date from api.wa_outbox_claim()'),
  );
  const row: unknown = rows[0];
  return row === undefined ? null : Claimed.parse(row);
}

async function finish(
  deps: SenderDeps,
  c: Claimed,
  status: 'sent' | 'skipped' | 'failed' | 'unknown',
  code: string,
): Promise<void> {
  try {
    await withUser(deps.pools.app, c.user_id, (client) =>
      client.query('select api.wa_outbox_finish($1, $2, $3)', [c.id, status, code]),
    );
  } catch (e) {
    deps.log('reminder_finish_error', errCode(e));
  }
}

interface Prepared {
  phone: string | null;
  /** Saklar tagihan masih menyala (stop bisa datang sesudah klaim). */
  enabled: boolean;
  bills: ReminderBill[];
  total: Rupiah | null;
}

/** Isi pesan dibaca sebagai pengguna yang dituju; nomor dari app.wa_links sebagai pengguna itu. */
async function prepare(deps: SenderDeps, userId: string): Promise<Prepared> {
  return withUser(deps.pools.app, userId, async (client) => {
    const link = await client.query<{ phone_e164: string }>(
      'select phone_e164 from app.wa_links where user_id = app.current_user_id()',
    );
    const phone = link.rows[0]?.phone_e164 ?? null;
    const prefs = await client.query<{ bills_enabled: boolean }>(
      'select bills_enabled from api.get_wa_reminder_prefs()',
    );
    const enabled = prefs.rows[0]?.bills_enabled === true;
    if (phone === null || !enabled) return { phone, enabled, bills: [], total: null };
    const res = await client.query(
      `select b.space_kind, b.name, b.amount, b.due_on::text as due_on, b.days_until,
              (sum(b.amount) over ())::bigint as total
         from api.wa_reminder_bills() b`,
    );
    const rows = res.rows.map((r) => BillRow.parse(r));
    return {
      phone,
      enabled,
      bills: rows.map((r) => ({
        space: r.space_kind,
        name: r.name,
        amount: r.amount,
        dueOn: r.due_on,
        daysUntil: r.days_until,
      })),
      total: rows[0]?.total ?? null,
    };
  });
}

interface NudgePrepared {
  phone: string | null;
  enabled: boolean;
  /** Masih perlu diajak: kemarin dan hari ini tanpa catatan buatannya dan bukan hari kosong. */
  due: boolean;
  last: IsoDate | null;
  today: IsoDate;
}

const nudgeRow = z.object({
  last: z.string().nullable(),
  today: z.string(),
  marked: z.boolean(),
});

/**
 * Syarat ajakan dihitung lagi tepat sebelum kirim, sebagai pengguna yang dituju (RLS), dengan
 * definisi yang sama dengan `jobs.wa_enqueue_reminders('nudge')`: catatan buatannya sendiri yang
 * tidak dibatalkan (tanggal WIB), dan tanda "tidak ada pengeluaran" miliknya sejak kemarin.
 */
async function prepareNudge(deps: SenderDeps, userId: string): Promise<NudgePrepared> {
  return withUser(deps.pools.app, userId, async (client) => {
    const link = await client.query<{ phone_e164: string }>(
      'select phone_e164 from app.wa_links where user_id = app.current_user_id()',
    );
    const phone = link.rows[0]?.phone_e164 ?? null;
    const prefs = await client.query<{ nudge_enabled: boolean }>(
      'select nudge_enabled from api.get_wa_reminder_prefs()',
    );
    const enabled = prefs.rows[0]?.nudge_enabled === true;
    const res = await client.query(
      `select (select max((e.created_at at time zone 'Asia/Jakarta')::date)::text
                 from app.entries e
                where e.created_by = app.current_user_id() and e.voided_at is null) as last,
              app.today()::text as today,
              exists (select 1 from app.no_spend_days d
                       where d.marked_by = app.current_user_id()
                         and d.on_date >= app.today() - 1) as marked`,
    );
    const r = nudgeRow.parse(res.rows[0]);
    const last = r.last;
    const due = !r.marked && (last === null || last < addDays(r.today, -1));
    return { phone, enabled, due, last, today: r.today };
  });
}

async function processNudge(deps: SenderDeps, c: Claimed): Promise<boolean> {
  let p: NudgePrepared;
  try {
    p = await prepareNudge(deps, c.user_id);
  } catch (e) {
    deps.log('reminder_prepare_error', errCode(e));
    await finish(deps, c, 'failed', 'prepare_error');
    return false;
  }
  if (!p.enabled) {
    await finish(deps, c, 'skipped', 'disabled');
    return false;
  }
  if (p.phone === null) {
    await finish(deps, c, 'skipped', 'no_link');
    return false;
  }
  if (!p.due) {
    await finish(deps, c, 'skipped', 'recorded');
    return false;
  }
  return deliver(deps, c, p.phone, buildNudge(p.last, p.today));
}

/** Kirim satu pesan dan tutup barisnya; true = ada percobaan kirim (jeda antar pesan berlaku). */
async function deliver(
  deps: SenderDeps,
  c: Claimed,
  phone: string,
  text: string,
): Promise<boolean> {
  try {
    await deps.transport.sendText(phone, text);
  } catch (e) {
    if (e instanceof WaSendError && e.clear) {
      deps.log('reminder_send_failed', 'clear');
      await finish(deps, c, 'failed', 'send_failed');
    } else {
      deps.log('reminder_send_failed', 'unclear');
      await finish(deps, c, 'unknown', 'send_unclear');
    }
    return true;
  }
  deps.log('reminder_sent');
  await finish(deps, c, 'sent', 'ok');
  return true;
}

/** Memproses satu baris yang sudah diklaim. true = ada percobaan kirim (jeda antar pesan berlaku). */
export async function processClaimed(deps: SenderDeps, c: Claimed): Promise<boolean> {
  if (c.kind === 'nudge') return processNudge(deps, c);
  let prepared: Prepared;
  try {
    prepared = await prepare(deps, c.user_id);
  } catch (e) {
    deps.log('reminder_prepare_error', errCode(e));
    await finish(deps, c, 'failed', 'prepare_error');
    return false;
  }
  if (!prepared.enabled) {
    await finish(deps, c, 'skipped', 'disabled');
    return false;
  }
  if (prepared.phone === null) {
    await finish(deps, c, 'skipped', 'no_link');
    return false;
  }
  const text = buildBillsReminder(prepared.bills, prepared.total);
  if (text === null) {
    await finish(deps, c, 'skipped', 'no_bills');
    return false;
  }
  return deliver(deps, c, prepared.phone, text);
}

/** Satu putaran: klaim satu per satu sampai antrean kosong. Mengembalikan jumlah baris diproses. */
export async function runTick(deps: SenderDeps): Promise<number> {
  if (!inSendWindow(deps.now())) return 0;
  let n = 0;
  while (n < MAX_PER_TICK) {
    let c: Claimed | null;
    try {
      c = await claim(deps);
    } catch (e) {
      deps.log('reminder_claim_error', errCode(e));
      break;
    }
    if (c === null) break;
    n += 1;
    let attempted = false;
    try {
      attempted = await processClaimed(deps, c);
    } catch (e) {
      deps.log('reminder_error', errCode(e));
    }
    if (attempted) await deps.sleep(GAP_MS);
    if (!inSendWindow(deps.now())) break;
  }
  return n;
}

let started = false;

/** Dipanggil instrumentation.ts. Tanpa variabel WhatsApp atau di prototipe: tidak menyala. */
export function startReminderSender(): void {
  if (started) return;
  if (process.env.NEXT_PUBLIC_PROTOTYPE === '1') return;
  let deps: SenderDeps;
  try {
    const env = readWaEnv();
    if (!env) return;
    deps = {
      pools: createPools(readServerEnv().databaseUrl),
      transport: createOpenWaTransport(env),
      now: () => new Date(),
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      log: (event, code) => {
        console.warn(code === undefined ? `[wa] ${event}` : `[wa] ${event} ${code}`);
      },
    };
  } catch {
    console.warn('[wa] reminder_config_error');
    return;
  }
  started = true;
  let running = false;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    runTick(deps)
      .catch((e: unknown) => {
        deps.log('reminder_tick_error', errCode(e));
      })
      .finally(() => {
        running = false;
      });
  }, TICK_MS);
  timer.unref();
  deps.log('reminder_sender_started');
}
