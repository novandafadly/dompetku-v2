import 'server-only';
import { createHash } from 'node:crypto';
import type pg from 'pg';
import { z } from 'zod';
import { formatRupiah, parseNominal, shortDateLabel } from '@dompetku/domain';
import type {
  DaftarPemetaan,
  KategoriPemetaan,
  ReviewPemetaan,
  TagihanPemetaan,
} from '@/features/rencana/pemetaan';
import { payPeriodTx } from './read';
import { month, pratinjauAnggaranSchema, pratinjauAnggaranTx } from './rencana';
import { withLedger } from './retry';
import type { LedgerCtx } from './write';

const pos = z.enum(['kebutuhan', 'keinginan']);
const rupiah = z.number().int();
export const bulanPemetaanSchema = z.object({ month });
export const pemetaanSchema = z.intersection(
  pratinjauAnggaranSchema,
  bulanPemetaanSchema.extend({
    versi: z.string().regex(/^[a-f0-9]{64}$/),
    pilihan: z
      .array(
        z.object({
          categoryId: z.uuid().transform((id) => id.toLowerCase()),
          kelompok: pos,
          nominal: z
            .string()
            .max(32)
            .transform(parseNominal)
            .pipe(rupiah.positive().max(10 ** 13)),
        }),
      )
      .min(1)
      .max(200)
      .refine((rows) => new Set(rows.map((r) => r.categoryId)).size === rows.length),
  }),
);
type Rencana = z.output<typeof pemetaanSchema>;
const data = z.object({
  categoryId: z.uuid(),
  nama: z.string(),
  lama: rupiah.nullable(),
  kelompok: pos.nullable(),
  sebelumnya: pos.nullable(),
  wajib: z.boolean(),
  tagihan: z.boolean(),
  rincian: rupiah,
  terpakai: rupiah,
  riwayat: rupiah.nullable(),
  archived: z.boolean(),
  awal: z.iso.date(),
  akhir: z.iso.date(),
});

const tagihanData = z.object({ categoryId: z.uuid(), nama: z.string(), jumlah: rupiah });

function konflik(): never {
  throw Object.assign(new Error('conflict'), { code: 'DK409' });
}

const kebutuhan = new Set([
  'Makan Siang & Minum',
  'Transportasi',
  'Kesehatan',
  'Cicilan & Tagihan',
  'Sewa Rumah',
  'Listrik & Air',
  'Internet',
  'Iuran Lingkungan',
  'Belanja Dapur',
  'Bensin & Parkir',
]);
const keinginan = new Set(['Kopi & Camilan', 'Hiburan', 'Makan di Luar']);

// Tagihan yang jatuh tempo di periode ini, per kategori induk (belum dikurangi anggarannya).
// Yang sudah dibayar tetap dihitung (uangnya bagian dari pendapatan periode ini), yang dilewati dan
// yang tagihannya diarsipkan tidak. Nominal kemunculan yang sudah ada dipakai bila ada, kalau belum
// nominal tagihan. Tagihan dan anggaran biasa boleh ada di induk yang sama (aturan satu kewajiban
// 0117 hanya menolak anggaran Wajib), jadi periksaTx menghitung selisihnya saja.
async function tagihanPeriode(
  c: pg.PoolClient,
  ruang: string,
  dari: string,
  sampai: string,
): Promise<TagihanPemetaan[]> {
  const hasil = await c.query(
    `select coalesce(k.parent_id, k.id) as "categoryId", r.name nama,
            sum(case when o.id is null then t.amount else o.amount end)::bigint jumlah
       from app.bills t
       join app.categories k on k.space_id = t.space_id and k.id = t.category_id
       join app.categories r on r.space_id = k.space_id and r.id = coalesce(k.parent_id, k.id)
      cross join lateral app.bill_dues(t.repeat_unit, t.repeat_every, t.day_of_month,
        t.starts_on, $2::date, least(t.ends_on, $3::date)) d
       left join app.bill_occurrences o on o.space_id = t.space_id and o.bill_id = t.id and o.due_on = d
      where t.space_id = $1 and t.archived_at is null and o.skipped_at is null
      group by coalesce(k.parent_id, k.id), r.name
      order by r.name, coalesce(k.parent_id, k.id)`,
    [ruang, dari, sampai],
  );
  return tagihanData.array().parse(hasil.rows);
}

// Rincian sudah tercakup pada induk. Anggaran arsip tetap mengurangi ruang belanja.
async function daftarTx(c: pg.PoolClient, ctx: LedgerCtx, bulan: string) {
  const p = await payPeriodTx(c, ctx);
  if (p.labelMonth.slice(0, 7) !== bulan) konflik();
  const hasil = await c.query(
    `with periode as (
       select p.starts_on, p.ends_on
         from generate_series(1, 3) n
         cross join lateral app.period_of_label($1, ($2::date - n * interval '1 month')::date) p
     ), bulanan as (
       select r.root_category_id id, p.starts_on, (-sum(r.amount))::bigint total
         from periode p
         join app.report_lines r on r.space_id = $1 and r.occurred_on between p.starts_on and p.ends_on
        where r.report_class = 'expense'
        group by r.root_category_id, p.starts_on
     ), riwayat as (
       select id, sum(total)::bigint / 3 rata
         from bulanan group by id having count(*) = 3 and min(total) > 0
     )
     select o.category_id as "categoryId", o.name nama, o.budget lama, o.wajib,
            coalesce(o.sub_allocated, 0) rincian, o.spent terpakai, o.archived,
            b.allocation_group kelompok, l.allocation_group sebelumnya,
            exists (
              select 1 from app.bills t
                join app.categories k on k.space_id = t.space_id and k.id = t.category_id
                cross join lateral app.bill_dues(t.repeat_unit, t.repeat_every, t.day_of_month,
                  t.starts_on, $3::date, least(t.ends_on, $4::date)) d
               where t.space_id = $1 and t.archived_at is null
                 and coalesce(k.parent_id, k.id) = o.category_id
            ) tagihan,
            r.rata riwayat, (select min(starts_on) from periode) awal, (select max(ends_on) from periode) akhir
       from api.budget_overview($1, $2::date) o
       left join app.budgets b on b.space_id = $1 and b.category_id = o.category_id and b.month = $2::date
       left join app.budgets l on l.space_id = $1 and l.category_id = o.category_id
                              and l.month = ($2::date - interval '1 month')::date
       left join riwayat r on r.id = o.category_id
      where o.parent_id is null order by o.name, o.category_id`,
    [ctx.spaceId, p.labelMonth, p.from, p.to],
  );
  const rows = data.array().parse(hasil.rows);
  const tagihan = await tagihanPeriode(c, ctx.spaceId, p.from, p.to);
  const versi = createHash('sha256')
    .update(JSON.stringify([ctx.spaceId, p.labelMonth, p.from, p.to, rows, tagihan]))
    .digest('hex');
  const sumber = rows[0]
    ? shortDateLabel(rows[0].awal) + ' – ' + shortDateLabel(rows[0].akhir)
    : '';
  const kategori: KategoriPemetaan[] = [];
  for (const r of rows) {
    if (r.archived) continue;
    const saran =
      r.sebelumnya ??
      (kebutuhan.has(r.nama) ? 'kebutuhan' : keinginan.has(r.nama) ? 'keinginan' : null);
    kategori.push({
      categoryId: r.categoryId,
      nama: r.nama,
      lama: r.lama,
      kelompok: r.kelompok,
      saran,
      wajib: r.wajib,
      tagihan: r.tagihan,
      rincian: r.rincian,
      terpakai: r.terpakai,
      riwayat: r.tagihan ? null : r.riwayat,
    });
  }
  return { daftar: { versi, kategori, sumber, tagihan }, rows, tagihan, label: p.labelMonth };
}

export function muatPemetaan(ctx: LedgerCtx, input: { month: string }): Promise<DaftarPemetaan> {
  return withLedger(
    ctx.pools,
    ctx.userId,
    ctx.spaceId,
    async (c) => (await daftarTx(c, ctx, input.month)).daftar,
  );
}

const total = z.object({
  kebutuhan: rupiah,
  keinginan: rupiah,
  luar: rupiah,
  sisa_kebutuhan: rupiah,
  sisa_keinginan: rupiah,
  sisa: rupiah,
});
async function periksaTx(c: pg.PoolClient, ctx: LedgerCtx, input: Rencana) {
  const { daftar, rows, tagihan, label } = await daftarTx(c, ctx, input.month);
  if (daftar.versi !== input.versi) konflik();
  const aktif = new Map(daftar.kategori.map((k) => [k.categoryId, k]));
  const baris = input.pilihan.map((x) => {
    const k = aktif.get(x.categoryId);
    if (!k) konflik();
    return { ...k, baru: x.nominal, tujuan: x.kelompok };
  });
  const pilihan = new Map(baris.map((x) => [x.categoryId, x]));
  const target = await pratinjauAnggaranTx(c, input);
  // Pakai data yang persis sama dengan versi yang diperiksa, termasuk induk tak dipilih.
  const hasil = await c.query(
    `with jumlah as (
       select coalesce(sum(n) filter (where pos = 'kebutuhan'), 0)::bigint kebutuhan,
              coalesce(sum(n) filter (where pos = 'keinginan'), 0)::bigint keinginan,
              coalesce(sum(n) filter (where pos is null), 0)::bigint luar
         from unnest($1::text[], $2::bigint[]) as a(pos, n)
     )
     select *, $3::bigint - kebutuhan sisa_kebutuhan, $4::bigint - keinginan sisa_keinginan,
            $3::bigint + $4::bigint - kebutuhan - keinginan - luar sisa
       from jumlah`,
    [
      rows.map((k) => pilihan.get(k.categoryId)?.tujuan ?? k.kelompok),
      rows.map((k) => pilihan.get(k.categoryId)?.baru ?? k.lama),
      target.kebutuhan,
      target.keinginan,
    ],
  );
  const t = total.parse(hasil.rows[0]);
  // Anggaran yang berlaku (pilihan baru, kalau tidak anggaran lama) sudah dihitung di atas dan
  // menutup tagihan sebesar nominalnya. Hanya selisih yang kurang yang mengurangi sisa.
  const lamaPer = new Map(rows.map((k) => [k.categoryId, k.lama ?? 0]));
  const tagihanLuar = tagihan
    .map((x) => ({
      ...x,
      jumlah: Math.max(
        0,
        x.jumlah - (pilihan.get(x.categoryId)?.baru ?? lamaPer.get(x.categoryId) ?? 0),
      ),
    }))
    .filter((x) => x.jumlah > 0);
  const jumlahTagihan = tagihanLuar.reduce((a, x) => a + x.jumlah, 0);
  const sisaTotal = t.sisa - jumlahTagihan;
  const masalah: string[] = [];
  if (t.sisa_kebutuhan < 0) masalah.push('Kebutuhan melebihi target.');
  if (t.sisa_keinginan < 0) masalah.push('Keinginan melebihi target.');
  if (sisaTotal < 0)
    masalah.push(
      jumlahTagihan > 0
        ? 'Total anggaran, tagihan periode ini, dan target tabungan melebihi pendapatan. Periksa juga anggaran di luar pembagian.'
        : 'Total anggaran dan target tabungan melebihi pendapatan. Periksa juga anggaran di luar pembagian.',
    );
  for (const k of baris) {
    if (k.baru < k.rincian)
      masalah.push(k.nama + ' minimal ' + formatRupiah(k.rincian) + ' sesuai jumlah rincian.');
  }
  const review: ReviewPemetaan = {
    baris,
    kebutuhan: { target: target.kebutuhan, dialokasikan: t.kebutuhan, sisa: t.sisa_kebutuhan },
    keinginan: { target: target.keinginan, dialokasikan: t.keinginan, sisa: t.sisa_keinginan },
    tabungan: target.tabungan,
    diLuar: t.luar,
    tagihan: { baris: tagihanLuar, total: jumlahTagihan },
    sisaTotal,
    konflik: masalah,
  };
  return { review, label };
}
export function periksaPemetaan(ctx: LedgerCtx, input: Rencana): Promise<ReviewPemetaan> {
  return withLedger(
    ctx.pools,
    ctx.userId,
    ctx.spaceId,
    async (c) => (await periksaTx(c, ctx, input)).review,
  );
}

export function terapkanPemetaan(ctx: LedgerCtx, input: Rencana): Promise<void> {
  return withLedger(ctx.pools, ctx.userId, ctx.spaceId, async (c) => {
    // Urutan kunci sama dengan trigger anggaran. Baca versi setelah mendapat keduanya.
    for (const prefix of ['dompetku.obligation:', 'dompetku.budget:']) {
      await c.query('select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext($1))', [
        prefix + ctx.spaceId,
      ]);
    }
    const { review, label } = await periksaTx(c, ctx, input);
    if (review.konflik.length) konflik();
    for (const k of review.baris) {
      await c.query('select api.set_mapped_budget($1,$2,$3::date,$4,$5,$6,$7,$8)', [
        ctx.spaceId,
        k.categoryId,
        label,
        k.baru,
        k.tujuan,
        k.lama,
        k.wajib,
        k.kelompok,
      ]);
    }
  });
}
