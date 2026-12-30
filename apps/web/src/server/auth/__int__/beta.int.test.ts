import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  Browser,
  OWNER,
  PARTNER,
  PASSWORD,
  bootstrapOwner,
  createHarness,
  linkFromLastMail,
  reset,
  secureWithTotp,
  userId,
} from './harness';

/**
 * Undangan beta (PR 4 #131): pengelola mengundang, orang yang diundang membuat akun dan rumah tangganya
 * sendiri, lalu mengundang satu pasangan. Pendaftaran bawaan `undangan` di harness; cap dinaikkan per tes.
 */

const h = createHarness();
afterAll(() => h.close());
beforeEach(() => reset(h));

const GUEST = 'tamu@example.test';

async function admin(): Promise<{ id: string; browser: Browser }> {
  const { browser } = await bootstrapOwner(h);
  const id = await userId(h, OWNER);
  expect(await h.service.adminSetCap(id, 20)).toBe('ok');
  return { id, browser };
}

async function inviteGuest(adminId: string, email = GUEST, seats: 1 | 2 = 2): Promise<string> {
  const r = await h.service.adminCreateBeta(new Headers(), adminId, email, seats);
  expect(r).toEqual({ kind: 'sent', email });
  return linkFromLastMail(h, 't');
}

describe('layar pengelola', () => {
  it('hanya pengelola: akun lain mendapat null/false di setiap metode', async () => {
    const a = await admin();
    const token = await inviteGuest(a.id);
    const guest = new Browser('198.51.100.20');
    expect((await h.service.signUpBeta(guest.headers(), token, 'Tamu', PASSWORD)).result.kind).toBe(
      'ok',
    );
    const gid = await userId(h, GUEST);
    expect(await h.service.adminOverview(gid)).toBeNull();
    expect(await h.service.adminListInvites(gid)).toEqual([]);
    expect(await h.service.adminCreateBeta(new Headers(), gid, 'x@example.test', 1)).toEqual({
      kind: 'not_found',
    });
    expect(await h.service.adminSetMode(gid, 'tutup')).toBe(false);
    expect(await h.service.adminSetCap(gid, 99)).toBe('not_found');
    const { rows } = await h.admin.query<{ value: string }>(
      "select value from app.settings where key='signup_mode'",
    );
    expect(rows[0]?.value).toBe('undangan');
  });

  it('ringkasan tempat: terpakai, dipesan, tersisa', async () => {
    const a = await admin();
    expect(await h.service.adminOverview(a.id)).toMatchObject({
      mode: 'undangan',
      maxAccounts: 20,
      used: 1,
      reserved: 1, // rumah tangga pemilik menyisakan satu tempat untuk pasangannya
      available: 18,
    });
    await inviteGuest(a.id, GUEST, 2);
    expect(await h.service.adminOverview(a.id)).toMatchObject({ reserved: 3, available: 16 });
    const [row] = await h.service.adminListInvites(a.id);
    expect(row).toMatchObject({ email: GUEST, seats: 2, status: 'open' });
  });
});

describe('tautan undangan beta: satu tampilan untuk semua kegagalan', () => {
  it('token salah, kedaluwarsa, dicabut, dan terpakai sama-sama null', async () => {
    const a = await admin();
    const token = await inviteGuest(a.id);
    expect(await h.service.peekBeta(token)).toMatchObject({ email: GUEST, seats: 2 });
    const unknown = await h.service.peekBeta('bukan-token-yang-pernah-ada-0123456789abcdef');
    expect(unknown).toBeNull();
    expect(await h.service.peekBeta('')).toBeNull();

    // dicabut
    const [row] = await h.service.adminListInvites(a.id);
    if (!row) throw new Error('undangan tidak ada');
    expect(await h.service.adminRevokeBeta(a.id, row.id)).toBe(true);
    expect(await h.service.peekBeta(token)).toEqual(unknown);
    const guest = new Browser('198.51.100.21');
    expect((await h.service.signUpBeta(guest.headers(), token, 'Tamu', PASSWORD)).result.kind).toBe(
      'invite_invalid',
    );

    // kedaluwarsa
    const second = await inviteGuest(a.id, 'lain@example.test', 1);
    await h.admin.query(
      `update app.signup_grants set created_at = now() - interval '8 days', expires_at = now() - interval '1 day'
        where email = 'lain@example.test'`,
    );
    expect(await h.service.peekBeta(second)).toEqual(unknown);
  });

  it('email yang sudah terdaftar dan yang belum: pengelola diberi tahu, tamu tidak', async () => {
    const a = await admin();
    // Pengelola tahu (alat internal); undangan ke email terdaftar tidak dibuat.
    expect(await h.service.adminCreateBeta(new Headers(), a.id, OWNER, 1)).toEqual({
      kind: 'email_registered',
    });
    expect(await h.service.adminCreateBeta(new Headers(), a.id, 'bukan-email', 1)).toEqual({
      kind: 'invalid_email',
    });
    // Sisi tamu: tautan apa pun yang tidak sah memberi hasil sama persis.
    expect(await h.service.peekBeta('a'.repeat(43))).toBeNull();
    expect(await h.service.peekBeta('b'.repeat(43))).toBeNull();
  });
});

describe('alur penuh: undangan, akun, rumah tangga, pasangan', () => {
  it('tamu membuat akun dan rumah tangga Berdua, lalu pasangan bergabung', async () => {
    const a = await admin();
    const token = await inviteGuest(a.id, GUEST, 2);
    // Membuka tautan tidak mengubah data.
    const before = await h.admin.query('select count(*)::int as n from auth."user"');
    await h.service.peekBeta(token);
    expect((await h.admin.query('select count(*)::int as n from auth."user"')).rows).toEqual(
      before.rows,
    );

    const guest = new Browser('198.51.100.22');
    const up = await h.service.signUpBeta(guest.headers(), token, 'Tamu', PASSWORD);
    expect(up.result.kind).toBe('ok');
    guest.absorb(up.setCookie);
    const gid = await userId(h, GUEST);
    expect(await h.service.pendingBeta(gid)).toMatchObject({ email: GUEST, seats: 2 });

    // Faktor + kode pemulihan, lalu selesai dengan pilihan rumah tangga.
    const begin = await h.service.totpBegin(guest.headers(), PASSWORD);
    if (begin.kind !== 'ok') throw new Error('totp');
    const { totp } = await import('./harness');
    const confirm = await h.service.totpConfirm(guest.headers(), totp(begin.secret));
    guest.absorb(confirm.setCookie);
    await h.service.createRecoveryCodes(guest.headers());
    const done = await h.service.finishSecuring(guest.headers(), { payday: 25, seats: 2 });
    expect(done.result.kind).toBe('ok');
    guest.absorb(done.setCookie);

    expect(await h.service.household(gid)).toEqual({ role: 'owner', members: 1 });
    const { rows } = await h.admin.query<{ payday_rule: number | null }>(
      `select s.payday_rule from app.spaces s where s.owner_user_id = $1 and s.kind = 'personal'`,
      [gid],
    );
    expect(rows[0]?.payday_rule).toBe(25);
    // Token habis: tidak bisa dipakai lagi.
    expect(await h.service.peekBeta(token)).toBeNull();
    expect((await h.service.adminListInvites(a.id))[0]?.status).toBe('used');

    // Tamu mengundang satu pasangan; kursi sudah dipesan, bukan dihitung dua kali.
    const state = (await h.service.session(guest.headers())).state;
    if (!state) throw new Error('sesi');
    const sent = await h.service.createInvitation(guest.headers(), gid, 'Tamu', PARTNER);
    expect(sent.kind).toBe('sent');
    const partnerToken = linkFromLastMail(h, 't');
    const p = new Browser('198.51.100.23');
    const pr = await h.service.signUpInvitee(p.headers(), partnerToken, 'Pasangan', PASSWORD);
    expect(pr.result.kind).toBe('ok');
    p.absorb(pr.setCookie);
    await secureWithTotp(h, p);
    expect(await h.service.household(gid)).toEqual({ role: 'owner', members: 2 });
    expect(await h.service.adminOverview(a.id)).toMatchObject({ used: 3, reserved: 1 });
  });

  it('Sendiri tidak memesan tempat pasangan', async () => {
    const a = await admin();
    await inviteGuest(a.id, GUEST, 1);
    expect(await h.service.adminOverview(a.id)).toMatchObject({ reserved: 2 });
  });

  it('pendaftaran ditutup: tamu ditolak dan token tidak habis', async () => {
    const a = await admin();
    const token = await inviteGuest(a.id);
    expect(await h.service.adminSetMode(a.id, 'tutup')).toBe(true);
    const guest = new Browser('198.51.100.24');
    expect((await h.service.signUpBeta(guest.headers(), token, 'Tamu', PASSWORD)).result.kind).toBe(
      'closed',
    );
    expect(
      (await h.admin.query('select 1 from auth."user" where email = $1', [GUEST])).rows,
    ).toEqual([]);
    expect(await h.service.adminSetMode(a.id, 'undangan')).toBe(true);
    expect(await h.service.peekBeta(token)).toMatchObject({ email: GUEST });
    expect((await h.service.signUpBeta(guest.headers(), token, 'Tamu', PASSWORD)).result.kind).toBe(
      'ok',
    );
  });

  it('akun beta setengah jadi hanya bisa terikat ke tautan dengan email yang sama', async () => {
    const a = await admin();
    const token = await inviteGuest(a.id);
    const other = await inviteGuest(a.id, 'lain@example.test', 1);
    const guest = new Browser('198.51.100.25');
    const up = await h.service.signUpBeta(guest.headers(), token, 'Tamu', PASSWORD);
    guest.absorb(up.setCookie);
    expect(await h.service.resumeBeta(guest.headers(), other)).toBe('not_allowed');
    expect(await h.service.resumeBeta(guest.headers(), token)).toBe('ok');
  });
});

describe('batas kirim undangan (CY-08)', () => {
  it('kirim ulang ke penerima yang sama dibatasi 3 per 24 jam', async () => {
    const a = await admin();
    await inviteGuest(a.id); // 1
    // Kirim ulang memutar tautan dan id undangan, jadi id dibaca ulang tiap kali.
    const openId = async () => {
      const row = (await h.service.adminListInvites(a.id)).find((x) => x.status === 'open');
      if (!row) throw new Error('undangan terbuka tidak ada');
      return row.id;
    };
    expect(await h.service.adminResendBeta(a.id, await openId())).toMatchObject({ kind: 'sent' }); // 2
    expect(await h.service.adminResendBeta(a.id, await openId())).toMatchObject({ kind: 'sent' }); // 3
    const sentBefore = h.mailer.sent.length;
    expect(await h.service.adminResendBeta(a.id, await openId())).toEqual({
      kind: 'rate_limited',
    });
    expect(h.mailer.sent).toHaveLength(sentBefore);
  });

  it('satu pengirim dibatasi 10 undangan per jam ke penerima berbeda', async () => {
    const a = await admin();
    for (let i = 0; i < 9; i++) {
      // pengelola sudah memakai 1 hit saat membuat undangan pertama di sini
      expect(
        (await h.service.adminCreateBeta(new Headers(), a.id, `t${String(i)}@example.test`, 1))
          .kind,
      ).toBe('sent');
    }
    expect((await h.service.adminCreateBeta(new Headers(), a.id, 't9@example.test', 1)).kind).toBe(
      'sent',
    );
    expect((await h.service.adminCreateBeta(new Headers(), a.id, 't10@example.test', 1)).kind).toBe(
      'rate_limited',
    );
  });

  it('undangan pasangan ikut dibatasi per penerima, termasuk kirim ulang', async () => {
    const { browser } = await bootstrapOwner(h);
    const oid = await userId(h, OWNER);
    const first = await h.service.createInvitation(browser.headers(), oid, 'Novanda', PARTNER);
    expect(first.kind).toBe('sent');
    const pendingId = async () => {
      const row = (await h.service.listInvitations(oid)).find((x) => x.status === 'pending');
      if (!row) throw new Error('undangan tidak ada');
      return row.id;
    };
    for (let i = 0; i < 2; i++) {
      const r = await h.service.resendInvitation(
        browser.headers(),
        oid,
        'Novanda',
        await pendingId(),
        PARTNER,
      );
      expect(r.kind).toBe('sent');
    }
    const limited = await h.service.resendInvitation(
      browser.headers(),
      oid,
      'Novanda',
      await pendingId(),
      PARTNER,
    );
    expect(limited.kind).toBe('rate_limited');
  });
});
