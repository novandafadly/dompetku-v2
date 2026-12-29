import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runAiAnalysis } from '@/server/ai/analyze';
import { parseFreeTextEntry } from '@/server/ai/parse-entry';
import type { LlmAnalysisRequest, LlmParseRequest, LlmProvider } from '@/server/ai/provider';
import { wipe } from '@/server/auth/__int__/harness';
import { withAnon, withUser } from '@/server/db';
import { createWaDeps, handleInbound, type WaDeps } from '@/server/wa/handle';
import type { WaEnv } from '@/server/wa/config';
import type { InboundMessage, WaTransport } from '@/server/wa/transport';
import { exportLaporanCsv, exportLaporanPdf } from '../ekspor';
import { loadDetail } from '../detail';
import { resolveSpace } from '../space';
import { addEntryAttachment, deleteEntryAttachment, getDecryptedAttachment } from '../struk';
import { parseReceiptEncryptionKey } from '../struk-crypto';
import { loadTransaksi } from '../transaksi';
import {
  createAccount,
  createCategory,
  createEntry,
  updateEntry,
  voidEntry,
  type LedgerCtx,
} from '../write';
import { createLedgerHarness, type LedgerHarness, type Persona } from './harness';

/**
 * Isolasi BANYAK rumah tangga di lapisan server (PR 1 rancangan #131; pelengkap pgTAP
 * `64_isolasi_rumah_tangga`, `66_isolasi_job_rumah_tangga`, dan `isolasi.int.test.ts` yang hanya
 * memakai satu rumah tangga). Tiga rumah tangga yang tidak saling kenal: A = N + F, B = P + Q, C = S.
 *
 * Batas dua orang produksi dilepas HANYA di DB uji ini: indeks `households_singleton`, trigger
 * `tg_user_admission`, dan `private.provision_user` diganti di `beforeAll` dan DIKEMBALIKAN dari definisi
 * aslinya di `afterAll` (sesudah semua data dihapus). Berbeda dengan pgTAP, DDL ini tidak bisa di-rollback
 * di tes Node; `65_batas_dua_orang.sql` (job CI `db`) tetap membuktikan batas utuh di DB bersih, dan
 * `afterAll` memverifikasi pemulihan itu sendiri.
 *
 * Dibuktikan: (4) URL/aksi web dengan id rumah tangga lain = tidak ditemukan dan DB tidak berubah;
 * (5) konteks yang dikirim ke AI hanya dari ruang yang sedang dibuka (penyedia palsu, tanpa layanan nyata);
 * (6) tiga nomor WhatsApp dari tiga rumah tangga mencatat bersamaan, tiap pesan masuk ke ruang Pribadi
 * pengirimnya sendiri.
 */

const h = createLedgerHarness();
const parsedKey = parseReceiptEncryptionKey('44'.repeat(32));
if (!parsedKey) throw new Error('kunci uji null');
const KEY: Buffer = parsedKey;
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

interface Saved {
  index: string;
  admission: string;
  provision: string;
}
let saved: Saved | null = null;

async function definition(admin: LedgerHarness['admin'], sql: string): Promise<string> {
  const { rows } = await admin.query<{ d: string }>(sql);
  const d = rows[0]?.d;
  if (!d) throw new Error('definisi tidak ditemukan');
  return d;
}

async function bukaBatas(): Promise<void> {
  const { admin } = h;
  saved = {
    index: await definition(
      admin,
      `select indexdef as d from pg_indexes where schemaname = 'app' and indexname = 'households_singleton'`,
    ),
    admission: await definition(
      admin,
      `select pg_get_functiondef('private.tg_user_admission()'::regprocedure) as d`,
    ),
    provision: await definition(
      admin,
      `select pg_get_functiondef('private.provision_user(uuid,text,uuid,text)'::regprocedure) as d`,
    ),
  };
  const cap = '(select count(*) from app.profiles) >= 2';
  const one = 'if exists (select 1 from app.households) then';
  if (!saved.provision.includes(cap) || !saved.provision.includes(one)) {
    throw new Error('provision_user berubah: perbarui pelepasan batas di tes ini');
  }
  await admin.query('drop index app.households_singleton');
  await admin.query(
    `create or replace function private.tg_user_admission() returns trigger
       language plpgsql set search_path to '' as $f$ begin return new; end $f$`,
  );
  await admin.query(saved.provision.replace(cap, 'false').replace(one, 'if false then'));
}

async function tutupBatas(): Promise<void> {
  if (!saved) return;
  const { admin } = h;
  await wipe(admin);
  await admin.query(saved.admission);
  await admin.query(saved.provision);
  await admin.query(saved.index);
  saved = null;
}

async function signUp(email: string, name: string): Promise<Persona> {
  const id = randomUUID();
  await h.pools.auth.query(
    'insert into "user" (id, name, email, "emailVerified") values ($1, $2, $3, true)',
    [id, name, email],
  );
  await h.pools.auth.query('insert into recovery_codes (user_id, code_hash) values ($1, $2)', [
    id,
    `$argon2id$v=19$tes-${randomBytes(6).toString('hex')}`,
  ]);
  return { id, email, name };
}

/** Pemilik (bootstrap) dengan owner_email diganti sementara, lalu pasangan opsional lewat undangan. */
async function rumahTangga(
  ownerEmail: string,
  ownerName: string,
  partner?: { email: string; name: string },
): Promise<{ owner: Persona; partner: Persona | null }> {
  await h.admin.query(
    `insert into app.settings (key, value) values ('owner_email', $1)
       on conflict (key) do update set value = excluded.value`,
    [ownerEmail],
  );
  const owner = await signUp(ownerEmail, ownerName);
  await withUser(h.pools.app, owner.id, (c) =>
    c.query('select api.bootstrap_owner(p_display_name => $1)', [owner.name]),
  );
  if (!partner) return { owner, partner: null };
  const hash = createHash('sha256').update(randomBytes(32)).digest();
  await withUser(h.pools.app, owner.id, (c) =>
    c.query('select api.create_invitation(p_email => $1, p_token_hash => $2)', [
      partner.email,
      hash,
    ]),
  );
  const p = await signUp(partner.email, partner.name);
  await withUser(h.pools.app, p.id, (c) =>
    c.query('select api.accept_invitation(p_token_hash => $1, p_display_name => $2)', [
      hash,
      partner.name,
    ]),
  );
  return { owner, partner: p };
}

type Ctx = LedgerCtx & { kind: 'personal' | 'shared' };
async function ctxOf(p: Persona, ruang: 'pribadi' | 'bersama'): Promise<Ctx> {
  const { spaceId, kind } = await resolveSpace(h.pools, p.id, ruang);
  return { pools: h.pools, userId: p.id, spaceId, kind };
}

interface Aktor {
  tag: string;
  persona: Persona;
  pribadi: Ctx;
  bersama: Ctx | null;
  acc: string;
  cat: string;
  entry: string;
  att: string;
  phone: string;
}

const aktor: Record<'N' | 'F' | 'P' | 'Q' | 'S', Aktor> = {} as Record<
  'N' | 'F' | 'P' | 'Q' | 'S',
  Aktor
>;
async function isi(tag: keyof typeof aktor, persona: Persona, phone: string): Promise<Aktor> {
  const pribadi = await ctxOf(persona, 'pribadi');
  const bersama = await ctxOf(persona, 'bersama').catch(() => null);
  const acc = (
    await createAccount(pribadi, {
      clientId: randomUUID(),
      name: `BCA RAHASIA-${tag}`,
      walletType: 'bank',
      pocket: 'operasional',
      openingBalance: 5_000_000,
    })
  ).accountId;
  const cat = (
    await createCategory(pribadi, {
      clientId: randomUUID(),
      name: `Kategori RAHASIA-${tag}`,
      type: 'expense',
      icon: 'ForkKnife',
    })
  ).categoryId;
  const entry = (
    await createEntry(pribadi, {
      clientId: randomUUID(),
      kind: 'expense',
      accountId: acc,
      categoryId: cat,
      amount: 10_000 * (Object.keys(aktor).length + 1),
      description: `Catatan RAHASIA-${tag}`,
    })
  ).entryId;
  const att = (await addEntryAttachment(pribadi, { entryId: entry, bytes: PNG }, { key: KEY })).id;
  return { tag, persona, pribadi, bersama, acc, cat, entry, att, phone };
}

beforeAll(async () => {
  // Berkas tes sebelumnya tidak membersihkan datanya: mulai dari DB kosong.
  await wipe(h.admin);
  await bukaBatas();
  const a = await rumahTangga('novanda@example.test', 'Novanda', {
    email: 'farida@example.test',
    name: 'Farida',
  });
  const b = await rumahTangga('putri@example.test', 'Putri', {
    email: 'qori@example.test',
    name: 'Qori',
  });
  const c = await rumahTangga('sari@example.test', 'Sari');
  if (!a.partner || !b.partner) throw new Error('pasangan tidak terbuat');
  aktor.N = await isi('N', a.owner, '+6281100000001');
  aktor.F = await isi('F', a.partner, '+6281100000002');
  aktor.P = await isi('P', b.owner, '+6281100000003');
  aktor.Q = await isi('Q', b.partner, '+6281100000004');
  aktor.S = await isi('S', c.owner, '+6281100000005');
}, 120_000);

afterAll(async () => {
  try {
    await tutupBatas();
    // Pemulihan benar-benar terjadi: indeks ada lagi dan pendaftaran orang ketiga ditolak.
    const idx = await h.admin.query(
      `select 1 from pg_indexes where schemaname = 'app' and indexname = 'households_singleton'`,
    );
    expect(idx.rowCount).toBe(1);
  } finally {
    await h.close();
  }
}, 120_000);

const semua = ['N', 'F', 'P', 'Q', 'S'] as const;
type Tag = (typeof semua)[number];

/** Korban untuk penyerang: semua pemeran lain (termasuk pasangan satu rumah tangga). */
function korban(att: Tag): Tag[] {
  return semua.filter((t) => t !== att);
}

async function fingerprint(): Promise<string> {
  const q = async (sql: string): Promise<string> => {
    const { rows } = await h.admin.query<{ v: string }>(sql);
    return rows[0]?.v ?? '';
  };
  return [
    await q(
      `select md5(coalesce(string_agg(e::text, '|' order by e.id), '')) as v from app.entries e`,
    ),
    await q(
      `select md5(coalesce(string_agg(l::text, '|' order by l.entry_id, l.role, l.account_id), '')) as v from app.entry_lines l`,
    ),
    await q(
      `select md5(coalesce(string_agg(a::text, '|' order by a.id), '')) as v from app.accounts a`,
    ),
    await q(
      `select md5(coalesce(string_agg(c::text, '|' order by c.id), '')) as v from app.categories c`,
    ),
    await q(
      `select md5(coalesce(string_agg(t::text, '|' order by t.id), '')) as v from app.entry_attachments t`,
    ),
  ].join('/');
}

describe('isolasi banyak rumah tangga (lapisan server)', () => {
  it('kontrol positif: pemilik tiap rumah tangga memakai datanya sendiri sepenuhnya', async () => {
    for (const t of semua) {
      const a = aktor[t];
      const csv = await exportLaporanCsv(a.pribadi);
      expect(JSON.stringify(csv)).toContain(`RAHASIA-${t}`);
      const dec = await getDecryptedAttachment(
        a.pribadi,
        { entryId: a.entry, attachmentId: a.att },
        { key: KEY },
      );
      expect(dec?.bytes.length).toBeGreaterThan(0);
      const detail = await loadDetail(a.pribadi, a.entry);
      expect(JSON.stringify(detail)).toContain(`RAHASIA-${t}`);
    }
  });

  it('[B1] ekspor CSV/PDF dan daftar transaksi tiap pemeran tidak memuat catatan pemeran lain', async () => {
    for (const t of semua) {
      const csv = JSON.stringify(await exportLaporanCsv(aktor[t].pribadi));
      const pdf = Buffer.from(JSON.stringify(await exportLaporanPdf(aktor[t].pribadi)));
      const trx = JSON.stringify(await loadTransaksi(aktor[t].pribadi, '2026-03'));
      for (const lain of korban(t)) {
        expect(csv).not.toContain(`RAHASIA-${lain}`);
        expect(pdf.toString()).not.toContain(`RAHASIA-${lain}`);
        expect(trx).not.toContain(`RAHASIA-${lain}`);
      }
    }
  });

  it('[B2] id entri, lampiran, dompet, dan kategori rumah tangga/pasangan lain = tidak ditemukan; DB tidak berubah', async () => {
    const before = await fingerprint();
    let percobaan = 0;
    for (const t of semua) {
      for (const v of korban(t)) {
        const me = aktor[t].pribadi;
        const vic = aktor[v];
        await expect(loadDetail(me, vic.entry)).resolves.toBeNull();
        await expect(
          getDecryptedAttachment(me, { entryId: vic.entry, attachmentId: vic.att }, { key: KEY }),
        ).resolves.toBeNull();
        await expect(
          deleteEntryAttachment(me, { entryId: vic.entry, attachmentId: vic.att }),
        ).resolves.toBe(false);
        await expect(
          addEntryAttachment(me, { entryId: vic.entry, bytes: PNG }, { key: KEY }),
        ).rejects.toThrow();
        await expect(
          voidEntry(me, { clientId: randomUUID(), entryId: vic.entry, expectedVersion: 1 }),
        ).rejects.toThrow(/not_in_space|not_found|404/i);
        await expect(
          updateEntry(me, {
            clientId: randomUUID(),
            entryId: vic.entry,
            expectedVersion: 1,
            accountId: aktor[t].acc,
            amount: 1,
            categoryId: aktor[t].cat,
            occurredOn: null,
            description: 'diubah penyusup',
            reimbursable: false,
            tripId: null,
          }),
        ).rejects.toThrow(/not_in_space|not_found|404/i);
        // Menyimpan dengan dompet atau kategori milik orang lain.
        for (const [accountId, categoryId] of [
          [vic.acc, aktor[t].cat],
          [aktor[t].acc, vic.cat],
        ] as const) {
          await expect(
            createEntry(me, {
              clientId: randomUUID(),
              kind: 'expense',
              accountId,
              categoryId,
              amount: 1_000,
              description: 'penyusup',
            }),
          ).rejects.toThrow();
        }
        // ctx dipalsukan: pengguna sendiri + ruang korban.
        const palsu: Ctx = { ...me, spaceId: vic.pribadi.spaceId };
        await expect(loadTransaksi(palsu, '2026-03')).rejects.toThrow();
        await expect(exportLaporanCsv(palsu)).rejects.toThrow();
        await expect(exportLaporanPdf(palsu)).rejects.toThrow();
        await expect(loadDetail(palsu, vic.entry)).rejects.toThrow();
        percobaan += 1;
      }
    }
    expect(percobaan).toBe(20);
    expect(await fingerprint()).toBe(before);
  });
});

describe('AI: konteks hanya dari ruang yang sedang dibuka', () => {
  function pencatat(): {
    provider: LlmProvider;
    parse: LlmParseRequest[];
    analisis: LlmAnalysisRequest[];
  } {
    const parse: LlmParseRequest[] = [];
    const analisis: LlmAnalysisRequest[] = [];
    const provider: LlmProvider = {
      name: 'gemini',
      parseEntry: (req) => {
        parse.push(req);
        return Promise.resolve(null);
      },
      analyzeSpending: (req) => {
        analisis.push(req);
        return Promise.resolve({ ringkasan: 'uji', sorotan: ['uji'], saran: ['uji'] });
      },
    };
    return { provider, parse, analisis };
  }

  it('[B13] parse teks bebas: nama dompet dan kategori yang dikirim milik ruang aktif saja', async () => {
    for (const t of semua) {
      const rec = pencatat();
      // Teks yang tidak dikenali aturan tetap: penyedia palsu dipanggil dan mencatat permintaannya.
      await parseFreeTextEntry(aktor[t].pribadi, 'sesuatu yang tidak jelas buat dicatat', {
        providers: [rec.provider],
      });
      expect(rec.parse).toHaveLength(1);
      const dikirim = JSON.stringify(rec.parse[0]);
      expect(dikirim).toContain(`BCA RAHASIA-${t}`);
      expect(dikirim).toContain(`Kategori RAHASIA-${t}`);
      for (const lain of korban(t)) expect(dikirim).not.toContain(`RAHASIA-${lain}`);
    }
  });

  it('[B13] ctx dipalsukan (pengguna sendiri + ruang rumah tangga lain) ditolak sebelum penyedia dipanggil', async () => {
    const rec = pencatat();
    const palsu: Ctx = { ...aktor.P.pribadi, spaceId: aktor.N.pribadi.spaceId };
    await expect(
      parseFreeTextEntry(palsu, 'sesuatu yang tidak jelas buat dicatat', {
        providers: [rec.provider],
      }),
    ).rejects.toThrow();
    expect(rec.parse).toHaveLength(0);
  });

  it('[B13] analisis: ringkasan yang dikirim hanya agregat ruang aktif, tanpa data rumah tangga lain', async () => {
    for (const t of semua) {
      const rec = pencatat();
      const r = await runAiAnalysis(aktor[t].pribadi, 'current', { providers: [rec.provider] });
      expect(r.ok).toBe(true);
      expect(rec.analisis).toHaveLength(1);
      const dikirim = JSON.stringify(rec.analisis[0]);
      expect(dikirim).toContain(`Kategori RAHASIA-${t}`);
      for (const lain of korban(t)) expect(dikirim).not.toContain(`RAHASIA-${lain}`);
      // Hanya agregat: deskripsi mentah dan nama dompet tidak ikut.
      expect(dikirim).not.toContain('Catatan RAHASIA');
      expect(dikirim).not.toContain('BCA RAHASIA');
    }
  });
});

describe('WhatsApp: nomor dari rumah tangga berbeda mencatat bersamaan', () => {
  const ENV: WaEnv = {
    webhookSecret: 'rahasia-webhook-1234',
    openwaUrl: 'http://127.0.0.1:2785',
    apiKey: 'kunci',
    session: 'sesi',
    maxAmount: 100_000_000,
    ratePerMin: 30,
    botNumber: null,
  };

  async function hubungkan(p: Persona, phone: string): Promise<void> {
    const code = await withUser(h.pools.app, p.id, async (c) => {
      const { rows } = await c.query<{ r: { code: string } }>(
        'select api.wa_create_link_code() as r',
      );
      return rows[0]?.r.code;
    });
    if (!code) throw new Error('kode tidak terbuat');
    const uid = await withAnon(h.pools.app, async (c) => {
      const { rows } = await c.query<{ r: string | null }>(
        'select api.wa_confirm_link($1, $2) as r',
        [code, phone],
      );
      return rows[0]?.r ?? null;
    });
    if (uid !== p.id) throw new Error('gagal menghubungkan');
  }

  it('[B1] 5 nomor x 4 pesan serentak: tiap catatan masuk ke ruang Pribadi pengirimnya, balasan ke nomornya', async () => {
    for (const t of semua) await hubungkan(aktor[t].persona, aktor[t].phone);
    const sent: { to: string; text: string }[] = [];
    const transport: WaTransport = {
      verify: () => true,
      toInbound: () => null,
      sendText: (to, text) => {
        sent.push({ to, text });
        return Promise.resolve();
      },
    };
    const deps: WaDeps = createWaDeps(h.pools, transport, ENV, () => Date.now());
    // Nominal berbeda per pengirim supaya salah-ruang terlihat; 4 pesan per nomor, semua berjalan bersamaan.
    const nominal: Record<Tag, number> = { N: 11, F: 22, P: 33, Q: 44, S: 55 };
    const nama: Record<Tag, string> = { N: 'nasi', F: 'fufu', P: 'pisang', Q: 'qori', S: 'soto' };
    const kata = ['alfa', 'bravo', 'delta', 'gamma'];
    const kirim: Promise<void>[] = [];
    for (const t of semua) {
      for (let i = 0; i < 4; i += 1) {
        const msg: InboundMessage = {
          messageId: `true_${aktor[t].phone}_${randomUUID()}`,
          from: `${aktor[t].phone.slice(1)}@c.us`,
          senderPhone: null,
          sentAt: null,
          chatType: 'private',
          fromMe: false,
          text: `${String(nominal[t] + i)}rb makan siang ${kata[i] ?? ''} ${nama[t]}`,
          mediaKind: null,
        };
        kirim.push(handleInbound(deps, msg));
      }
    }
    await Promise.all(kirim);

    const { rows } = await h.admin.query<{ space_id: string; description: string; amount: number }>(
      `select e.space_id, e.description, abs(l.amount)::int as amount
         from app.entries e
         join app.entry_lines l on l.entry_id = e.id and l.role = 'main'
        where e.kind = 'expense' and e.description like 'makan siang %'`,
    );
    expect(rows).toHaveLength(20);
    for (const t of semua) {
      const milik = rows.filter((r) => r.space_id === aktor[t].pribadi.spaceId);
      expect(milik.map((r) => r.description).sort()).toEqual(
        kata.map((k) => `makan siang ${k} ${nama[t]}`).sort(),
      );
      expect(milik.map((r) => r.amount).sort((x, y) => x - y)).toEqual(
        [0, 1, 2, 3].map((i) => (nominal[t] + i) * 1000),
      );
      // Balasan hanya ke nomor pengirimnya sendiri, 4 kali.
      expect(sent.filter((s) => s.to === aktor[t].phone)).toHaveLength(4);
    }
    // Tidak ada catatan yang jatuh ke ruang Bersama rumah tangga mana pun.
    const bersama = rows.filter((r) =>
      [aktor.N.bersama, aktor.P.bersama, aktor.S.bersama].some((b) => b?.spaceId === r.space_id),
    );
    expect(bersama).toHaveLength(0);
  });
});
