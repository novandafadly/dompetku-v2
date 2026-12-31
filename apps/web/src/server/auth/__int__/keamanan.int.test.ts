import type { AuthenticationResponseJSON } from '@simplewebauthn/browser';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { recoveryQueue } from '../hash-queue';
import { throttleKey } from '../throttle';
import { removeFactors } from '../factors';
import { recoveryKey } from '../service';
import {
  Browser,
  OWNER,
  PASSWORD,
  bootstrapOwner,
  createHarness,
  linkFromLastMail,
  reset,
  totp,
  userId,
} from './harness';

/**
 * Keamanan masuk (CY-01, CY-04, CY-05): batas passkey gagal, antrean kode pemulihan, dan
 * pengelolaan faktor di Pengaturan.
 */

const h = createHarness();
afterAll(() => h.close());
beforeEach(async () => {
  await reset(h);
});

const BOGUS: AuthenticationResponseJSON = {
  id: 'AAAA',
  rawId: 'AAAA',
  type: 'public-key',
  clientExtensionResults: {},
  response: { clientDataJSON: 'AAAA', authenticatorData: 'AAAA', signature: 'AAAA' },
};

async function auditCount(event: string): Promise<number> {
  const r = await h.admin.query<{ n: string }>(
    'select count(*)::text as n from audit.events where event = $1',
    [event],
  );
  return Number(r.rows[0]?.n ?? 0);
}

async function failures(key: Buffer): Promise<number | null> {
  const r = await h.admin.query<{ failures: number }>(
    'select failures from auth.login_throttle where key = $1',
    [key],
  );
  return r.rows[0]?.failures ?? null;
}

describe('CY-04: passkey gagal dibatasi', () => {
  it('5 gagal dari satu IP = jeda; permintaan sesudahnya ditolak tanpa audit baru', async () => {
    const b = new Browser('198.51.100.40');
    for (let i = 0; i < 4; i++)
      expect((await h.service.passkeySignIn(b.headers(), BOGUS)).result.kind).toBe('failed');
    // Gagal ke-5 memasang jeda 1 menit dan langsung memberi tahu jedanya.
    expect((await h.service.passkeySignIn(b.headers(), BOGUS)).result.kind).toBe('throttled');
    expect(await auditCount('login_failed')).toBe(5);
    // Ditolak: tidak diverifikasi, tidak menulis audit, hitungan tidak naik.
    const key = throttleKey('passkey-gagal', 'ip', '198.51.100.40');
    const before = await failures(key);
    for (let i = 0; i < 3; i++)
      expect((await h.service.passkeySignIn(b.headers(), BOGUS)).result.kind).toBe('throttled');
    expect(await auditCount('login_failed')).toBe(5);
    expect(await failures(key)).toBe(before);
  });

  it('IP lain tidak ikut terkena jeda', async () => {
    const a = new Browser('198.51.100.41');
    for (let i = 0; i < 5; i++) await h.service.passkeySignIn(a.headers(), BOGUS);
    expect((await h.service.passkeySignIn(a.headers(), BOGUS)).result.kind).toBe('throttled');
    const other = new Browser('198.51.100.42');
    expect((await h.service.passkeySignIn(other.headers(), BOGUS)).result.kind).toBe('failed');
  });

  it('jenis batas sendiri: permintaan opsi (rl-passkey) tidak menghabiskan jatah gagal', async () => {
    const b = new Browser('198.51.100.43');
    for (let i = 0; i < 31; i++) await h.service.passkeyAuthenticationOptions(b.headers());
    expect(await h.service.passkeyAuthenticationOptions(b.headers())).toBeNull();
    const key = throttleKey('passkey-gagal', 'ip', '198.51.100.43');
    expect(await failures(key)).toBeNull();
    expect((await h.service.passkeySignIn(b.headers(), BOGUS)).result.kind).toBe('failed');
    expect(await failures(key)).toBe(1);
  });

  it('memeriksa jeda dan meminta opsi tidak menambah hitungan gagal', async () => {
    const b = new Browser('198.51.100.45');
    await h.service.passkeySignIn(b.headers(), BOGUS);
    const key = throttleKey('passkey-gagal', 'ip', '198.51.100.45');
    expect(await failures(key)).toBe(1);
    await h.service.passkeyAuthenticationOptions(b.headers());
    expect(await failures(key)).toBe(1);
  });
});

describe('CY-05: kode pemulihan lewat antrean', () => {
  /** Tahan slot antrean sampai dilepas; mengembalikan pelepas dan janji tiap pekerjaan. */
  function occupy(n: number): { release: () => void; jobs: Promise<void>[] } {
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const jobs = Array.from({ length: n }, () => recoveryQueue.run(() => gate));
    return { release, jobs };
  }

  it('antrean penuh: dijawab sibuk, tanpa audit gagal dan hitungan percobaan dikembalikan', async () => {
    const { codes } = await bootstrapOwner(h);
    // 2 berjalan + 8 menunggu = penuh.
    const { release, jobs } = occupy(10);
    const lost = new Browser('192.0.2.50');
    const key = throttleKey('recovery', 'akun', OWNER);
    const audit = await auditCount('login_failed');
    const r = await h.service.recoverySignIn(lost.headers(), OWNER, codes[0] ?? '');
    expect(r.result.kind).toBe('busy');
    expect(r.setCookie).toBeNull();
    expect(await auditCount('login_failed')).toBe(audit);
    expect(await failures(key)).toBe(0);
    const used = await h.admin.query('select 1 from auth.recovery_codes where used_at is not null');
    expect(used.rows).toHaveLength(0);
    release();
    await Promise.all(jobs);
    // Sesudah antrean lega, kode yang sama berfungsi: jalur ini tidak tertutup selamanya.
    const again = await h.service.recoverySignIn(lost.headers(), OWNER, codes[0] ?? '');
    expect(again.result.kind).toBe('ok');
  });

  it('percobaan yang menunggu giliran dilayani sesudah slot lepas (bukan ditolak)', async () => {
    const { codes } = await bootstrapOwner(h);
    const { release, jobs } = occupy(2);
    const lost = new Browser('192.0.2.51');
    const pending = h.service.recoverySignIn(lost.headers(), OWNER, codes[1] ?? '');
    await new Promise((r) => setTimeout(r, 100));
    expect(recoveryQueue.pending).toBe(1);
    release();
    await Promise.all(jobs);
    expect((await pending).result.kind).toBe('ok');
  });

  it('kode salah tetap dihitung gagal; kode lama (hash yang sama) tetap diterima', async () => {
    const { codes } = await bootstrapOwner(h);
    const bad = await h.service.recoverySignIn(
      new Browser('192.0.2.52').headers(),
      OWNER,
      'AAAAA-AAAAA',
    );
    expect(bad.result.kind).toBe('invalid');
    expect(await failures(throttleKey('recovery', 'akun', OWNER))).toBe(1);
    const ok = await h.service.recoverySignIn(
      new Browser('192.0.2.53').headers(),
      OWNER,
      codes[2] ?? '',
    );
    expect(ok.result.kind).toBe('ok');
  });
});

// ===== CY-01: HP hilang =====

let seq = 0;
async function addPasskey(uid: string, name = 'Passkey'): Promise<string> {
  seq += 1;
  const r = await h.admin.query<{ id: string }>(
    `insert into auth.passkey (name, "publicKey", "userId", "credentialID", counter, "deviceType", "backedUp", "createdAt")
     values ($1, 'pk', $2, $3, 0, 'singleDevice', false, now()) returning id::text as id`,
    [name, uid, `cred-${String(seq)}-${String(Date.now())}`],
  );
  return r.rows[0]?.id ?? '';
}

/** Sesi dibuat `minutes` menit yang lalu: konfirmasi ulang diperlukan bila lebih dari 10. */
async function age(uid: string, minutes: number): Promise<void> {
  await h.admin.query(
    `update auth.session set "createdAt" = now() - make_interval(mins => $2) where "userId" = $1`,
    [uid, minutes],
  );
}

async function counts(uid: string): Promise<{ passkeys: number; totp: boolean }> {
  const r = await h.admin.query<{ p: string; t: boolean }>(
    `select (select count(*) from auth.passkey where "userId" = $1)::text as p,
            exists (select 1 from auth."twoFactor" where "userId" = $1) as t`,
    [uid],
  );
  return { passkeys: Number(r.rows[0]?.p ?? 0), totp: r.rows[0]?.t === true };
}

async function mails(): Promise<string[]> {
  await new Promise((r) => setTimeout(r, 30));
  return h.mailer.sent.map((m) => m.subject);
}

describe('CY-01: kelola cara masuk di Pengaturan', () => {
  it('ringkasan menampilkan passkey, autentikator, sisa kode pemulihan, dan kesegaran sesi', async () => {
    const { browser } = await bootstrapOwner(h);
    const uid = await userId(h, OWNER);
    await addPasskey(uid, 'HP lama');
    const o = await h.service.securityOverview(browser.headers());
    expect(o?.passkeys.map((p) => p.name)).toEqual(['HP lama']);
    expect(o?.hasTotp).toBe(true);
    expect(o?.recoveryRemaining).toBe(10);
    expect(o?.fresh).toBe(true);
    await age(uid, 20);
    expect((await h.service.securityOverview(browser.headers()))?.fresh).toBe(false);
  });

  it('perubahan butuh konfirmasi ulang < 10 menit; kode TOTP benar menyegarkan, salah ditolak dan dihitung', async () => {
    const { browser, secret } = await bootstrapOwner(h);
    const uid = await userId(h, OWNER);
    const pk = await addPasskey(uid);
    await age(uid, 20);
    expect((await h.service.removePasskey(browser.headers(), pk)).kind).toBe('reauth');
    expect((await counts(uid)).passkeys).toBe(1);
    expect((await h.service.reauthTotp(browser.headers(), '000000')).kind).toBe('invalid');
    expect((await h.service.removePasskey(browser.headers(), pk)).kind).toBe('reauth');
    expect((await h.service.reauthTotp(browser.headers(), totp(secret))).kind).toBe('ok');
    expect((await h.service.removePasskey(browser.headers(), pk)).kind).toBe('ok');
    expect((await counts(uid)).passkeys).toBe(0);
  });

  it('konfirmasi ulang TOTP dibatasi: 5 kode salah = jeda', async () => {
    const { browser, secret } = await bootstrapOwner(h);
    const uid = await userId(h, OWNER);
    await age(uid, 20);
    for (let i = 0; i < 4; i++)
      expect((await h.service.reauthTotp(browser.headers(), '000000')).kind).toBe('invalid');
    expect((await h.service.reauthTotp(browser.headers(), '000000')).kind).toBe('throttled');
    expect((await h.service.reauthTotp(browser.headers(), totp(secret))).kind).toBe('throttled');
  });

  it('hapus passkey: audit factor_removed tanpa data pribadi dan email menyebut apa yang dihapus', async () => {
    const { browser } = await bootstrapOwner(h);
    const uid = await userId(h, OWNER);
    const pk = await addPasskey(uid);
    h.mailer.sent.length = 0;
    expect((await h.service.removePasskey(browser.headers(), pk)).kind).toBe('ok');
    const ev = await h.admin.query<{ meta: Record<string, string> }>(
      "select meta from audit.events where event = 'factor_removed'",
    );
    expect(ev.rows.map((r) => r.meta)).toEqual([{ method: 'passkey' }]);
    expect(await mails()).toEqual(['Passkey dihapus dari akun Sakuvo']);
  });

  it('hapus autentikator ditolak bila itu faktor kuat terakhir; diizinkan bila ada passkey', async () => {
    const { browser } = await bootstrapOwner(h);
    const uid = await userId(h, OWNER);
    expect((await h.service.removeAuthenticator(browser.headers())).kind).toBe('last_factor');
    expect((await counts(uid)).totp).toBe(true);
    const pk = await addPasskey(uid);
    expect((await h.service.removeAuthenticator(browser.headers())).kind).toBe('ok');
    expect((await counts(uid)).totp).toBe(false);
    // Sekarang passkey adalah satu-satunya faktor.
    expect((await h.service.removePasskey(browser.headers(), pk)).kind).toBe('last_factor');
  });

  it('passkey terakhir tidak bisa dihapus', async () => {
    await bootstrapOwner(h);
    const uid = await userId(h, OWNER);
    const pk = await addPasskey(uid);
    await h.admin.query(`delete from auth."twoFactor" where "userId" = $1`, [uid]);
    await h.admin.query(`update auth."user" set "twoFactorEnabled" = false where id = $1`, [uid]);
    const r = await removeFactors(h.pools.auth, uid, { passkeyIds: [pk], totp: false });
    expect(r.kind).toBe('last_factor');
    expect((await counts(uid)).passkeys).toBe(1);
  });

  it('balapan: dua penghapusan bersamaan tidak pernah menyisakan akun tanpa faktor', async () => {
    await bootstrapOwner(h);
    const uid = await userId(h, OWNER);
    await h.admin.query(`delete from auth."twoFactor" where "userId" = $1`, [uid]);
    await h.admin.query(`update auth."user" set "twoFactorEnabled" = false where id = $1`, [uid]);
    for (let round = 0; round < 12; round++) {
      await h.admin.query('delete from auth.passkey where "userId" = $1', [uid]);
      const a = await addPasskey(uid);
      const b = await addPasskey(uid);
      const results = await Promise.all([
        removeFactors(h.pools.auth, uid, { passkeyIds: [a], totp: false }),
        removeFactors(h.pools.auth, uid, { passkeyIds: [b], totp: false }),
      ]);
      expect(results.map((r) => r.kind).sort()).toEqual(['last_factor', 'ok']);
      expect((await counts(uid)).passkeys).toBe(1);
    }
  });

  it('balapan: hapus passkey dan autentikator terakhir bersamaan lewat service', async () => {
    const { browser } = await bootstrapOwner(h);
    const uid = await userId(h, OWNER);
    const pk = await addPasskey(uid);
    const results = await Promise.all([
      h.service.removePasskey(browser.headers(), pk),
      h.service.removeAuthenticator(browser.headers()),
    ]);
    expect(results.map((r) => r.kind).sort()).toEqual(['last_factor', 'ok']);
    const c = await counts(uid);
    expect(c.passkeys + (c.totp ? 1 : 0)).toBe(1);
  });

  it('buat ulang kode pemulihan: yang lama hangus, kode baru berlaku, audit dan email', async () => {
    const { browser, codes } = await bootstrapOwner(h);
    const uid = await userId(h, OWNER);
    await age(uid, 20);
    expect((await h.service.regenerateRecoveryCodes(browser.headers())).kind).toBe('reauth');
    await age(uid, 1);
    h.mailer.sent.length = 0;
    const before = await auditCount('recovery_codes_regenerated');
    const r = await h.service.regenerateRecoveryCodes(browser.headers());
    expect(r.kind).toBe('ok');
    const fresh = r.kind === 'ok' ? r.codes : [];
    expect(fresh).toHaveLength(10);
    expect(fresh.filter((c) => codes.includes(c))).toEqual([]);
    expect(
      (await h.service.recoverySignIn(new Browser('192.0.2.60').headers(), OWNER, codes[0] ?? ''))
        .result.kind,
    ).toBe('invalid');
    expect(
      (await h.service.recoverySignIn(new Browser('192.0.2.61').headers(), OWNER, fresh[0] ?? ''))
        .result.kind,
    ).toBe('ok');
    expect(await auditCount('recovery_codes_regenerated')).toBe(before + 1);
    expect(await mails()).toContain('Kode pemulihan Sakuvo dibuat ulang');
  });

  it('keluar dari perangkat lain: sesi lain hilang, sesi ini tetap, audit dan email', async () => {
    const { browser, secret } = await bootstrapOwner(h);
    const other = new Browser('192.0.2.62');
    other.absorb((await h.service.signInPassword(other.headers(), OWNER, PASSWORD)).setCookie);
    other.absorb((await h.service.verifyTotpSignIn(other.headers(), totp(secret))).setCookie);
    expect((await h.service.session(other.headers())).state?.access.kind).toBe('full');
    h.mailer.sent.length = 0;
    expect((await h.service.signOutOtherDevices(browser.headers())).kind).toBe('ok');
    expect((await h.service.session(other.headers())).state).toBeNull();
    expect((await h.service.session(browser.headers())).state?.access.kind).toBe('full');
    expect(await auditCount('session_revoked')).toBe(1);
    expect(await mails()).toContain('Semua perangkat lain dikeluarkan dari akun Sakuvo');
  });

  it('tambah passkey: butuh sesi segar; pendaftaran palsu ditolak tanpa audit', async () => {
    const { browser, secret } = await bootstrapOwner(h);
    const uid = await userId(h, OWNER);
    await age(uid, 20);
    expect((await h.service.addPasskeyOptions(browser.headers())).kind).toBe('reauth');
    expect((await h.service.reauthTotp(browser.headers(), totp(secret))).kind).toBe('ok');
    const opts = await h.service.addPasskeyOptions(browser.headers());
    expect(opts.kind).toBe('ok');
    const bad = await h.service.addPasskey(browser.headers(), {
      id: 'AAAA',
      rawId: 'AAAA',
      type: 'public-key',
      clientExtensionResults: {},
      response: { clientDataJSON: 'AAAA', attestationObject: 'AAAA' },
    });
    expect(bad.kind).toBe('failed');
    expect(await auditCount('factor_added')).toBe(1); // hanya TOTP dari bootstrap
  });

  it('sesi kata sandi saja atau sedang mengamankan tidak boleh mengubah faktor', async () => {
    await bootstrapOwner(h);
    const uid = await userId(h, OWNER);
    const pk = await addPasskey(uid);
    const weak = new Browser('192.0.2.63');
    weak.absorb((await h.service.signInPassword(weak.headers(), OWNER, PASSWORD)).setCookie);
    expect((await h.service.removePasskey(weak.headers(), pk)).kind).toBe('denied');
    expect((await h.service.removeAuthenticator(weak.headers())).kind).toBe('denied');
    expect((await counts(uid)).passkeys).toBe(1);
  });
});

describe('CY-01: sesudah pulih dengan kode pemulihan', () => {
  /** Akun yang hanya punya passkey (autentikator dilepas), lalu masuk dengan kode pemulihan. */
  async function recovered() {
    const { codes } = await bootstrapOwner(h);
    const uid = await userId(h, OWNER);
    await h.admin.query(`delete from auth."twoFactor" where "userId" = $1`, [uid]);
    await h.admin.query(`update auth."user" set "twoFactorEnabled" = false where id = $1`, [uid]);
    const oldPasskey = await addPasskey(uid, 'HP hilang');
    const lost = new Browser('192.0.2.70');
    const r = await h.service.recoverySignIn(lost.headers(), OWNER, codes[0] ?? '');
    expect(r.result.kind).toBe('ok');
    lost.absorb(r.setCookie);
    return { uid, lost, oldPasskey, codes };
  }

  it('pulih lewat autentikator baru: tetap hanya boleh /amankan sampai kode pemulihan baru dibuat; kode lama hangus', async () => {
    const { uid, lost, codes } = await recovered();
    const begin = await h.service.totpBegin(lost.headers(), PASSWORD);
    if (begin.kind !== 'ok') throw new Error('totp');
    const confirm = await h.service.totpConfirm(lost.headers(), totp(begin.secret));
    expect(confirm.result.kind).toBe('ok');
    lost.absorb(confirm.setCookie);
    const state = (await h.service.session(lost.headers())).state;
    expect(state?.amr).toBe('password+totp');
    // Sebelum perbaikan sesi ini langsung 'full' (ke Beranda tanpa kode baru).
    expect(state?.access.kind).toBe('securing');
    expect((await h.service.finishSecuring(lost.headers())).result.kind).toBe('no_recovery_codes');
    const fresh = await h.service.createRecoveryCodes(lost.headers());
    const done = await h.service.finishSecuring(lost.headers());
    expect(done.result.kind).toBe('ok');
    lost.absorb(done.setCookie);
    expect((await h.service.session(lost.headers())).state?.access.kind).toBe('full');
    // Kode lama hangus; hanya kode baru yang ada.
    const rows = await h.admin.query<{ n: string }>(
      'select count(*)::text as n from auth.recovery_codes where user_id = $1 and used_at is null',
      [uid],
    );
    expect(rows.rows[0]?.n).toBe('10');
    expect(
      (await h.service.recoverySignIn(new Browser('192.0.2.71').headers(), OWNER, codes[1] ?? ''))
        .result.kind,
    ).toBe('invalid');
    expect(
      (await h.service.recoverySignIn(new Browser('192.0.2.72').headers(), OWNER, fresh[0] ?? ''))
        .result.kind,
    ).toBe('ok');
  });

  it('masuk biasa sesudah pulih yang belum selesai diarahkan ke /amankan, bukan Beranda', async () => {
    const { uid, lost } = await recovered();
    const begin = await h.service.totpBegin(lost.headers(), PASSWORD);
    if (begin.kind !== 'ok') throw new Error('totp');
    await h.service.totpConfirm(lost.headers(), totp(begin.secret));
    // Penanda masih ada (kode baru belum dibuat): masuk dengan kata sandi + TOTP ke /amankan.
    const b = new Browser('192.0.2.73');
    b.absorb((await h.service.signInPassword(b.headers(), OWNER, PASSWORD)).setCookie);
    const t = await h.service.verifyTotpSignIn(b.headers(), totp(begin.secret));
    expect(t.result.kind === 'ok' ? t.result.next : null).toBe('amankan');
    expect(
      (
        await h.admin.query('select 1 from auth.verification where identifier = $1', [
          recoveryKey(uid),
        ])
      ).rowCount,
    ).toBe(1);
  });

  it('tawaran hapus cara masuk lama: hanya yang lama; faktor baru tidak masuk daftar dan tidak bisa dihapus', async () => {
    const { uid, lost, oldPasskey } = await recovered();
    // Belum ada faktor baru: tidak ada tawaran.
    const before = (await h.service.session(lost.headers())).state;
    if (!before) throw new Error('sesi');
    expect(await h.service.recoveryCleanupList(before)).toBeNull();
    const begin = await h.service.totpBegin(lost.headers(), PASSWORD);
    if (begin.kind !== 'ok') throw new Error('totp');
    lost.absorb((await h.service.totpConfirm(lost.headers(), totp(begin.secret))).setCookie);
    const state = (await h.service.session(lost.headers())).state;
    if (!state) throw new Error('sesi');
    const list = await h.service.recoveryCleanupList(state);
    expect(list?.passkeys.map((p) => p.id)).toEqual([oldPasskey]);
    expect(list?.totp).toBe(false); // autentikator baru, bukan yang lama
    // Faktor baru tidak bisa dihapus lewat jalur ini.
    expect((await h.service.removeOldFactors(lost.headers(), [], true)).kind).toBe('not_found');
    expect((await h.service.removeOldFactors(lost.headers(), ['bukan-uuid'], false)).kind).toBe(
      'not_found',
    );
    expect((await counts(uid)).totp).toBe(true);
    // Yang lama dihapus atas pilihan orangnya; audit dan email.
    h.mailer.sent.length = 0;
    expect((await h.service.removeOldFactors(lost.headers(), [oldPasskey], false)).kind).toBe('ok');
    expect(await counts(uid)).toMatchObject({ passkeys: 0, totp: true });
    expect(await auditCount('factor_removed')).toBe(1);
    expect(await mails()).toEqual(['Passkey dihapus dari akun Sakuvo']);
  });

  it('tanpa penanda pulih (sesi biasa), jalur pembersihan menolak', async () => {
    const { browser } = await bootstrapOwner(h);
    const uid = await userId(h, OWNER);
    const pk = await addPasskey(uid);
    expect((await h.service.removeOldFactors(browser.headers(), [pk], false)).kind).toBe('denied');
    expect((await counts(uid)).passkeys).toBe(1);
  });

  it('email pemulihan tetap terkirim dan tidak ada tautan ke faktor', async () => {
    await recovered();
    expect(h.mailer.sent.at(-1)?.subject).toMatch(/pemulihan/);
    expect(() => linkFromLastMail(h, 'token')).toThrow();
  });
});

// ===== Pasang autentikator dari Pengaturan =====

describe('pasang autentikator dari Pengaturan', () => {
  /** Akun yang hanya punya passkey (autentikator bootstrap dilepas). */
  async function passkeyOnly() {
    const boot = await bootstrapOwner(h);
    const uid = await userId(h, OWNER);
    const other = new Browser('192.0.2.80');
    other.absorb((await h.service.signInPassword(other.headers(), OWNER, PASSWORD)).setCookie);
    other.absorb((await h.service.verifyTotpSignIn(other.headers(), totp(boot.secret))).setCookie);
    await h.admin.query(`delete from auth."twoFactor" where "userId" = $1`, [uid]);
    await h.admin.query(`update auth."user" set "twoFactorEnabled" = false where id = $1`, [uid]);
    const pk = await addPasskey(uid);
    return { browser: boot.browser, uid, other, pk };
  }

  const secretOf = (uri: string): string => new URL(uri).searchParams.get('secret') ?? '';

  it('ditolak tanpa sesi segar (mulai dan konfirmasi)', async () => {
    const { browser, uid } = await passkeyOnly();
    await age(uid, 20);
    expect((await h.service.totpBeginSettings(browser.headers(), PASSWORD)).kind).toBe('reauth');
    expect((await h.service.totpConfirmSettings(browser.headers(), '123456')).result.kind).toBe(
      'reauth',
    );
    expect((await counts(uid)).totp).toBe(false);
  });

  it('ditolak untuk sesi kata sandi saja', async () => {
    const { uid } = await passkeyOnly();
    const weak = new Browser('192.0.2.81');
    weak.absorb((await h.service.signInPassword(weak.headers(), OWNER, PASSWORD)).setCookie);
    expect((await h.service.totpBeginSettings(weak.headers(), PASSWORD)).kind).toBe('denied');
    expect((await h.service.totpConfirmSettings(weak.headers(), '123456')).result.kind).toBe(
      'denied',
    );
    expect((await counts(uid)).totp).toBe(false);
  });

  it('kata sandi salah ditolak dan dihitung', async () => {
    const { browser } = await passkeyOnly();
    expect((await h.service.totpBeginSettings(browser.headers(), 'salah-salah-salah')).kind).toBe(
      'wrong_password',
    );
  });

  it('kode salah dihitung dan dijeda sesudah 5 kali', async () => {
    const { browser } = await passkeyOnly();
    expect((await h.service.totpBeginSettings(browser.headers(), PASSWORD)).kind).toBe('ok');
    for (let i = 0; i < 4; i++)
      expect((await h.service.totpConfirmSettings(browser.headers(), '000000')).result.kind).toBe(
        'invalid',
      );
    expect((await h.service.totpConfirmSettings(browser.headers(), '000000')).result.kind).toBe(
      'throttled',
    );
    expect((await h.service.securityOverview(browser.headers()))?.hasTotp).toBe(false);
  });

  it('pemasangan ditinggal di tengah jalan: bukan faktor, tidak mengunci, bisa diulang', async () => {
    const { browser, uid, pk } = await passkeyOnly();
    const first = await h.service.totpBeginSettings(browser.headers(), PASSWORD);
    if (first.kind !== 'ok') throw new Error('begin');
    // Belum diverifikasi: tidak dihitung sebagai faktor kuat.
    const mid = await h.service.securityOverview(browser.headers());
    expect(mid?.hasTotp).toBe(false);
    expect((await h.service.removePasskey(browser.headers(), pk)).kind).toBe('last_factor');
    // Mulai lagi: rahasia baru menggantikan yang lama; kode dari rahasia lama tidak berlaku.
    const second = await h.service.totpBeginSettings(browser.headers(), PASSWORD);
    if (second.kind !== 'ok') throw new Error('begin2');
    expect(secretOf(second.uri)).not.toBe(secretOf(first.uri));
    expect(
      (await h.service.totpConfirmSettings(browser.headers(), totp(secretOf(first.uri)))).result
        .kind,
    ).toBe('invalid');
    const done = await h.service.totpConfirmSettings(browser.headers(), totp(secretOf(second.uri)));
    expect(done.result.kind).toBe('ok');
    browser.absorb(done.setCookie);
    expect((await counts(uid)).totp).toBe(true);
  });

  it('sesudah berhasil: sesi tetap masuk, audit dan email ada, sesi lain tidak dicabut, masuk dengan kode jalan', async () => {
    const { browser, other, uid } = await passkeyOnly();
    h.mailer.sent.length = 0;
    const before = await auditCount('factor_added');
    const begin = await h.service.totpBeginSettings(browser.headers(), PASSWORD);
    if (begin.kind !== 'ok') throw new Error('begin');
    const secret = secretOf(begin.uri);
    const done = await h.service.totpConfirmSettings(browser.headers(), totp(secret));
    expect(done.result.kind).toBe('ok');
    expect(done.setCookie).not.toBeNull();
    browser.absorb(done.setCookie);
    const state = (await h.service.session(browser.headers())).state;
    expect(state?.access.kind).toBe('full');
    expect(state?.hasTotp).toBe(true);
    expect(await auditCount('factor_added')).toBe(before + 1);
    expect(await mails()).toContain('Aplikasi autentikator ditambahkan ke akun Sakuvo');
    // Sama dengan tambah passkey: sesi lain tidak dicabut.
    expect((await h.service.session(other.headers())).state?.access.kind).toBe('full');
    // Masuk berikutnya dengan kata sandi + kode dari autentikator baru.
    const again = new Browser('192.0.2.82');
    again.absorb((await h.service.signInPassword(again.headers(), OWNER, PASSWORD)).setCookie);
    const verified = await h.service.verifyTotpSignIn(again.headers(), totp(secret));
    expect(verified.result.kind).toBe('ok');
    expect((await counts(uid)).totp).toBe(true);
  });

  it('akun yang sudah punya autentikator tidak diganti', async () => {
    const { browser } = await bootstrapOwner(h);
    expect((await h.service.totpBeginSettings(browser.headers(), PASSWORD)).kind).toBe('already');
  });
});
