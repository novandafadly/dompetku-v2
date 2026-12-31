import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  Browser,
  OWNER,
  PASSWORD,
  bootstrapOwner,
  createHarness,
  linkFromLastMail,
  reset,
  userId,
} from './harness';

/**
 * Layar "Pilih pendaftar" (PR 6 #131, migrasi 0176): daftar tunggu beta menjadi undangan beta source
 * 'waitlist'. Tempat dibaca DB dari daftar tunggu; tiap orang berdiri sendiri; batas tempat dan satu
 * undangan terbuka per alamat tahan balapan.
 */

let failMail = false;
const h = createHarness({
  send: () => (failMail ? Promise.reject(new Error('smtp mati')) : Promise.resolve()),
});
afterAll(() => h.close());
beforeEach(async () => {
  failMail = false;
  await reset(h);
});

async function admin(cap = 20): Promise<string> {
  await bootstrapOwner(h);
  const id = await userId(h, OWNER);
  expect(await h.service.adminSetCap(id, cap)).toBe('ok');
  return id;
}

async function waitlist(rows: [email: string, seats: 1 | 2, ageHours?: number][]): Promise<void> {
  for (const [email, seats, age = 1] of rows) {
    await h.admin.query(
      `insert into beta.waitlist(email, source, seats, consented_at, confirmed_at, consent_version)
       values ($1, 'sakuvo', $2, now() - make_interval(hours => $3 + 1), now() - make_interval(hours => $3), 'v1')`,
      [email, seats, age],
    );
  }
}

async function grants(): Promise<{ email: string; seats: number; source: string }[]> {
  const r = await h.admin.query<{ email: string; seats: number; source: string }>(
    'select email, seats, source from app.signup_grants where used_at is null and revoked_at is null order by email',
  );
  return r.rows;
}

describe('hanya pengelola', () => {
  it('akun biasa: daftar dan kirim = null, tanpa efek samping', async () => {
    const a = await admin();
    await waitlist([['a@example.test', 1]]);
    expect((await h.service.adminCreateBeta(new Headers(), a, 'tamu@example.test', 1)).kind).toBe(
      'sent',
    );
    const guest = new Browser('198.51.100.20');
    const token = linkFromLastMail(h, 't');
    expect((await h.service.signUpBeta(guest.headers(), token, 'Tamu', PASSWORD)).result.kind).toBe(
      'ok',
    );
    const gid = await userId(h, 'tamu@example.test');
    h.mailer.sent.length = 0;
    expect(await h.service.adminWaitlist(gid)).toBeNull();
    expect(await h.service.adminInviteWaitlist(gid, ['a@example.test'])).toBeNull();
    expect(h.mailer.sent).toHaveLength(0);
    expect((await grants()).map((g) => g.email)).toEqual(['tamu@example.test']);
  });
});

describe('daftar dan pengiriman', () => {
  it('daftar paling lama dulu dengan status; tempat diambil dari daftar tunggu', async () => {
    const a = await admin();
    await waitlist([
      ['baru@example.test', 1, 1],
      ['lama@example.test', 2, 30],
      [OWNER, 1, 50],
    ]);
    const list = await h.service.adminWaitlist(a);
    expect(list?.rows.map((r) => [r.email, r.seats, r.status])).toEqual([
      [OWNER, 1, 'registered'],
      ['lama@example.test', 2, 'ready'],
      ['baru@example.test', 1, 'ready'],
    ]);
    expect(list?.free).toBe(18);

    h.mailer.sent.length = 0;
    const out = await h.service.adminInviteWaitlist(a, ['lama@example.test', 'baru@example.test']);
    expect(out?.map((r) => r.outcome)).toEqual(['sent', 'sent']);
    expect(await grants()).toEqual([
      { email: 'baru@example.test', seats: 1, source: 'waitlist' },
      { email: 'lama@example.test', seats: 2, source: 'waitlist' },
    ]);
    expect(h.mailer.sent).toHaveLength(2);
    expect((await h.service.adminWaitlist(a))?.free).toBe(15);
    const after = await h.service.adminWaitlist(a);
    expect(after?.rows.filter((r) => r.status === 'invited').map((r) => r.email)).toEqual([
      'lama@example.test',
      'baru@example.test',
    ]);
    // Baris daftar tunggu tetap ada sampai orangnya punya akun.
    const left = await h.admin.query<{ n: string }>('select count(*) as n from beta.waitlist');
    expect(left.rows[0]?.n).toBe('3');
  });

  it('kegagalan satu orang tidak membatalkan yang lain; hasil per orang', async () => {
    const a = await admin(4); // akun pemilik 1 + pasangan dipesan 1 = 2 terpakai, 2 tempat tersisa
    await waitlist([
      ['satu@example.test', 1],
      ['dua@example.test', 2],
      ['tiga@example.test', 1],
    ]);
    const out = await h.service.adminInviteWaitlist(a, [
      'satu@example.test',
      'dua@example.test',
      'tiga@example.test',
      'tiada@example.test',
    ]);
    expect(out?.map((r) => [r.email, r.outcome])).toEqual([
      ['satu@example.test', 'sent'],
      ['dua@example.test', 'user_limit'],
      ['tiga@example.test', 'sent'],
      ['tiada@example.test', 'not_on_waitlist'],
    ]);
    expect((await grants()).map((g) => g.email)).toEqual([
      'satu@example.test',
      'tiga@example.test',
    ]);
    expect((await h.service.adminOverview(a))?.available).toBe(0);
  });

  it('email gagal: undangan tetap ada dan tempat terpesan; kirim ulang memakai id dan menjaga source', async () => {
    const a = await admin();
    await waitlist([['gagal@example.test', 2]]);
    failMail = true;
    const out = await h.service.adminInviteWaitlist(a, ['gagal@example.test']);
    expect(out).toHaveLength(1);
    expect(out?.[0]).toMatchObject({ email: 'gagal@example.test', outcome: 'email_failed' });
    const id = out?.[0]?.inviteId;
    expect(id).toBeTruthy();
    expect((await h.service.adminOverview(a))?.reserved).toBe(3);

    failMail = false;
    expect(await h.service.adminResendBeta(a, id ?? '')).toEqual({
      kind: 'sent',
      email: 'gagal@example.test',
    });
    expect(await grants()).toEqual([{ email: 'gagal@example.test', seats: 2, source: 'waitlist' }]);
  });

  it('alamat yang sudah punya undangan terbuka tidak diundang ganda', async () => {
    const a = await admin();
    await waitlist([['ganda@example.test', 1]]);
    expect((await h.service.adminInviteWaitlist(a, ['ganda@example.test']))?.[0]?.outcome).toBe(
      'sent',
    );
    expect((await h.service.adminInviteWaitlist(a, ['ganda@example.test']))?.[0]?.outcome).toBe(
      'invite_open',
    );
    expect(await grants()).toHaveLength(1);
  });

  it('gelombang 1: 15 undangan sekali kirim semuanya terkirim, tanpa memakan jatah 10 per jam undangan lain', async () => {
    const a = await admin(60);
    const emails = Array.from({ length: 15 }, (_, i) => `g${String(i)}@example.test`);
    await waitlist(emails.map((e, i): [string, 1 | 2, number] => [e, 1, 40 - i]));
    const out = await h.service.adminInviteWaitlist(a, emails);
    expect(out?.filter((r) => r.outcome === 'sent')).toHaveLength(15);
    expect(await grants()).toHaveLength(15);
    // Jalur undangan beta biasa memakai hitungan sendiri: masih utuh.
    expect((await h.service.adminCreateBeta(new Headers(), a, 'biasa@example.test', 1)).kind).toBe(
      'sent',
    );
  });

  it('batas jalur daftar tunggu tetap ada: 30 per jam, sisanya belum terkirim dan tanpa undangan', async () => {
    const a = await admin(80);
    const emails = Array.from({ length: 32 }, (_, i) => `p${String(i)}@example.test`);
    await waitlist(emails.map((e, i): [string, 1 | 2, number] => [e, 1, 60 - i]));
    const first = await h.service.adminInviteWaitlist(a, emails.slice(0, 20));
    const second = await h.service.adminInviteWaitlist(a, emails.slice(20));
    const out = [...(first ?? []), ...(second ?? [])];
    expect(out.filter((r) => r.outcome === 'sent')).toHaveLength(30);
    expect(out.filter((r) => r.outcome === 'rate_limited').map((r) => r.email)).toEqual([
      'p30@example.test',
      'p31@example.test',
    ]);
    expect(await grants()).toHaveLength(30);
  });

  it('pengiriman bersamaan tidak melewati batas tempat dan tidak menggandakan undangan', async () => {
    const a = await admin(5); // 2 terpakai, 3 tersisa
    await waitlist(['a', 'b', 'c', 'd', 'e'].map((n): [string, 1 | 2] => [`${n}@example.test`, 1]));
    const runs = await Promise.all([
      h.service.adminInviteWaitlist(a, ['a@example.test', 'b@example.test', 'c@example.test']),
      h.service.adminInviteWaitlist(a, ['c@example.test', 'd@example.test', 'e@example.test']),
      h.service.adminInviteWaitlist(a, ['a@example.test', 'e@example.test']),
    ]);
    const all = runs.flatMap((r) => r ?? []);
    expect(all.filter((r) => r.outcome === 'sent')).toHaveLength(3);
    const open = await grants();
    expect(open).toHaveLength(3);
    expect(new Set(open.map((g) => g.email)).size).toBe(3);
    expect((await h.service.adminOverview(a))?.available).toBe(0);
    const total = await h.admin.query<{ n: string }>(
      `select (select count(*) from auth."user")::text || '/' ||
              (select coalesce(sum(seats), 0) from app.signup_grants where used_at is null and revoked_at is null)::text as n`,
    );
    expect(total.rows[0]?.n).toBe('1/3');
  });

  it('pengiriman menunggu kunci tempat yang sama dengan pendaftaran dan undangan lain', async () => {
    const a = await admin();
    await waitlist([['kunci@example.test', 1]]);
    const holder = await h.admin.connect();
    try {
      await holder.query('begin');
      await holder.query("select pg_advisory_xact_lock(hashtext('dompetku.user_cap'))");
      let done = false;
      const run = h.service.adminInviteWaitlist(a, ['kunci@example.test']).then((r) => {
        done = true;
        return r;
      });
      await new Promise((r) => setTimeout(r, 400));
      expect(done).toBe(false);
      await holder.query('commit');
      expect((await run)?.[0]?.outcome).toBe('sent');
    } finally {
      holder.release();
    }
  });

  it('audit mencatat pengiriman tanpa alamat email', async () => {
    const a = await admin();
    await waitlist([['rahasia@example.test', 1]]);
    await h.service.adminInviteWaitlist(a, ['rahasia@example.test']);
    const r = await h.admin.query<{ n: string; leak: string }>(
      `select count(*) filter (where meta ->> 'via' = 'waitlist')::text as n,
              count(*) filter (where meta::text like '%example.test%')::text as leak
         from audit.events where event = 'beta_invite_created'`,
    );
    expect(r.rows[0]).toEqual({ n: '1', leak: '0' });
  });
});
