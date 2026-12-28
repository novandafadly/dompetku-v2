import { createHash, randomUUID } from 'node:crypto';
import { addDays, dayLabel, formatRupiah, todayWIB } from '@dompetku/domain';
import type pg from 'pg';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPools, withAnon, withUser, type Pools } from '../../db';
import {
  createLedgerHarness,
  memuatNominal,
  resetLedger,
  seedPersonas,
  spaceIdOf,
  type Persona,
} from '../../ledger/__int__/harness';
import { createAsset } from '../../ledger/aset';
import { createBill } from '../../ledger/rencana';
import {
  archiveAccount,
  createAccount,
  createEntry,
  updateEntry,
  type LedgerCtx,
} from '../../ledger/write';
import type { WaEnv } from '../config';
import {
  createWaDeps,
  handleInbound,
  REPLY,
  WA_CLIENT_NAMESPACE,
  type WaDeps,
  type WaLog,
} from '../handle';
import type { InboundMessage, WaTransport } from '../transport';
import { uuidV5 } from '../uuid';

const h = createLedgerHarness();

afterAll(async () => {
  await h.close();
});

afterEach(() => {
  vi.restoreAllMocks();
});

const N_PHONE = '+6281234567890';
const N_FROM = '6281234567890@c.us';
const F_PHONE = '+6285711112222';
const F_FROM = '6285711112222@c.us';
const ASING_FROM = '6289900001111@c.us';
const ASING_PHONE = '+6289900001111';
const HOUR = 3_600_000;

const ENV: WaEnv = {
  webhookSecret: 'rahasia-webhook-1234',
  openwaUrl: 'http://127.0.0.1:2785',
  apiKey: 'kunci',
  session: 'sesi',
  maxAmount: 100_000_000,
  ratePerMin: 30,
  botNumber: null,
};

interface Sent {
  to: string;
  text: string;
}

interface Rig {
  deps: WaDeps;
  sent: Sent[];
  log: ReturnType<typeof vi.fn<WaLog>>;
  sendText: ReturnType<typeof vi.fn<WaTransport['sendText']>>;
  clock: { advance(ms: number): void };
}

function rig(opts: { pools?: Pools; env?: Partial<WaEnv> } = {}): Rig {
  const sent: Sent[] = [];
  let t = 1_700_000_000_000;
  const sendText = vi.fn<WaTransport['sendText']>((to, text) => {
    sent.push({ to, text });
    return Promise.resolve();
  });
  const transport: WaTransport = {
    verify: () => true,
    toInbound: () => null,
    sendText,
  };
  const log = vi.fn<WaLog>();
  const deps: WaDeps = {
    ...createWaDeps(opts.pools ?? h.pools, transport, { ...ENV, ...opts.env }, () => t),
    log,
  };
  return {
    deps,
    sent,
    log,
    sendText,
    clock: {
      advance(ms) {
        t += ms;
      },
    },
  };
}

function msg(text: string | null, over: Partial<InboundMessage> = {}): InboundMessage {
  return {
    messageId: `true_${N_FROM}_${randomUUID()}`,
    from: N_FROM,
    senderPhone: null,
    sentAt: null,
    chatType: 'private',
    fromMe: false,
    text,
    mediaKind: null,
    ...over,
  };
}

function must(p: Persona | null): Persona {
  if (!p) throw new Error('persona tidak ada');
  return p;
}

function sha(s: string): string {
  return createHash('sha256').update(s).digest('hex');
}

async function createCode(p: Persona): Promise<string> {
  return withUser(h.pools.app, p.id, async (c) => {
    const { rows } = await c.query<{ r: { code: string } }>(
      'select api.wa_create_link_code() as r',
    );
    const code = rows[0]?.r.code;
    if (!code) throw new Error('kode tidak terbuat');
    return code;
  });
}

async function linkDirect(p: Persona, phone: string): Promise<void> {
  const code = await createCode(p);
  const uid = await withAnon(h.pools.app, async (c) => {
    const { rows } = await c.query<{ r: string | null }>(
      'select api.wa_confirm_link($1, $2) as r',
      [code, phone],
    );
    return rows[0]?.r ?? null;
  });
  if (uid !== p.id) throw new Error('gagal menghubungkan');
}

async function resolve(phone: string): Promise<string | null> {
  return withAnon(h.pools.app, async (c) => {
    const { rows } = await c.query<{ r: string | null }>('select api.wa_resolve_sender($1) as r', [
      phone,
    ]);
    return rows[0]?.r ?? null;
  });
}

interface EntryRow {
  id: string;
  space_id: string;
  kind: string;
  amount: number;
  category_name: string | null;
  category_type: string | null;
  description: string | null;
  account_id: string;
  voided_at: Date | null;
  version: number;
  occurred_on: string;
}

/** Entri income/expense (tanpa saldo awal), dibaca superuser. */
async function entries(): Promise<EntryRow[]> {
  const { rows } = await h.admin.query<EntryRow>(
    `select e.id, e.space_id, e.kind::text, abs(l.amount)::int as amount, c.name as category_name,
            c.type::text as category_type, e.description, l.account_id, e.voided_at, e.version, e.occurred_on::text as occurred_on
       from app.entries e
       join app.entry_lines l on l.entry_id = e.id and l.role = 'main'
       left join app.categories c on c.id = e.category_id
      where e.kind in ('income', 'expense')
      order by e.created_at, e.id`,
  );
  return rows;
}

async function messageRow(messageId: string) {
  const { rows } = await h.admin.query<{ status: string; entry_id: string | null }>(
    'select status, entry_id from app.wa_messages where message_id = $1',
    [sha(messageId)],
  );
  return rows[0] ?? null;
}

async function backdate(messageId: string, interval: string): Promise<void> {
  await h.admin.query(
    `update app.wa_messages set created_at = created_at - $2::interval where message_id = $1`,
    [sha(messageId), interval],
  );
}

async function wallet(
  ctx: LedgerCtx,
  pocket: 'operasional' | 'tabungan' | 'kantor' | 'trading' = 'operasional',
  name = `Dompet ${pocket} ${randomUUID().slice(0, 4)}`,
  openingBalance = 1_000_000,
) {
  const { accountId } = await createAccount(ctx, {
    clientId: randomUUID(),
    name,
    pocket,
    walletType: 'cash',
    openingBalance,
  });
  return accountId;
}

async function nameOf(accountId: string): Promise<string> {
  const { rows } = await h.admin.query<{ name: string }>(
    'select name from app.accounts where id = $1',
    [accountId],
  );
  return rows[0]?.name ?? '?';
}

/** Pool `dompetku_web` terpisah yang gagal (galat koneksi 08006) pada SQL yang cocok. */
function failingPools(match: RegExp, times: number): Pools & { end(): Promise<void> } {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error('TEST_DATABASE_URL wajib diisi');
  const pools = createPools(url);
  let left = times;
  const connect = pools.app.connect.bind(pools.app);
  const app = Object.assign(Object.create(pools.app) as pg.Pool, {
    connect: async () => {
      const client = await connect();
      const query = client.query.bind(client) as (...a: unknown[]) => Promise<unknown>;
      const release = client.release.bind(client);
      Object.assign(client, {
        query: (...a: unknown[]) => {
          if (typeof a[0] === 'string' && match.test(a[0]) && left > 0) {
            left -= 1;
            return Promise.reject(
              Object.assign(new Error('connection failure'), { code: '08006' }),
            );
          }
          return query(...a);
        },
        release: (...a: unknown[]) => {
          Object.assign(client, { query, release });
          release(...(a as [boolean?]));
        },
      });
      return client;
    },
  });
  return {
    auth: pools.auth,
    app,
    async end() {
      await Promise.all([pools.app.end(), pools.auth.end()]);
    },
  };
}

/** Pool terpisah yang menghitung SQL yang cocok (tidak mengubah hasil). */
function countingPools(match: RegExp): Pools & { end(): Promise<void>; count(): number } {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error('TEST_DATABASE_URL wajib diisi');
  const pools = createPools(url);
  let n = 0;
  const connect = pools.app.connect.bind(pools.app);
  const app = Object.assign(Object.create(pools.app) as pg.Pool, {
    connect: async () => {
      const client = await connect();
      const query = client.query.bind(client) as (...a: unknown[]) => Promise<unknown>;
      const release = client.release.bind(client);
      Object.assign(client, {
        query: (...a: unknown[]) => {
          if (typeof a[0] === 'string' && match.test(a[0])) n += 1;
          return query(...a);
        },
        release: (...a: unknown[]) => {
          Object.assign(client, { query, release });
          release(...(a as [boolean?]));
        },
      });
      return client;
    },
  });
  return {
    auth: pools.auth,
    app,
    count: () => n,
    async end() {
      await Promise.all([pools.app.end(), pools.auth.end()]);
    },
  };
}

describe('handleInbound (Postgres sungguhan)', () => {
  let n: Persona;
  let f: Persona;
  let nPribadi: LedgerCtx;
  let nBersama: LedgerCtx;
  let nAccount: string;

  beforeEach(async () => {
    await resetLedger(h);
    const personas = await seedPersonas(h, { farida: 'bergabung' });
    n = personas.n;
    f = must(personas.f);
    nPribadi = { pools: h.pools, userId: n.id, spaceId: await spaceIdOf(h, n.id, 'personal') };
    nBersama = { pools: h.pools, userId: n.id, spaceId: await spaceIdOf(h, n.id, 'shared') };
    nAccount = await wallet(nPribadi);
    await linkDirect(n, N_PHONE);
  });

  it('nomor terhubung + "25rb makan siang" → satu pengeluaran Rp25.000 di Pribadi, balasan ✅', async () => {
    const r = rig();
    await handleInbound(r.deps, msg('25rb makan siang'));

    const rows = await entries();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      space_id: nPribadi.spaceId,
      kind: 'expense',
      amount: 25_000,
      category_name: 'Makan Siang & Minum',
      description: 'makan siang',
      account_id: nAccount,
      voided_at: null,
    });
    expect(r.sent).toEqual([
      {
        to: N_PHONE,
        text: `✅ Makan Siang & Minum ${formatRupiah(25_000)} · Pribadi · ${await nameOf(nAccount)} · ketik batal untuk membatalkan`,
      },
    ]);
  });

  it('angka polos kecil ("bensin 50") ditolak dengan dua kemungkinan, tanpa entri', async () => {
    const r = rig();
    await handleInbound(r.deps, msg('bensin 50'));
    expect(await entries()).toHaveLength(0);
    expect(r.sent).toEqual([{ to: N_PHONE, text: '❌ Rp50 atau Rp50.000? Tulis 50rb atau rp50.' }]);
    await handleInbound(r.deps, msg('parkir rp500'));
    expect((await entries()).map((e) => e.amount)).toEqual([500]);
  });

  it('"transfer 500rb ke gopay" (dompet sendiri) ditolak; "tf mama 500rb" dan "topup game 50rb" tercatat', async () => {
    await wallet(nPribadi, 'operasional', 'GoPay');
    const r = rig();
    await handleInbound(r.deps, msg('transfer 500rb ke gopay'));
    expect(await entries()).toHaveLength(0);
    expect(r.sent[0]?.text).toMatch(/Transfer/);
    await handleInbound(r.deps, msg('tarik tunai 500rb'));
    expect(await entries()).toHaveLength(0);
    await handleInbound(r.deps, msg('tf mama 500rb'));
    await handleInbound(r.deps, msg('topup game 50rb'));
    expect((await entries()).map((e) => e.amount).sort((a, b) => a - b)).toEqual([50_000, 500_000]);
  });

  it('kamus didahulukan dari riwayat; tanpa kecocokan kamus = saran teratas (riwayat)', async () => {
    const { rows } = await h.admin.query<{ id: string }>(
      `select id from app.categories where space_id = $1 and name = 'Kopi & Camilan'`,
      [nPribadi.spaceId],
    );
    const kopi = rows[0]?.id;
    if (!kopi) throw new Error('kategori tidak ada');
    for (let i = 0; i < 5; i++) {
      await createEntry(nPribadi, {
        clientId: randomUUID(),
        accountId: nAccount,
        kind: 'expense',
        amount: 25_000,
        categoryId: kopi,
      });
    }
    const r = rig();
    await handleInbound(r.deps, msg('25rb makan siang'));
    await handleInbound(r.deps, msg('25rb sesuatu'));
    const wa = (await entries()).slice(5);
    expect(wa.map((e) => e.category_name)).toEqual(['Makan Siang & Minum', 'Kopi & Camilan']);
  });

  it('clientId entri = uuidV5 dari hash id pesan; id mentah tidak disimpan', async () => {
    const r = rig();
    const m = msg('+5jt gaji');
    await handleInbound(r.deps, m);
    const row = await messageRow(m.messageId);
    expect(row).toMatchObject({ status: 'recorded' });
    const { rows } = await h.admin.query<{ n: number }>(
      `select count(*)::int as n from app.wa_messages where message_id like '%' || $1 || '%'`,
      ['6281234567890'],
    );
    expect(rows[0]?.n).toBe(0);
    const idem = await h.admin.query<{ op: string }>(
      'select op from app.idempotency_keys where user_id = $1 and client_id = $2',
      [n.id, uuidV5(WA_CLIENT_NAMESPACE, sha(m.messageId))],
    );
    expect(idem.rows).toEqual([{ op: 'create_entry' }]);
    const [e] = await entries();
    expect(e).toMatchObject({ kind: 'income', amount: 5_000_000, category_name: 'Gaji' });
    expect(r.sent[0]?.text).toBe(
      `✅ Pemasukan · Gaji ${formatRupiah(5_000_000)} · Pribadi · ${await nameOf(nAccount)} · ketik batal untuk membatalkan`,
    );
  });

  it('pesan identik dua kali berurutan → tepat satu entri, kiriman kedua tanpa balasan', async () => {
    const r = rig();
    const m = msg('25rb makan siang');
    await handleInbound(r.deps, m);
    await handleInbound(r.deps, m);
    expect(await entries()).toHaveLength(1);
    expect(r.sent).toHaveLength(1);
    expect(r.log).toHaveBeenCalledWith('duplicate');
  });

  it('pesan lebih tua dari 7 hari (data.timestamp) diabaikan: tanpa entri, tanpa balasan, tanpa baris dedupe', async () => {
    const r = rig();
    const now = 1_700_000_000; // jam rig (detik)
    await handleInbound(r.deps, msg('25rb makan siang', { sentAt: now - 8 * 86_400 }));
    expect(await entries()).toHaveLength(0);
    expect(r.sent).toEqual([]);
    expect(r.log).toHaveBeenCalledWith('stale');
    const { rows } = await h.admin.query<{ n: number }>(
      'select count(*)::int as n from app.wa_messages',
    );
    expect(rows[0]?.n).toBe(0);
  });

  // Pesan lama harus jatuh sesudah dompet dibuka, termasuk saat tes berjalan pukul 00.xx WIB.
  async function siapkanDompetLama() {
    await h.admin.query('update app.accounts set opened_on = app.today() - 7 where id = $1', [
      nAccount,
    ]);
  }

  it('pesan 6 hari atau tanpa timestamp tetap diproses', async () => {
    const r = rig();
    await siapkanDompetLama();
    await handleInbound(r.deps, msg('25rb makan siang', { sentAt: Date.now() / 1000 - 6 * 86400 }));
    await handleInbound(r.deps, msg('30rb makan siang', { sentAt: null }));
    expect(await entries()).toHaveLength(2);
  });

  it('kirim ulang sesudah baris dedupe dipurge (hari 15) → idempotensi ledger: tetap satu entri [retensi WA]', async () => {
    const r = rig();
    await siapkanDompetLama();
    const m = msg('25rb makan siang', { sentAt: Date.now() / 1000 - 3600 });
    await handleInbound(r.deps, m);
    await h.admin.query("update app.wa_messages set created_at = now() - interval '15 days'");
    const purged = await h.admin.query<{ n: number }>('select jobs.purge_wa_messages() as n');
    expect(purged.rows[0]?.n).toBe(1);
    await handleInbound(r.deps, m);
    expect(await entries()).toHaveLength(1);
  });

  it('pesan identik dua kali bersamaan (Promise.all) → tepat satu entri dan satu balasan', async () => {
    const r = rig();
    const m = msg('30rb kopi');
    await Promise.all([handleInbound(r.deps, m), handleInbound(r.deps, m)]);
    expect(await entries()).toHaveLength(1);
    expect(r.sent).toHaveLength(1);
  });

  it('"batal" dalam 10 menit → entri void, balasan ↩️', async () => {
    const r = rig();
    await handleInbound(r.deps, msg('25rb makan siang'));
    await handleInbound(r.deps, msg('batal'));
    const [e] = await entries();
    expect(e?.voided_at).not.toBeNull();
    expect(r.sent[1]?.text).toBe(`↩️ Dibatalkan: Makan Siang & Minum ${formatRupiah(25_000)}`);
  });

  it('"batal" kedua tidak membatalkan catatan yang lebih lama', async () => {
    const r = rig();
    await handleInbound(r.deps, msg('25rb makan siang'));
    await handleInbound(r.deps, msg('30rb kopi'));
    await handleInbound(r.deps, msg('batal'));
    await handleInbound(r.deps, msg('batal'));
    const rows = await entries();
    expect(rows.map((x) => [x.amount, x.voided_at === null])).toEqual([
      [25_000, true],
      [30_000, false],
    ]);
    expect(r.sent[3]?.text).toBe(REPLY.cancelUnavailable);
  });

  it('"batal" saat catatan yang lebih baru masih pending → tidak ada yang dibatalkan', async () => {
    const r = rig();
    await handleInbound(r.deps, msg('25rb makan siang'));
    const flaky = failingPools(/api\.create_entry/, 1);
    try {
      const m2 = msg('30rb kopi');
      await handleInbound(rig({ pools: flaky }).deps, m2);
      expect(await messageRow(m2.messageId)).toMatchObject({ status: 'pending' });
    } finally {
      await flaky.end();
    }
    const b = msg('batal');
    await handleInbound(r.deps, b);
    const rows = await entries();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ amount: 25_000, voided_at: null, version: 1 });
    expect(r.sent.at(-1)?.text).toBe(REPLY.cancelUnavailable);
    expect(await messageRow(b.messageId)).toMatchObject({ status: 'rejected', entry_id: null });
  });

  it('finish gagal sesudah createEntry, lalu "batal" → tidak ada yang dibatalkan', async () => {
    const r = rig();
    await handleInbound(r.deps, msg('25rb makan siang'));
    const flaky = failingPools(/api\.wa_finish_message/, 1);
    try {
      const rf = rig({ pools: flaky });
      const m2 = msg('30rb kopi');
      await handleInbound(rf.deps, m2);
      expect(rf.log).toHaveBeenCalledWith('finish_failed', '08006');
      expect(rf.sent[0]?.text).toMatch(/^✅ /);
      expect(await messageRow(m2.messageId)).toMatchObject({ status: 'pending', entry_id: null });
    } finally {
      await flaky.end();
    }
    await handleInbound(r.deps, msg('batal'));
    const rows = await entries();
    expect(rows.map((x) => [x.amount, x.voided_at === null])).toEqual([
      [25_000, true],
      [30_000, true],
    ]);
    expect(r.sent.at(-1)?.text).toBe(REPLY.cancelUnavailable);
  });

  it('"batal" sesudah 10 menit → tidak ada perubahan, balasan menunjuk ke app', async () => {
    const r = rig();
    const m = msg('25rb makan siang');
    await handleInbound(r.deps, m);
    await backdate(m.messageId, '11 minutes');
    await handleInbound(r.deps, msg('batal'));
    const [e] = await entries();
    expect(e?.voided_at).toBeNull();
    expect(e?.version).toBe(1);
    expect(r.sent[1]?.text).toBe(REPLY.cancelUnavailable);
    expect(REPLY.cancelUnavailable).toMatch(/app/);
  });

  it('"batal" sesudah entri diubah di app → tidak ada perubahan, balasan menunjuk ke app', async () => {
    const r = rig();
    await handleInbound(r.deps, msg('25rb makan siang'));
    const [e0] = await entries();
    if (!e0) throw new Error('entri tidak ada');
    await updateEntry(nPribadi, {
      clientId: randomUUID(),
      entryId: e0.id,
      expectedVersion: 1,
      accountId: nAccount,
      amount: 27_000,
      categoryId: null,
      occurredOn: null,
      description: 'diubah',
      reimbursable: false,
      tripId: null,
    });
    await handleInbound(r.deps, msg('batal'));
    const [e] = await entries();
    expect(e).toMatchObject({ voided_at: null, version: 2, amount: 27_000 });
    expect(r.sent[1]?.text).toBe(REPLY.cancelUnavailable);
  });

  it('webhook ulang untuk pesan yang sudah dibatalkan → tidak ada entri baru dan tidak ada balasan', async () => {
    const r = rig();
    const m = msg('25rb makan siang');
    const b = msg('batal');
    await handleInbound(r.deps, m);
    await handleInbound(r.deps, b);
    expect(r.sent).toHaveLength(2);
    await handleInbound(r.deps, m);
    await handleInbound(r.deps, b);
    await backdate(m.messageId, '1 hour');
    await backdate(b.messageId, '1 hour');
    await handleInbound(r.deps, m);
    await handleInbound(r.deps, b);
    const rows = await entries();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.voided_at).not.toBeNull();
    expect(r.sent).toHaveLength(2);
  });

  it('"b 80rb belanja" → ruang Bersama', async () => {
    const acc = await wallet(nBersama);
    const r = rig();
    await handleInbound(r.deps, msg('b 80rb belanja'));
    const [e] = await entries();
    expect(e).toMatchObject({
      space_id: nBersama.spaceId,
      kind: 'expense',
      amount: 80_000,
      account_id: acc,
      category_type: 'expense',
    });
    const { rows } = await h.admin.query<{ space_id: string }>(
      'select c.space_id from app.entries e join app.categories c on c.id = e.category_id where e.id = $1',
      [e?.id],
    );
    expect(rows[0]?.space_id).toBe(nBersama.spaceId);
    expect(r.sent[0]?.text).toBe(
      `✅ ${e?.category_name ?? '?'} ${formatRupiah(80_000)} · Bersama · ${await nameOf(acc)} · ketik batal untuk membatalkan`,
    );
  });

  it('ruang tanpa dompet → ditolak dengan balasan jelas', async () => {
    const r = rig();
    const m = msg('b 80rb belanja');
    await handleInbound(r.deps, m);
    expect(await entries()).toHaveLength(0);
    expect(r.sent[0]?.text).toBe('❌ Belum ada dompet aktif di ruang Bersama. Buka app dulu.');
    expect(await messageRow(m.messageId)).toMatchObject({ status: 'rejected' });
  });

  it('dompet kantor tidak pernah jadi bawaan: Pribadi hanya kantor → ditolak', async () => {
    const fPribadi = {
      pools: h.pools,
      userId: f.id,
      spaceId: await spaceIdOf(h, f.id, 'personal'),
    };
    await wallet(fPribadi, 'kantor');
    await linkDirect(f, F_PHONE);
    const r = rig();
    await handleInbound(r.deps, msg('25rb makan siang', { from: F_FROM }));
    expect(await entries()).toHaveLength(0);
    expect(r.sent).toEqual([
      { to: F_PHONE, text: '❌ Belum ada dompet aktif di ruang Pribadi. Buka app dulu.' },
    ]);
  });

  it('saldo tidak cukup → tidak ada entri, balasan menunjuk ke app', async () => {
    const r = rig();
    const m = msg('2jt makan');
    await handleInbound(r.deps, m);
    expect(await entries()).toHaveLength(0);
    expect(r.sent[0]?.text).toBe(REPLY.insufficient(await nameOf(nAccount)));
    expect(await messageRow(m.messageId)).toMatchObject({ status: 'rejected' });
  });

  it('nomor tidak terhubung → tidak ada baris ledger; balasan tautan maksimum sekali per jam', async () => {
    const r = rig();
    const before = await h.admin.query<{ n: number }>('select count(*)::int as n from app.entries');
    await handleInbound(r.deps, msg('25rb makan siang', { from: ASING_FROM }));
    await handleInbound(r.deps, msg('batal', { from: ASING_FROM }));
    r.clock.advance(HOUR - 1);
    await handleInbound(r.deps, msg('30rb kopi', { from: ASING_FROM }));
    expect(r.sent).toEqual([{ to: ASING_PHONE, text: REPLY.unlinked }]);
    r.clock.advance(1);
    await handleInbound(r.deps, msg('30rb kopi', { from: ASING_FROM }));
    expect(r.sent).toHaveLength(2);

    const after = await h.admin.query<{ n: number }>('select count(*)::int as n from app.entries');
    expect(after.rows[0]?.n).toBe(before.rows[0]?.n);
    const wa = await h.admin.query<{ n: number }>('select count(*)::int as n from app.wa_messages');
    expect(wa.rows[0]?.n).toBe(0);
    // Tanpa data apa pun: tidak ada nominal, nama, atau nama ruang.
    expect(memuatNominal(r.sent, 25_000)).toBe(false);
    expect(REPLY.unlinked).not.toMatch(/Novanda|Farida|Pribadi|Bersama|Rp/);
  });

  it('@lid tanpa senderPhone → diabaikan tanpa balasan; @lid dengan senderPhone → nomor itu', async () => {
    const r = rig();
    await handleInbound(r.deps, msg('25rb makan siang', { from: '123456789012345@lid' }));
    expect(r.sent).toHaveLength(0);
    expect(await entries()).toHaveLength(0);
    expect(r.log).toHaveBeenCalledWith('no_phone');

    await handleInbound(
      r.deps,
      msg('25rb makan siang', { from: '123456789012345@lid', senderPhone: '6281234567890' }),
    );
    expect(await entries()).toHaveLength(1);
    expect(r.sent[0]?.to).toBe(N_PHONE);
  });

  it('bukan pesan pribadi, pesan sendiri, atau bukan teks → diabaikan', async () => {
    const r = rig();
    await handleInbound(r.deps, msg('25rb makan siang', { chatType: 'group' }));
    await handleInbound(r.deps, msg('25rb makan siang', { fromMe: true }));
    await handleInbound(r.deps, msg(null));
    expect(r.sent).toHaveLength(0);
    expect(await entries()).toHaveLength(0);
  });

  it('"hubung KODE" valid dari nomor baru → terhubung, balasan konfirmasi; kiriman ulang diam', async () => {
    const r = rig();
    const code = await createCode(f);
    const m = msg(`hubung ${code.toLowerCase()}`, { from: F_FROM });
    await handleInbound(r.deps, m);
    expect(await resolve(F_PHONE)).toBe(f.id);
    expect(r.sent).toEqual([{ to: F_PHONE, text: REPLY.linked }]);

    await handleInbound(r.deps, m);
    expect(r.sent).toHaveLength(1);
  });

  it('"hubung" kode salah → tidak terhubung, balasan netral', async () => {
    const r = rig();
    await createCode(f);
    await handleInbound(r.deps, msg('hubung ZZZZZZ', { from: F_FROM }));
    expect(await resolve(F_PHONE)).toBeNull();
    expect(r.sent).toEqual([{ to: F_PHONE, text: REPLY.linkFailed }]);
  });

  it('percobaan "hubung" ke-6 dalam satu jam dari nomor sama → ditolak walau kodenya benar', async () => {
    const r = rig();
    for (let i = 0; i < 5; i++) await handleInbound(r.deps, msg('hubung ZZZZZZ', { from: F_FROM }));
    const code = await createCode(f);
    await handleInbound(r.deps, msg(`hubung ${code}`, { from: F_FROM }));
    expect(await resolve(F_PHONE)).toBeNull();
    // Balasan sama dengan kode salah: tidak membocorkan apakah kode ada.
    expect(r.sent.map((s) => s.text)).toEqual(Array(6).fill(REPLY.linkFailed));
    expect(r.log).toHaveBeenCalledWith('link_limited');

    r.clock.advance(HOUR);
    await handleInbound(r.deps, msg(`hubung ${code}`, { from: F_FROM }));
    expect(await resolve(F_PHONE)).toBe(f.id);
  });

  it('percobaan "hubung" ke-31 global dalam satu jam → ditolak walau kodenya benar', async () => {
    const r = rig();
    for (let i = 0; i < 30; i++) {
      const from = `62899000${String(i).padStart(5, '0')}@c.us`;
      await handleInbound(r.deps, msg('hubung ZZZZZZ', { from }));
    }
    const code = await createCode(f);
    await handleInbound(r.deps, msg(`hubung ${code}`, { from: F_FROM }));
    expect(await resolve(F_PHONE)).toBeNull();
    expect(r.sent.at(-1)).toEqual({ to: F_PHONE, text: REPLY.linkFailed });
  });

  it('"beli 2 kopi 50rb" → tidak ada entri, balasan memuat contoh format', async () => {
    const r = rig();
    const m = msg('beli 2 kopi 50rb');
    await handleInbound(r.deps, m);
    expect(await entries()).toHaveLength(0);
    expect(r.sent[0]?.text).toBe('❌ Tidak terbaca. Contoh: 25rb makan siang');
    expect(await messageRow(m.messageId)).toMatchObject({ status: 'rejected' });
  });

  it('nominal di atas maxAmount → ditolak "gunakan app"', async () => {
    const r = rig({ env: { maxAmount: 100_000 } });
    await handleInbound(r.deps, msg('150rb makan'));
    expect(await entries()).toHaveLength(0);
    expect(r.sent[0]?.text).toBe(REPLY.tooLarge);
    expect(REPLY.tooLarge).toMatch(/[Gg]unakan app/);
  });

  it('lewat batas laju: tidak dicatat, dibalas sekali per menit (nomor terhubung); nomor asing diam', async () => {
    const r = rig({ env: { ratePerMin: 2 } });
    for (const t of ['1rb a', '2rb b', '3rb c']) await handleInbound(r.deps, msg(t));
    expect((await entries()).map((e) => e.amount)).toEqual([1000, 2000]);
    // Dua balasan ✅ + satu pemberitahuan: pesan ketiga belum dicatat dan perlu dikirim lagi.
    expect(r.sent).toHaveLength(3);
    expect(r.sent[2]).toEqual({ to: N_PHONE, text: REPLY.rateLimited });
    expect(REPLY.rateLimited).toMatch(/belum dicatat/);
    expect(r.log).toHaveBeenCalledWith('rate_notice');

    // Banjir lanjutan dalam menit yang sama: tidak ada pemberitahuan kedua.
    for (const t of ['4rb d', '5rb e', '6rb f']) await handleInbound(r.deps, msg(t));
    expect(r.sent).toHaveLength(3);
    expect((await entries()).map((e) => e.amount)).toEqual([1000, 2000]);

    // Nomor asing (tidak terhubung) yang melewati batas tetap diam, begitu pula nomor belum terhubung.
    for (let i = 0; i < 4; i++) await handleInbound(r.deps, msg('hubung ZZZZZZ', { from: F_FROM }));
    for (let i = 0; i < 4; i++) await handleInbound(r.deps, msg('1rb a', { from: ASING_FROM }));
    expect(r.sent.filter((s) => s.to === ASING_PHONE)).toHaveLength(1); // hanya petunjuk "belum terhubung"
    expect(r.sent.filter((s) => s.text === REPLY.rateLimited)).toHaveLength(1);

    // Sesudah semenit: dicatat lagi, dan pemberitahuan baru boleh sekali lagi.
    r.clock.advance(60_000);
    await handleInbound(r.deps, msg('7rb g'));
    expect(await entries()).toHaveLength(3);
  });

  it('lewat batas laju: banjir hanya menyentuh pencarian pengirim sekali per menit', async () => {
    const counted = countingPools(/api\.wa_resolve_sender/);
    try {
      const r = rig({ pools: counted, env: { ratePerMin: 1 } });
      await handleInbound(r.deps, msg('1rb a')); // diproses: satu pencarian
      expect(counted.count()).toBe(1);
      for (let i = 0; i < 25; i++) await handleInbound(r.deps, msg(`${String(i + 2)}rb b`));
      // Pesan ke-2 melewati batas dan memakai jatah pemberitahuan (satu pencarian); sisanya nol.
      expect(counted.count()).toBe(2);
      expect(r.sent.filter((s) => s.text === REPLY.rateLimited)).toHaveLength(1);
      r.clock.advance(60_000);
      for (let i = 0; i < 5; i++) await handleInbound(r.deps, msg('9rb c'));
      expect(counted.count()).toBe(4); // satu pesan diproses + satu pemberitahuan baru
    } finally {
      await counted.end();
    }
  });

  it('media (gambar, suara, video, dokumen) dari nomor terhubung dijawab sekali per jam; teks keterangan tidak dicatat', async () => {
    const r = rig();
    const gambar = msg(null, { mediaKind: 'image' });
    await handleInbound(r.deps, gambar);
    expect(r.sent).toEqual([{ to: N_PHONE, text: REPLY.media }]);
    expect(REPLY.media).toMatch(/Foto, suara, video, dan dokumen belum bisa dibaca/);
    expect(await entries()).toHaveLength(0);
    expect(await messageRow(gambar.messageId)).toMatchObject({ status: 'ignored' });

    // Jenis lain dalam jam yang sama: diam.
    for (const k of ['audio', 'video', 'document'] as const)
      await handleInbound(r.deps, msg(null, { mediaKind: k }));
    expect(r.sent).toHaveLength(1);
    expect(r.log).toHaveBeenCalledWith('media_quiet');

    // Kiriman ulang webhook untuk pesan yang sama sesudah sejam: tidak dijawab lagi (sudah diklaim).
    r.clock.advance(HOUR + 1);
    await handleInbound(r.deps, gambar);
    expect(r.sent).toHaveLength(1);
    expect(r.log).toHaveBeenCalledWith('duplicate');

    // Pesan media baru sesudah sejam berikutnya dijawab lagi (kiriman ulang tadi memakai jatah jamnya).
    r.clock.advance(HOUR + 1);
    await handleInbound(r.deps, msg(null, { mediaKind: 'audio' }));
    expect(r.sent).toHaveLength(2);
  });

  it('media dari nomor asing atau belum terhubung: diam; tanpa pencarian bila jatah per jam habis', async () => {
    const counted = countingPools(/api\.wa_resolve_sender/);
    try {
      const r = rig({ pools: counted });
      await handleInbound(r.deps, msg(null, { mediaKind: 'image', from: ASING_FROM }));
      await handleInbound(r.deps, msg(null, { mediaKind: 'image', from: F_FROM }));
      expect(r.sent).toEqual([]);
      expect(r.log).toHaveBeenCalledWith('media_unlinked');
      const before = counted.count();
      for (let i = 0; i < 10; i++)
        await handleInbound(r.deps, msg(null, { mediaKind: 'image', from: ASING_FROM }));
      expect(counted.count()).toBe(before);
    } finally {
      await counted.end();
    }
  });

  it('stiker/reaksi (mediaKind null, tanpa teks) tidak dijawab', async () => {
    const r = rig();
    await handleInbound(r.deps, msg(null));
    expect(r.sent).toEqual([]);
    expect(r.log).toHaveBeenCalledWith('ignored');
  });

  it.each(['bantuan', 'menu', 'help', 'halo', 'BANTUAN', ' Halo ', 'halo!'])(
    '"%s" dibalas daftar perintah, tidak ada catatan',
    async (t) => {
      const r = rig();
      await handleInbound(r.deps, msg(t));
      expect(r.sent).toEqual([{ to: N_PHONE, text: REPLY.help }]);
      expect(REPLY.help).toMatch(/batal/);
      expect(REPLY.help).toMatch(/saldo/);
      expect(REPLY.help).toMatch(/@cimb/);
      expect(REPLY.help).toMatch(/stop/);
      expect(await entries()).toHaveLength(0);
    },
  );

  it('kiriman ulang "bantuan" (pesan sama) tidak dibalas dua kali', async () => {
    const r = rig();
    const m = msg('bantuan');
    await handleInbound(r.deps, m);
    await handleInbound(r.deps, m);
    expect(r.sent).toHaveLength(1);
    expect(r.log).toHaveBeenCalledWith('duplicate');
  });

  it('"halo kopi 25rb" tetap tercatat', async () => {
    const r = rig();
    await handleInbound(r.deps, msg('halo kopi 25rb'));
    expect((await entries()).map((e) => e.amount)).toEqual([25_000]);
    expect(r.sent[0]?.text).toMatch(/^✅ /);
  });

  it.each(['ubah jadi 30rb', 'ganti jadi 30rb', 'ganti nominal 30rb', 'Ubah  jadi 30rb'])(
    '"%s" ditolak dengan petunjuk batal, tidak membuat catatan baru',
    async (t) => {
      const r = rig();
      await handleInbound(r.deps, msg('25rb makan siang'));
      await handleInbound(r.deps, msg(t));
      expect(await entries()).toHaveLength(1);
      expect(r.sent[1]).toEqual({ to: N_PHONE, text: REPLY.editUnsupported });
      expect(REPLY.editUnsupported).toMatch(/batal/);
    },
  );

  it('"ganti oli 150rb" dan "ganti ban 200rb" tetap tercatat', async () => {
    const r = rig();
    await handleInbound(r.deps, msg('ganti oli 150rb'));
    await handleInbound(r.deps, msg('ganti ban 200rb'));
    expect((await entries()).map((e) => e.amount)).toEqual([150_000, 200_000]);
  });

  it('nomor belum terhubung mengetik "halo": petunjuk hubungkan, bukan daftar perintah', async () => {
    const r = rig();
    await handleInbound(r.deps, msg('halo', { from: ASING_FROM }));
    expect(r.sent).toEqual([{ to: ASING_PHONE, text: REPLY.unlinked }]);
  });

  it('transport.sendText melempar → entri tetap tersimpan, handleInbound tidak melempar', async () => {
    const r = rig();
    r.sendText.mockRejectedValue(new Error('openwa mati'));
    const m = msg('25rb makan siang');
    await expect(handleInbound(r.deps, m)).resolves.toBeUndefined();
    expect(await entries()).toHaveLength(1);
    expect(await messageRow(m.messageId)).toMatchObject({ status: 'recorded' });
    expect(r.log).toHaveBeenCalledWith('reply_failed', 'unknown');
  });

  it('DB tak terjangkau → balasan ⚠️, tidak melempar', async () => {
    const down = {
      app: {
        connect: () => Promise.reject(Object.assign(new Error('x'), { code: 'ECONNREFUSED' })),
      },
      auth: { connect: () => Promise.reject(new Error('x')) },
    } as unknown as Pools;
    const r = rig({ pools: down });
    await expect(handleInbound(r.deps, msg('25rb makan siang'))).resolves.toBeUndefined();
    expect(r.sent).toEqual([{ to: N_PHONE, text: '⚠️ Gagal menyimpan, coba lagi sebentar lagi' }]);
    expect(r.log).toHaveBeenCalledWith('db_error', 'ECONNREFUSED');
  });

  it('createEntry gagal sementara → ⚠️, klaim tetap pending; kirim ulang sesudah 30 detik mencatat sekali', async () => {
    const flaky = failingPools(/api\.create_entry/, 1);
    try {
      const r = rig({ pools: flaky });
      const m = msg('25rb makan siang');
      await handleInbound(r.deps, m);
      expect(await entries()).toHaveLength(0);
      expect(await messageRow(m.messageId)).toMatchObject({ status: 'pending' });
      expect(r.sent).toEqual([{ to: N_PHONE, text: REPLY.failed }]);

      // Kiriman ulang segera: klaim pending masih segar → diam.
      await handleInbound(r.deps, m);
      expect(r.sent).toHaveLength(1);
      expect(await entries()).toHaveLength(0);

      await backdate(m.messageId, '31 seconds');
      await handleInbound(r.deps, m);
      expect(await entries()).toHaveLength(1);
      expect(await messageRow(m.messageId)).toMatchObject({ status: 'recorded' });
      expect(r.sent[1]?.text).toMatch(/^✅ /);
    } finally {
      await flaky.end();
    }
  });

  it('log tidak memuat teks pesan, nominal, atau nomor (spy logger dan console)', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((k) =>
      vi.spyOn(console, k).mockImplementation(() => undefined),
    );
    const r = rig({ env: { ratePerMin: 6 } });
    r.sendText.mockRejectedValueOnce(new Error('openwa mati'));
    await handleInbound(r.deps, msg('25rb makan siang rahasia'));
    await handleInbound(r.deps, msg('beli 2 kopi 50rb'));
    await handleInbound(r.deps, msg('batal'));
    await handleInbound(r.deps, msg('250jt makan rahasia'));
    await handleInbound(r.deps, msg('25rb makan siang', { from: ASING_FROM }));
    await handleInbound(r.deps, msg('hubung ZZZZZZ', { from: F_FROM }));
    for (let i = 0; i < 8; i++) await handleInbound(r.deps, msg('7rb rahasia'));

    expect(r.log).toHaveBeenCalled();
    const logged = [...r.log.mock.calls, ...spies.flatMap((s) => s.mock.calls)];
    const text = JSON.stringify(logged);
    for (const bad of [
      'rahasia',
      'makan',
      'kopi',
      '25rb',
      'ZZZZZZ',
      '81234567890',
      '89900001111',
      '85711112222',
    ]) {
      expect(text).not.toContain(bad);
    }
    for (const amount of [25_000, 50_000, 250_000_000, 7_000]) {
      expect(memuatNominal(logged, amount)).toBe(false);
    }
    for (const call of r.log.mock.calls) {
      expect(call[0]).toMatch(/^[a-z_]+$/);
      if (call[1] !== undefined) expect(call[1]).toMatch(/^[A-Za-z0-9_]{1,32}$/);
    }
  });
});

describe('handleInbound: pilih dompet @nama (Postgres sungguhan)', () => {
  let n: Persona;
  let f: Persona;
  let nPribadi: LedgerCtx;
  let nBersama: LedgerCtx;
  let bca: string;
  let cimb: string;
  let kantor: string;

  beforeEach(async () => {
    await resetLedger(h);
    const personas = await seedPersonas(h, { farida: 'bergabung' });
    n = personas.n;
    f = must(personas.f);
    nPribadi = { pools: h.pools, userId: n.id, spaceId: await spaceIdOf(h, n.id, 'personal') };
    nBersama = { pools: h.pools, userId: n.id, spaceId: await spaceIdOf(h, n.id, 'shared') };
    bca = await wallet(nPribadi, 'operasional', 'BCA');
    cimb = await wallet(nPribadi, 'operasional', 'CIMB Niaga');
    kantor = await wallet(nPribadi, 'kantor', 'Kas Kantor');
    await linkDirect(n, N_PHONE);
  });

  it('"makan siang padang 23rb @cimb" → entri di CIMB (bukan bawaan), @nama keluar dari keterangan, balasan menyebut dompet', async () => {
    const r = rig();
    const m = msg('makan siang padang 23rb @cimb');
    await handleInbound(r.deps, m);
    const rows = await entries();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      space_id: nPribadi.spaceId,
      kind: 'expense',
      amount: 23_000,
      account_id: cimb,
      description: 'makan siang padang',
      voided_at: null,
    });
    expect(r.sent).toEqual([
      {
        to: N_PHONE,
        text: `✅ Makan Siang & Minum ${formatRupiah(23_000)} · Pribadi · CIMB Niaga · ketik batal untuk membatalkan`,
      },
    ]);
    expect(await messageRow(m.messageId)).toMatchObject({ status: 'recorded' });
  });

  it('awalan, huruf besar, di awal/tengah/akhir pesan, tanda baca penutup', async () => {
    const r = rig();
    for (const t of ['@CIM 10rb kopi', '10rb @cimb. kopi', 'kopi 10rb @Cimb-Niaga,']) {
      await handleInbound(r.deps, msg(t));
    }
    const rows = await entries();
    expect(rows.map((e) => e.account_id)).toEqual([cimb, cimb, cimb]);
    expect(rows.map((e) => e.description)).toEqual(['kopi', 'kopi', 'kopi']);
  });

  it('nama persis menang atas awalan: @bca → BCA walau ada "BCA Syariah"', async () => {
    const syariah = await wallet(nPribadi, 'operasional', 'BCA Syariah');
    const r = rig();
    await handleInbound(r.deps, msg('10rb kopi @bca'));
    await handleInbound(r.deps, msg('10rb kopi @bca-syariah'));
    expect((await entries()).map((e) => e.account_id)).toEqual([bca, syariah]);
  });

  it('tidak ketemu → tidak ada entri, balasan memuat daftar penanda, status rejected, tidak menebak', async () => {
    const r = rig();
    const m = msg('23rb makan @mandiri');
    await handleInbound(r.deps, m);
    expect(await entries()).toHaveLength(0);
    expect(r.sent).toEqual([
      {
        to: N_PHONE,
        text: REPLY.walletNone('mandiri', 'personal', ['@bca', '@cimb-niaga', '@kas-kantor']),
      },
    ]);
    expect(await messageRow(m.messageId)).toMatchObject({ status: 'rejected' });
    expect(r.log).toHaveBeenCalledWith('rejected', 'wallet_none');
  });

  it('ambigu → ditolak dengan daftar; dompet terarsip tidak ikut dicocokkan', async () => {
    const satu = await wallet(nPribadi, 'operasional', 'Cadangan Satu', 0);
    await wallet(nPribadi, 'operasional', 'Cadangan Dua');
    const r = rig();
    await handleInbound(r.deps, msg('10rb kopi @cad'));
    expect(await entries()).toHaveLength(0);
    expect(r.sent[0]?.text).toContain('cocok dengan lebih dari satu dompet');
    expect(r.sent[0]?.text).toContain('@cadangan-satu, @cadangan-dua');
    expect(r.log).toHaveBeenCalledWith('rejected', 'wallet_ambiguous');

    await archiveAccount(nPribadi, satu);
    await handleInbound(r.deps, msg('10rb kopi @cad'));
    expect((await entries()).map((e) => e.account_id)).toEqual([
      (
        await h.admin.query<{ id: string }>(
          `select id from app.accounts where name = 'Cadangan Dua'`,
        )
      ).rows[0]?.id,
    ]);
    // dompet terarsip tidak tampil di daftar balasan
    await handleInbound(r.deps, msg('10rb kopi @cadangan-satu'));
    expect(r.sent.at(-1)?.text).not.toContain('@cadangan-satu,');
    expect(r.sent.at(-1)?.text).toMatch(/^❌ Dompet @cadangan-satu tidak ada/);
  });

  it('Bersama: "b ... @nama" hanya mencocokkan dompet Bersama; dompet Pribadi tidak terlihat', async () => {
    const kas = await wallet(nBersama, 'operasional', 'Dapur Rumah');
    const r = rig();
    await handleInbound(r.deps, msg('b 80rb belanja @dapur'));
    expect((await entries())[0]).toMatchObject({
      space_id: nBersama.spaceId,
      account_id: kas,
      amount: 80_000,
    });
    expect(r.sent[0]?.text).toBe(
      `✅ ${(await entries())[0]?.category_name ?? '?'} ${formatRupiah(80_000)} · Bersama · Dapur Rumah · ketik batal untuk membatalkan`,
    );

    // @cimb ada di Pribadi, bukan di Bersama
    await handleInbound(r.deps, msg('b 10rb belanja @cimb'));
    expect(await entries()).toHaveLength(1);
    expect(r.sent[1]?.text).toBe(REPLY.walletNone('cimb', 'shared', ['@dapur-rumah']));
    // dan sebaliknya: @dapur (Bersama) tidak ada di Pribadi
    await handleInbound(r.deps, msg('10rb belanja @dapur'));
    expect(await entries()).toHaveLength(1);
    expect(r.sent[2]?.text).toMatch(/^❌ Dompet @dapur tidak ada di ruang Pribadi/);
  });

  it('@kantor eksplisit boleh mencatat ke dompet kantor; bawaan tetap tidak pernah kantor', async () => {
    const r = rig();
    await handleInbound(r.deps, msg('50rb makan siang @kantor'));
    await handleInbound(r.deps, msg('51rb bensin @kas-kantor'));
    expect((await entries()).map((e) => e.account_id)).toEqual([kantor, kantor]);
    expect(r.sent[0]?.text).toContain('· Pribadi · Kas Kantor · ketik batal');

    // tanpa penanda: dompet bawaan = catatan terakhir yang BUKAN kantor, bukan Kas Kantor
    await handleInbound(r.deps, msg('10rb kopi'));
    const last = (await entries()).at(-1);
    expect(last?.account_id).not.toBe(kantor);
    expect(last?.account_id).toBe(bca);
  });

  it('S12: dompet trading bukan dompet pencatatan WA: @trading/@stockbit tidak ketemu, tidak masuk daftar penanda', async () => {
    await wallet(nPribadi, 'trading', 'Stockbit');
    const r = rig();
    await handleInbound(r.deps, msg('10rb kopi @stockbit'));
    await handleInbound(r.deps, msg('10rb kopi @trading'));
    expect(await entries()).toHaveLength(0);
    const handles = ['@bca', '@cimb-niaga', '@kas-kantor'];
    expect(r.sent[0]?.text).toBe(REPLY.walletNone('stockbit', 'personal', handles));
    expect(r.sent[1]?.text).toBe(REPLY.walletNone('trading', 'personal', handles));
  });

  it('S14: dompet aset bukan dompet pencatatan WA: @emas/@antam tidak ketemu, tidak masuk daftar penanda', async () => {
    await createAsset(nPribadi, {
      clientId: randomUUID(),
      name: 'Emas Antam',
      assetKind: 'emas',
      openingBalance: 5_000_000,
    });
    const r = rig();
    await handleInbound(r.deps, msg('10rb kopi @emas'));
    await handleInbound(r.deps, msg('10rb kopi @antam'));
    expect(await entries()).toHaveLength(0);
    const handles = ['@bca', '@cimb-niaga', '@kas-kantor'];
    expect(r.sent[0]?.text).toBe(REPLY.walletNone('emas', 'personal', handles));
    expect(r.sent[1]?.text).toBe(REPLY.walletNone('antam', 'personal', handles));
  });

  it('"b ... @kantor" ditolak: kantong kantor hanya ada di Pribadi', async () => {
    await wallet(nBersama, 'operasional', 'Dapur Rumah');
    const r = rig();
    await handleInbound(r.deps, msg('b 50rb makan @kantor'));
    expect(await entries()).toHaveLength(0);
    expect(r.sent[0]?.text).toBe(REPLY.walletNone('kantor', 'shared', ['@dapur-rumah']));
  });

  it('dompet bawaan mengikuti catatan terakhir, termasuk yang dipilih lewat @nama', async () => {
    const r = rig();
    await handleInbound(r.deps, msg('10rb kopi @cimb'));
    await handleInbound(r.deps, msg('10rb kopi'));
    expect((await entries()).map((e) => e.account_id)).toEqual([cimb, cimb]);
  });

  it('saldo kurang di dompet pilihan → ditolak, balasan menyebut dompet itu', async () => {
    const r = rig();
    const m = msg('2jt makan @bca');
    await handleInbound(r.deps, m);
    expect(await entries()).toHaveLength(0);
    expect(r.sent[0]?.text).toBe(REPLY.insufficient('BCA'));
    expect(await messageRow(m.messageId)).toMatchObject({ status: 'rejected' });
  });

  it('dompet bawaan kurang saldo: tanpa penanda ditolak, dengan @nama dompet lain lolos', async () => {
    const kecil = await wallet(nPribadi, 'operasional', 'Kecil', 10_000);
    const r = rig();
    await handleInbound(r.deps, msg('1rb jajan @kecil')); // bawaan sekarang = Kecil (saldo 9.000)
    await handleInbound(r.deps, msg('50rb makan')); // bawaan Kecil: saldo kurang
    expect(r.sent[1]?.text).toBe(REPLY.insufficient('Kecil'));
    await handleInbound(r.deps, msg('50rb makan @bca'));
    expect((await entries()).map((e) => e.account_id)).toEqual([kecil, bca]);
  });

  it('dompet milik user lain tidak terlihat (RLS): @nama Farida tidak ketemu dan tidak bocor di daftar', async () => {
    const fPribadi = {
      pools: h.pools,
      userId: f.id,
      spaceId: await spaceIdOf(h, f.id, 'personal'),
    };
    await wallet(fPribadi, 'operasional', 'Rahasia Farida');
    const r = rig();
    await handleInbound(r.deps, msg('10rb kopi @rahasia'));
    expect(await entries()).toHaveLength(0);
    expect(r.sent[0]?.text).not.toMatch(/farida/i);
    expect(r.sent[0]?.text).toMatch(/^❌ Dompet @rahasia tidak ada di ruang Pribadi/);
  });

  it('dua penanda / penanda rusak → ditolak sebelum menyentuh dompet; tanpa entri', async () => {
    const r = rig();
    await handleInbound(r.deps, msg('10rb kopi @bca @cimb'));
    await handleInbound(r.deps, msg('10rb kopi @bca,x'));
    expect(await entries()).toHaveLength(0);
    expect(r.sent.map((x) => x.text)).toEqual([REPLY.manyWallets, REPLY.badWallet]);
  });

  it('@ yang bukan penanda tetap keterangan dan memakai dompet bawaan', async () => {
    const r = rig();
    await handleInbound(r.deps, msg('25rb kirim ke budi@gmail.com'));
    const [e] = await entries();
    expect(e).toMatchObject({ description: 'kirim ke budi@gmail.com', amount: 25_000 });
    expect(e?.account_id).toBe(bca);
  });

  it('pesan yang sama dua kali dengan @nama → satu entri (idempoten)', async () => {
    const r = rig();
    const m = msg('23rb makan @cimb');
    await handleInbound(r.deps, m);
    await handleInbound(r.deps, m);
    expect(await entries()).toHaveLength(1);
    expect(r.sent).toHaveLength(1);
  });

  it('batal sesudah entri @nama → entri dibatalkan; balasan dan log tidak memuat nama dompet', async () => {
    const r = rig();
    await handleInbound(r.deps, msg('23rb makan @cimb'));
    await handleInbound(r.deps, msg('batal'));
    expect((await entries())[0]?.voided_at).not.toBeNull();
    const logged = JSON.stringify(r.log.mock.calls);
    for (const bad of ['cimb', 'niaga', 'CIMB', 'bca']) expect(logged).not.toContain(bad);
    await handleInbound(r.deps, msg('23rb makan @mandiri'));
    expect(JSON.stringify(r.log.mock.calls)).not.toContain('mandiri');
  });
});

describe('handleInbound: tanggal (Postgres sungguhan)', () => {
  let n: Persona;
  let nPribadi: LedgerCtx;
  let acc: string;
  const today = () => todayWIB();
  const dm = (iso: string) =>
    `${String(Number(iso.slice(8, 10)))}/${String(Number(iso.slice(5, 7)))}`;

  beforeEach(async () => {
    await resetLedger(h);
    const personas = await seedPersonas(h, { farida: 'bergabung' });
    n = personas.n;
    nPribadi = { pools: h.pools, userId: n.id, spaceId: await spaceIdOf(h, n.id, 'personal') };
    acc = await wallet(nPribadi, 'operasional', 'CIMB');
    // Dompet baru dibuka hari ini; tanggal sebelum `opened_on` ditolak ledger (before_opening).
    await h.admin.query(`update app.accounts set opened_on = $2::date where id = $1`, [
      acc,
      addDays(today(), -400),
    ]);
    await linkDirect(n, N_PHONE);
  });

  it('"kemarin": entri bertanggal kemarin, balasan menyebut tanggal, kata kemarin keluar dari keterangan', async () => {
    const r = rig();
    await handleInbound(r.deps, msg('makan siang padang 23rb kemarin'));
    const [e] = await entries();
    const y = addDays(today(), -1);
    expect(e).toMatchObject({
      occurred_on: y,
      description: 'makan siang padang',
      account_id: acc,
      amount: 23_000,
    });
    expect(r.sent[0]?.text).toBe(
      `✅ Makan Siang & Minum ${formatRupiah(23_000)} · Pribadi · CIMB · Kemarin · ketik batal untuk membatalkan`,
    );
  });

  // Pesan telat tiba (BE-04/OP-06): acuan = tanggal WIB `data.timestamp`, tidak pernah lewat hari ini DB.
  // Detik epoch dari tanggal WIB dan jam:menit (WIB = UTC+7).
  const wibSec = (iso: string, hh: number, mm: number) =>
    Date.UTC(
      Number(iso.slice(0, 4)),
      Number(iso.slice(5, 7)) - 1,
      Number(iso.slice(8, 10)),
      hh - 7,
      mm,
    ) / 1000;

  it('terkirim kemarin 23.59 WIB, tiba hari ini: bertanggal kemarin, balasan menyebut Kemarin', async () => {
    const r = rig();
    const y = addDays(today(), -1);
    await handleInbound(r.deps, msg('10rb kopi', { sentAt: wibSec(y, 23, 59) }));
    const [e] = await entries();
    expect(e?.occurred_on).toBe(y);
    expect(r.sent[0]?.text).toContain(' · Kemarin · ');
  });

  it('terkirim kemarin 00.01 WIB: tetap kemarin (bukan hari sebelumnya)', async () => {
    const r = rig();
    const y = addDays(today(), -1);
    await handleInbound(r.deps, msg('10rb kopi', { sentAt: wibSec(y, 0, 1) }));
    expect((await entries())[0]?.occurred_on).toBe(y);
  });

  it('terkirim hari ini 00.01 WIB: hari ini, tanpa label', async () => {
    const r = rig();
    const t0 = today();
    await handleInbound(r.deps, msg('10rb kopi', { sentAt: wibSec(t0, 0, 1) }));
    expect((await entries())[0]?.occurred_on).toBe(t0);
    expect(r.sent[0]?.text).not.toContain(' · Kemarin · ');
    expect(r.sent[0]?.text).toMatch(/Pribadi · CIMB · ketik batal/);
  });

  it('"kemarin" pada pesan telat = sehari sebelum hari kirim; label terhadap hari ini nyata', async () => {
    const r = rig();
    const sent = addDays(today(), -1);
    await handleInbound(r.deps, msg('makan siang 23rb kemarin', { sentAt: wibSec(sent, 12, 10) }));
    const d = addDays(today(), -2);
    expect((await entries())[0]?.occurred_on).toBe(d);
    expect(r.sent[0]?.text).toContain(` · ${dayLabel(d, today())} · `);
  });

  it('"tgl D" pada pesan telat dihitung terhadap hari kirim (tgl sesudah hari kirim = masa depan)', async () => {
    const r = rig();
    const sent = addDays(today(), -3);
    const d1 = addDays(sent, -1);
    await handleInbound(
      r.deps,
      msg(`10rb kopi tgl ${String(Number(d1.slice(8, 10)))}/${String(Number(d1.slice(5, 7)))}`, {
        sentAt: wibSec(sent, 9, 0),
      }),
    );
    expect((await entries())[0]?.occurred_on).toBe(d1);
    const later = addDays(sent, 1);
    await handleInbound(
      r.deps,
      msg(
        `10rb teh tgl ${String(Number(later.slice(8, 10)))}/${String(Number(later.slice(5, 7)))}/${later.slice(0, 4)}`,
        { sentAt: wibSec(sent, 9, 0) },
      ),
    );
    expect(await entries()).toHaveLength(1);
    expect(r.sent[1]?.text).toBe(REPLY.futureDate);
  });

  it('timestamp null, di masa depan, atau milidetik: jatuh ke hari ini, tanpa galat', async () => {
    const r = rig();
    await handleInbound(r.deps, msg('10rb a', { sentAt: null }));
    await handleInbound(r.deps, msg('10rb b', { sentAt: wibSec(addDays(today(), 3), 12, 0) }));
    await handleInbound(r.deps, msg('10rb c', { sentAt: Date.now() }));
    await handleInbound(r.deps, msg('10rb d', { sentAt: Number.POSITIVE_INFINITY }));
    const rows = await entries();
    expect(rows).toHaveLength(4);
    expect(rows.every((e) => e.occurred_on === today())).toBe(true);
    expect(r.sent.every((x) => !x.text.includes(' · Kemarin · '))).toBe(true);
  });

  it('webhook ulang pesan telat sesudah baris dedupe hilang: satu entri, bukan idem_mismatch', async () => {
    const r = rig();
    const y = addDays(today(), -1);
    const m = msg('10rb kopi', { sentAt: wibSec(y, 23, 59) });
    await handleInbound(r.deps, m);
    await h.admin.query('delete from app.wa_messages');
    await handleInbound(r.deps, m);
    const rows = await entries();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.occurred_on).toBe(y);
    expect(r.log).not.toHaveBeenCalledWith('rejected', 'idem_mismatch');
  });

  it('tanpa tanggal tetap hari ini; "tgl <hari ini>" juga hari ini tanpa label', async () => {
    const r = rig();
    await handleInbound(r.deps, msg('10rb kopi'));
    await handleInbound(r.deps, msg(`10rb kopi tgl ${String(Number(today().slice(8, 10)))}`));
    const rows = await entries();
    expect(rows.map((e) => e.occurred_on)).toEqual([today(), today()]);
    expect(r.sent[1]?.text).not.toMatch(/Kemarin| · \w{3}, /);
    expect(r.sent[1]?.text).toBe(r.sent[0]?.text);
  });

  it('bentuk tanggal bebas: tgl D/M, tgl D, tgl D bulan, ISO, D/M/YYYY', async () => {
    const d3 = addDays(today(), -3);
    const d40 = addDays(today(), -40);
    const r = rig();
    const names = [
      'jan',
      'feb',
      'mar',
      'apr',
      'mei',
      'jun',
      'jul',
      'agu',
      'sep',
      'okt',
      'nov',
      'des',
    ];
    const inputs = [
      `10rb a tgl ${dm(d3)}`,
      `10rb b tgl ${String(Number(d3.slice(8, 10)))}`,
      `10rb c tgl ${String(Number(d3.slice(8, 10)))} ${names[Number(d3.slice(5, 7)) - 1] ?? ''}`,
      `10rb d ${d40}`,
      `10rb e tgl ${dm(d40)}/${d40.slice(0, 4)}`,
    ];
    for (const t of inputs) await handleInbound(r.deps, msg(t));
    const rows = await entries();
    expect(rows.map((e) => e.description)).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(rows.map((e) => e.occurred_on)).toEqual([d3, d3, d3, d40, d40]);
    expect(r.sent[3]?.text).toContain(dayLabel(d40, today()));
  });

  it('masa depan ditolak, tanpa entri, balasan jelas', async () => {
    const r = rig();
    const m = msg(`10rb kopi tgl ${dm(addDays(today(), 1))}/${addDays(today(), 1).slice(0, 4)}`);
    await handleInbound(r.deps, m);
    expect(await entries()).toHaveLength(0);
    expect(r.sent[0]?.text).toBe(REPLY.futureDate);
    expect(await messageRow(m.messageId)).toMatchObject({ status: 'rejected' });
    expect(r.log).toHaveBeenCalledWith('rejected', 'date_future');
  });

  it('tanggal rusak / dua tanggal: ditolak', async () => {
    const r = rig();
    await handleInbound(r.deps, msg('10rb kopi tgl 31/2'));
    await handleInbound(r.deps, msg('10rb kopi kemarin tgl 5'));
    expect(await entries()).toHaveLength(0);
    expect(r.sent.map((x) => x.text)).toEqual([REPLY.badDate, REPLY.manyDates]);
  });

  it('sebelum dompet dibuka: ditolak dengan balasan yang menyebut dompet', async () => {
    await wallet(nPribadi, 'operasional', 'Baru'); // dibuka hari ini
    const m = msg('10rb kopi kemarin @baru');
    const r = rig();
    await handleInbound(r.deps, m);
    expect(await entries()).toHaveLength(0);
    expect(r.sent[0]?.text).toBe(REPLY.beforeOpening('Baru'));
    expect(await messageRow(m.messageId)).toMatchObject({ status: 'rejected' });
  });

  it('lebih dari setahun ke belakang: ditolak "terlalu lama" (juga tahun salah ketik)', async () => {
    const r = rig();
    await handleInbound(r.deps, msg('10rb kopi tgl 9/11/2015'));
    await handleInbound(r.deps, msg(`10rb kopi ${addDays(today(), -367)}`));
    expect(await entries()).toHaveLength(0);
    expect(r.sent.map((x) => x.text)).toEqual([REPLY.tooOld, REPLY.tooOld]);
    expect(r.log).toHaveBeenCalledWith('rejected', 'date_too_old');
    // tepat 366 hari masih boleh
    await handleInbound(r.deps, msg(`10rb kopi ${addDays(today(), -366)}`));
    expect((await entries()).map((e) => e.occurred_on)).toEqual([addDays(today(), -366)]);
  });

  it('replay pesan yang tanggal relatifnya sudah berubah (kunci sama, tanggal beda) → balasan "mungkin sudah tercatat", tanpa entri ganda', async () => {
    const m = msg('25rb makan kemarin');
    // Entri pertama sudah tersimpan dengan tanggal H-2 (seolah diproses sebelum tengah malam).
    const { rows } = await h.admin.query<{ id: string }>(
      `select id from app.categories where space_id = $1 and type = 'expense' and archived_at is null limit 1`,
      [nPribadi.spaceId],
    );
    await createEntry(nPribadi, {
      clientId: uuidV5(WA_CLIENT_NAMESPACE, sha(m.messageId)),
      accountId: acc,
      kind: 'expense',
      amount: 25_000,
      categoryId: rows[0]?.id ?? '',
      occurredOn: addDays(today(), -2),
    });
    const r = rig();
    await handleInbound(r.deps, m);
    expect(await entries()).toHaveLength(1);
    expect(r.sent[0]?.text).toBe(REPLY.maybeRecorded);
    // Klaim dibiarkan pending (bukan rejected), jadi `batal` tidak mundur ke catatan WA lama.
    expect(await messageRow(m.messageId)).toMatchObject({ status: 'pending' });
    await handleInbound(r.deps, msg('batal'));
    expect(r.sent[1]?.text).toBe(REPLY.cancelUnavailable);
    expect((await entries())[0]?.voided_at).toBeNull();
  });

  it('sebelum 2000: ditolak; @dompet dan tanggal bisa digabung; idempoten; batal membatalkan entri bertanggal lama', async () => {
    const r = rig();
    await handleInbound(r.deps, msg('10rb kopi 1999-12-31'));
    expect(await entries()).toHaveLength(0);
    expect(r.sent[0]?.text).toBe(REPLY.badDate);

    const m = msg('10rb kopi @cimb kemarin');
    await handleInbound(r.deps, m);
    await handleInbound(r.deps, m);
    expect(await entries()).toHaveLength(1);
    expect(r.sent).toHaveLength(2);
    await handleInbound(r.deps, msg('batal'));
    expect((await entries())[0]?.voided_at).not.toBeNull();
  });

  it('log tidak memuat teks tanggal', async () => {
    const r = rig();
    await handleInbound(r.deps, msg('10rb kopi tgl 9/11'));
    await handleInbound(r.deps, msg('10rb kopi kemarin'));
    await handleInbound(r.deps, msg('10rb kopi tgl 31/2'));
    const logged = JSON.stringify(r.log.mock.calls);
    for (const bad of ['tgl', 'kemarin', '9/11', '31/2']) expect(logged).not.toContain(bad);
  });
});

describe('handleInbound: saldo dan aman (Postgres sungguhan)', () => {
  let n: Persona;
  let f: Persona;
  let nPribadi: LedgerCtx;
  let nBersama: LedgerCtx;
  let fPribadi: LedgerCtx;
  const strip = (t: string) => t.replaceAll('\u00a0', ' ');

  beforeEach(async () => {
    await resetLedger(h);
    const personas = await seedPersonas(h, { farida: 'bergabung' });
    n = personas.n;
    f = must(personas.f);
    nPribadi = { pools: h.pools, userId: n.id, spaceId: await spaceIdOf(h, n.id, 'personal') };
    nBersama = { pools: h.pools, userId: n.id, spaceId: await spaceIdOf(h, n.id, 'shared') };
    fPribadi = { pools: h.pools, userId: f.id, spaceId: await spaceIdOf(h, f.id, 'personal') };
    await linkDirect(n, N_PHONE);
    await linkDirect(f, F_PHONE);
  });

  async function safe(ctx: LedgerCtx) {
    return withUser(h.pools.app, ctx.userId, async (c) => {
      const { rows } = await c.query<{ operasional: number; total: number; per_day: number }>(
        'select operasional, total, per_day from api.safe_to_spend(p_space_id => $1)',
        [ctx.spaceId],
      );
      return rows[0];
    });
  }

  it('saldo: hanya dompet operasional aktif, total sama dengan operasional safe_to_spend', async () => {
    await wallet(nPribadi, 'operasional', 'BCA', 3_900_000);
    await wallet(nPribadi, 'operasional', 'CIMB', 1_150_000);
    await wallet(nPribadi, 'tabungan', 'Dana Darurat', 9_000_000);
    await wallet(nPribadi, 'kantor', 'Kas Kantor', 7_000_000);
    const dead = await wallet(nPribadi, 'operasional', 'Lama', 0);
    await archiveAccount(nPribadi, dead);

    const r = rig();
    await handleInbound(r.deps, msg('saldo'));

    expect(r.sent).toHaveLength(1);
    const text = strip(r.sent[0]?.text ?? '');
    expect(r.sent[0]?.to).toBe(N_PHONE);
    expect(text).toContain('Saldo operasional Pribadi, ');
    expect(text).toContain('BCA: Rp 3.900.000');
    expect(text).toContain('CIMB: Rp 1.150.000');
    expect(text).toContain('Total: Rp 5.050.000');
    expect(text).toContain('Tabungan dan dompet lain ada di app.');
    for (const hidden of ['Dana Darurat', 'Kas Kantor', 'Lama']) expect(text).not.toContain(hidden);
    expect((await safe(nPribadi))?.operasional).toBe(5_050_000);
  });

  it('lebih dari 12 dompet: 12 baris, sisanya dihitung, total tetap seluruhnya (dijumlah SQL)', async () => {
    for (let i = 0; i < 14; i += 1) {
      await wallet(nPribadi, 'operasional', `Dompet ${String(i).padStart(2, '0')}`, 100_000);
    }
    const r = rig();
    await handleInbound(r.deps, msg('saldo'));
    const text = strip(r.sent[0]?.text ?? '');
    expect(text.split('\n').filter((l) => l.startsWith('Dompet '))).toHaveLength(12);
    expect(text).toContain('…dan 2 dompet lain');
    expect(text).toContain(`Total: ${strip(formatRupiah(1_400_000))}`);
  });

  it('saldo mengikuti entri: pengeluaran mengurangi, batal mengembalikan', async () => {
    await wallet(nPribadi, 'operasional', 'BCA', 1_000_000);
    const r = rig();
    await handleInbound(r.deps, msg('25rb makan siang'));
    await handleInbound(r.deps, msg('saldo?'));
    expect(strip(r.sent[1]?.text ?? '')).toContain('BCA: Rp 975.000');
    await handleInbound(r.deps, msg('batal'));
    await handleInbound(r.deps, msg('saldo'));
    expect(strip(r.sent[3]?.text ?? '')).toContain('BCA: Rp 1.000.000');
  });

  it('saldo dan aman tidak menghalangi batal atas catatan sebelumnya', async () => {
    await wallet(nPribadi, 'operasional', 'BCA', 1_000_000);
    const r = rig();
    await handleInbound(r.deps, msg('25rb makan siang'));
    await handleInbound(r.deps, msg('saldo'));
    await handleInbound(r.deps, msg('aman'));
    await handleInbound(r.deps, msg('batal'));
    expect(r.sent[3]?.text).toContain('↩️ Dibatalkan');
    expect((await entries())[0]?.voided_at).not.toBeNull();
  });

  it('aman: angka sama dengan api.safe_to_spend (sumber Beranda), tanpa rumus baru', async () => {
    await wallet(nPribadi, 'operasional', 'BCA', 5_200_000);
    const r = rig();
    await handleInbound(r.deps, msg('aman'));
    const s = await safe(nPribadi);
    const text = strip(r.sent[0]?.text ?? '');
    expect(text.startsWith(`Aman dipakai Pribadi: ${strip(formatRupiah(s?.total ?? 0))}`)).toBe(
      true,
    );
    expect(text).toContain(`Saldo operasional: ${strip(formatRupiah(s?.operasional ?? 0))}`);
    // Tanpa tagihan dan anggaran wajib: baris rinciannya tidak ada.
    expect(text).not.toContain('Tagihan s.d.');
    expect(text).not.toContain('Sisa anggaran wajib');
  });

  it('aman: ada tagihan → baris rincian tampil; tagihan melebihi saldo → Lewat batas (angka minus, tanpa per hari)', async () => {
    await wallet(nPribadi, 'operasional', 'BCA', 100_000);
    const cat = await h.admin.query<{ id: string }>(
      `select id from app.categories where space_id = $1 and type = 'expense' limit 1`,
      [nPribadi.spaceId],
    );
    const today = todayWIB();
    const day = Math.min(Number(today.slice(8, 10)), 28);
    await createBill(nPribadi, {
      clientId: randomUUID(),
      name: 'Kontrakan',
      amount: 900_000,
      categoryId: cat.rows[0]?.id ?? '',
      dayOfMonth: day,
      startsOn: today,
    });
    const r = rig();
    await handleInbound(r.deps, msg('aman'));
    const text = strip(r.sent[0]?.text ?? '');
    const s = await safe(nPribadi);
    expect(text).toContain('Tagihan s.d. ');
    expect(text).toContain('Sisa anggaran wajib: Rp 0');
    if ((s?.total ?? 0) < 0) {
      expect(text).toContain(
        'Lewat batas: pengeluaran wajib periode ini melebihi saldo operasional.',
      );
      expect(text).not.toContain('Sekitar');
      expect(text).toContain('Aman dipakai Pribadi: \u2212Rp ');
    } else {
      // Tanggal jatuh tempo di bulan depan (hari ini > 28): tagihan belum dihitung periode ini.
      expect(text).toContain('Sekitar ');
    }
  });

  it('b saldo / saldo bersama / b aman / aman bersama membaca ruang Bersama, bukan Pribadi', async () => {
    await wallet(nPribadi, 'operasional', 'RahasiaN', 111_000);
    await wallet(nBersama, 'operasional', 'Kas Rumah', 2_000_000);
    const r = rig();
    for (const t of ['b saldo', 'saldo bersama', 'b aman', 'aman bersama']) {
      await handleInbound(r.deps, msg(t));
    }
    expect(r.sent).toHaveLength(4);
    for (const s of r.sent) {
      expect(s.text).not.toContain('RahasiaN');
      expect(s.text).toContain('Bersama');
    }
    expect(strip(r.sent[0]?.text ?? '')).toContain('Kas Rumah: Rp 2.000.000');
    expect(strip(r.sent[2]?.text ?? '')).toContain('Aman dipakai Bersama: Rp 2.000.000');
  });

  it('privasi: data Pribadi tidak pernah keluar ke nomor pasangan, balasan hanya ke pengirim', async () => {
    await wallet(nPribadi, 'operasional', 'RahasiaN', 111_000);
    await wallet(fPribadi, 'operasional', 'RahasiaF', 222_000);
    await wallet(nBersama, 'operasional', 'Kas Rumah', 2_000_000);
    const r = rig();
    await handleInbound(
      r.deps,
      msg('saldo', { from: F_FROM, messageId: `true_${F_FROM}_${randomUUID()}` }),
    );
    await handleInbound(
      r.deps,
      msg('aman bersama', { from: F_FROM, messageId: `true_${F_FROM}_${randomUUID()}` }),
    );
    await handleInbound(r.deps, msg('saldo bersama'));
    const toF = r.sent.filter((s) => s.to === F_PHONE);
    const toN = r.sent.filter((s) => s.to === N_PHONE);
    expect(toF).toHaveLength(2);
    expect(toN).toHaveLength(1);
    expect(r.sent.every((s) => s.to === N_PHONE || s.to === F_PHONE)).toBe(true);
    for (const s of toF) expect(s.text).not.toContain('RahasiaN');
    expect(toF[0]?.text).toContain('RahasiaF');
    for (const s of toN) {
      expect(s.text).not.toContain('RahasiaF');
      expect(s.text).not.toContain('RahasiaN');
    }
  });

  it('"25rb saldo gopay" tetap pengeluaran Rp 25.000, bukan perintah', async () => {
    await wallet(nPribadi, 'operasional', 'BCA', 1_000_000);
    const r = rig();
    await handleInbound(r.deps, msg('25rb saldo gopay'));
    const rows = await entries();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: 'expense', amount: 25_000, description: 'saldo gopay' });
    expect(r.sent[0]?.text).toContain('✅');
  });

  it('tanpa dompet operasional: petunjuk, bukan angka nol', async () => {
    await wallet(nPribadi, 'tabungan', 'Hanya Tabungan', 1_000_000);
    const r = rig();
    await handleInbound(r.deps, msg('saldo'));
    await handleInbound(r.deps, msg('aman'));
    expect(r.sent.map((s) => s.text)).toEqual([
      '❌ Belum ada dompet operasional di ruang Pribadi. Buka app dulu.',
      '❌ Belum ada dompet operasional di ruang Pribadi. Buka app dulu.',
    ]);
  });

  it('nomor belum terhubung: petunjuk menghubungkan, tanpa data', async () => {
    await wallet(nPribadi, 'operasional', 'BCA', 1_000_000);
    const r = rig();
    await handleInbound(
      r.deps,
      msg('saldo', { from: ASING_FROM, messageId: `true_${ASING_FROM}_x1` }),
    );
    expect(r.sent).toEqual([{ to: ASING_PHONE, text: REPLY.unlinked }]);
  });

  it('webhook terkirim ulang: dijawab sekali dan tidak memakan jatah tanya', async () => {
    await wallet(nPribadi, 'operasional', 'BCA', 1_000_000);
    const r = rig();
    const m = msg('saldo');
    await handleInbound(r.deps, m);
    await handleInbound(r.deps, m);
    expect(r.sent).toHaveLength(1);
    for (let i = 0; i < 19; i += 1) await handleInbound(r.deps, msg('saldo'));
    // 1 + 19 = 20 dijawab; duplikat tidak dihitung, jadi tidak ada yang terbatasi.
    expect(r.sent).toHaveLength(20);
    expect(r.sent.every((s) => s.text.includes('Saldo operasional'))).toBe(true);
  });

  it('batas tanya: 20 per jam per nomor; ke-21 ditolak; pulih sesudah satu jam; nomor lain tidak ikut', async () => {
    await wallet(nPribadi, 'operasional', 'BCA', 1_000_000);
    await wallet(fPribadi, 'operasional', 'BCA-F', 1_000_000);
    const r = rig();
    for (let i = 0; i < 20; i += 1) {
      await handleInbound(r.deps, msg(i % 2 === 0 ? 'saldo' : 'aman'));
      // Batas laju per menit (30) tidak ikut menahan: maju 1 menit tiap 10 pesan.
      if (i % 10 === 9) r.clock.advance(61_000);
    }
    expect(r.sent).toHaveLength(20);
    await handleInbound(r.deps, msg('saldo'));
    expect(r.sent).toHaveLength(21);
    expect(r.sent[20]?.text).toBe('⚠️ Terlalu sering bertanya. Coba lagi dalam satu jam.');
    expect(r.log).toHaveBeenCalledWith('query_limited');
    // Catat tidak terkena batas tanya.
    await handleInbound(r.deps, msg('10rb kopi'));
    expect(r.sent[21]?.text).toContain('✅');
    // Nomor lain tetap bisa bertanya.
    await handleInbound(
      r.deps,
      msg('saldo', { from: F_FROM, messageId: `true_${F_FROM}_${randomUUID()}` }),
    );
    expect(strip(r.sent[22]?.text ?? '')).toContain('BCA-F');
    r.clock.advance(HOUR + 1000);
    await handleInbound(r.deps, msg('saldo'));
    expect(r.sent[23]?.text).toContain('Saldo operasional');
  });

  it('DB tidak terjangkau: balasan ⚠️ tanpa angka, klaim ditutup rejected, tidak melempar', async () => {
    await wallet(nPribadi, 'operasional', 'BCA', 1_000_000);
    const pools = failingPools(/account_balances/, 3);
    try {
      const r = rig({ pools });
      const m = msg('saldo');
      await expect(handleInbound(r.deps, m)).resolves.toBeUndefined();
      expect(r.sent.map((s) => s.text)).toEqual([
        '⚠️ Belum bisa mengambil angka. Coba lagi sebentar lagi.',
      ]);
      expect((await messageRow(m.messageId))?.status).toBe('rejected');
    } finally {
      await pools.end();
    }
  });

  it('log tidak memuat teks perintah, nama dompet, atau nominal', async () => {
    await wallet(nPribadi, 'operasional', 'RahasiaN', 123_456);
    const r = rig();
    await handleInbound(r.deps, msg('saldo'));
    await handleInbound(r.deps, msg('aman bersama'));
    const logged = JSON.stringify(r.log.mock.calls);
    for (const bad of ['saldo', 'aman', 'RahasiaN', '123456', '123.456']) {
      expect(logged).not.toContain(bad);
    }
  });
});

describe('handleInbound: stop (pengingat, Postgres sungguhan)', () => {
  let n: Persona;
  let f: Persona;
  let nPribadi: LedgerCtx;

  beforeEach(async () => {
    await resetLedger(h);
    const personas = await seedPersonas(h, { farida: 'bergabung' });
    n = personas.n;
    f = must(personas.f);
    nPribadi = { pools: h.pools, userId: n.id, spaceId: await spaceIdOf(h, n.id, 'personal') };
    await wallet(nPribadi);
    await linkDirect(n, N_PHONE);
    await linkDirect(f, F_PHONE);
  });

  async function prefs(p: Persona): Promise<{ bills: boolean; nudge: boolean; amounts: boolean }> {
    return withUser(h.pools.app, p.id, async (c) => {
      const { rows } = await c.query<{ b: boolean; n: boolean; a: boolean }>(
        'select bills_enabled as b, nudge_enabled as n, show_amounts as a from api.get_wa_reminder_prefs()',
      );
      return {
        bills: rows[0]?.b ?? false,
        nudge: rows[0]?.n ?? false,
        amounts: rows[0]?.a ?? true,
      };
    });
  }
  async function turnOn(p: Persona): Promise<void> {
    await withUser(h.pools.app, p.id, (c) =>
      c.query('select api.update_wa_reminder_prefs(true, true, false)'),
    );
  }
  async function enqueue(p: Persona): Promise<void> {
    await h.admin.query(
      `insert into app.wa_outbox (user_id, kind, for_date, send_after, expires_at, status)
       values ($1, 'bills', current_date, now() - interval '1 minute', now() + interval '2 hours', 'queued')`,
      [p.id],
    );
  }
  const STOP_REPLY =
    'Pengingat dimatikan. Catat, saldo, dan aman tetap jalan.\nNyalakan lagi di app: Menu > WhatsApp.';

  it.each(['stop', 'STOP', 'Stop', '  stop  '])(
    '%j mematikan semua pengingat orang itu, nominal tidak berubah, balasan persis',
    async (text) => {
      await turnOn(n);
      await turnOn(f);
      const r = rig();
      await handleInbound(r.deps, msg(text));
      expect(await prefs(n)).toEqual({ bills: false, nudge: false, amounts: false });
      // Pasangan tidak terpengaruh.
      expect((await prefs(f)).bills).toBe(true);
      expect(r.sent).toEqual([{ to: N_PHONE, text: STOP_REPLY }]);
    },
  );

  it('baris antrean yang belum terkirim ikut dibatalkan; baris orang lain tetap', async () => {
    await turnOn(n);
    await turnOn(f);
    await enqueue(n);
    await enqueue(f);
    const r = rig();
    await handleInbound(r.deps, msg('stop'));
    const { rows } = await h.admin.query<{
      user_id: string;
      status: string;
      last_code: string | null;
    }>('select user_id, status, last_code from app.wa_outbox order by user_id');
    const mine = rows.find((x) => x.user_id === n.id);
    const theirs = rows.find((x) => x.user_id === f.id);
    expect(mine).toMatchObject({ status: 'skipped', last_code: 'disabled' });
    expect(theirs?.status).toBe('queued');
  });

  it('stop saat pengingat sudah mati tetap dijawab sama', async () => {
    const r = rig();
    await handleInbound(r.deps, msg('stop'));
    await handleInbound(r.deps, msg('stop'));
    expect(r.sent.map((s) => s.text)).toEqual([STOP_REPLY, STOP_REPLY]);
  });

  it('stop tidak terkena batas 20 tanya per jam milik saldo dan aman', async () => {
    const r = rig();
    for (let i = 0; i < 25; i += 1) await handleInbound(r.deps, msg('stop'));
    expect(r.sent).toHaveLength(25);
    expect(r.sent.every((s) => s.text === STOP_REPLY)).toBe(true);
    // Jatah tanya tidak termakan: saldo masih dijawab angka, bukan "Terlalu sering".
    await handleInbound(r.deps, msg('saldo'));
    expect(r.sent[25]?.text).not.toContain('Terlalu sering');
  });

  it('kiriman ulang webhook yang sama (duplikat) tidak dijawab dua kali', async () => {
    const r = rig();
    const m = msg('stop');
    await handleInbound(r.deps, m);
    await handleInbound(r.deps, m);
    expect(r.sent).toHaveLength(1);
  });

  it('nomor belum terhubung: mendapat petunjuk menghubungkan, tidak ada yang berubah', async () => {
    const r = rig();
    await handleInbound(r.deps, msg('stop', { from: ASING_FROM }));
    expect(r.sent).toHaveLength(1);
    expect(r.sent[0]).toEqual({ to: ASING_PHONE, text: REPLY.unlinked });
    const { rows } = await h.admin.query('select 1 from app.wa_reminder_prefs');
    expect(rows).toHaveLength(0);
  });

  it('catatan yang memuat kata stop tetap menjadi pengeluaran dan tidak mematikan pengingat', async () => {
    await turnOn(n);
    const r = rig();
    await handleInbound(r.deps, msg('25rb stop kontak'));
    expect((await prefs(n)).bills).toBe(true);
    const { rows } = await h.admin.query<{ description: string | null }>(
      `select description from app.entries where kind = 'expense'`,
    );
    expect(rows.map((x) => x.description)).toEqual(['stop kontak']);
  });

  it('isolasi: sakelar dan status kirim orang lain tidak terbaca atau terubah', async () => {
    await turnOn(f);
    await enqueue(f);
    // N tidak melihat baris antrean F.
    const seen = await withUser(h.pools.app, n.id, (c) => c.query('select 1 from app.wa_outbox'));
    expect(seen.rows).toHaveLength(0);
    // N memanggil update: hanya miliknya yang berubah.
    await withUser(h.pools.app, n.id, (c) =>
      c.query('select api.update_wa_reminder_prefs(false, false, false)'),
    );
    expect((await prefs(f)).bills).toBe(true);
    const { rows } = await h.admin.query<{ status: string }>(
      'select status from app.wa_outbox where user_id = $1',
      [f.id],
    );
    expect(rows[0]?.status).toBe('queued');
  });
});
