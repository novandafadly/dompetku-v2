import 'server-only';
import type pg from 'pg';
import { z } from 'zod';
import { monthYearLabel, shortDateLabel, type IsoDate, type Rupiah } from '@dompetku/domain';
import type {
  AmanHint,
  AccountVM,
  AssetKind,
  CategoryVM,
  EntryVM,
  HistoryVM,
  MonthSummaryVM,
  PeriodVM,
  Pocket,
  SafeToSpendVM,
  TodayStatusVM,
  TrashVM,
  WalletType,
} from '@/features/ledger/types';
import type { SplitContextVM } from '@/features/ledger/patungan-types';
import {
  TRIP_CHOICE_MAX,
  TRIP_CHOICE_WINDOW_DAYS,
  type TripChoiceVM,
} from '@/features/ledger/trip-types';
import { splitContextTx } from './patungan';
import { EXCEPT_MAX, likePattern, SEARCH_MAX, type TransaksiFilter } from './transaksi-filter';
import { withLedger } from './retry';
import type { LedgerCtx } from './write';

/**
 * Loader baca ledger (server saja): view-model untuk Beranda, Transaksi, Dompet, Sampah.
 * Aturan:
 * - setiap bacaan punya dua bentuk: `fooTx(c, ctx, …)` berjalan di transaksi milik pemanggil
 *   (loader page merangkai beberapa bacaan BERURUTAN di satu `withLedger`, jadi satu muat page =
 *   satu koneksi pool), dan `foo(ctx, …)` = pembungkus satu `withLedger` untuk pemanggil tunggal
 *   (action, tes). Input divalidasi Zod di bentuk `Tx` (pembungkus memvalidasi lebih dulu supaya
 *   input tak sah tidak meminjam koneksi). Hanya kerja DB di dalam transaksi (seluruh blok bisa
 *   diulang 40001/40P01);
 * - setiap kueri dibatasi `space_id = ctx.spaceId` secara eksplisit, selain RLS: baris tidak
 *   pernah dipilih lewat id saja, dan join ikut membawa `space_id` yang sama;
 * - kaki `space_transfer` hanya membawa dompet ruangnya sendiri; dompet lawan
 *   (`counterAccount*`) hanya untuk transfer satu ruang, dan deskripsi kaki ruang Bersama tidak
 *   pernah dikirim (BSD §6 privasi transfer; kolomnya memang NULL di DB);
 * - "hari ini" dan bulan berjalan = `app.today()` (WIB server), bukan jam Node;
 * - stempel waktu dikirim sebagai ISO WIB `YYYY-MM-DDTHH:MM:SS+07:00` (bentuk data demo),
 *   tanggal (`date`) tetap string dan `int8` number (parser `server/db.ts`).
 * Tidak ada log di sini (nominal dan deskripsi tidak pernah dilog).
 */

// ===== Skema input =====
const uuid = z.uuid();
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const limit = z.number().int().min(1).max(100);
/** Diekspor untuk server action `suggestFor` (satu sumber batas). */
export const suggestSchema = z.object({
  type: z.enum(['income', 'expense']),
  hour: z.number().int().min(0).max(23).optional(),
  amount: z
    .number()
    .int()
    .min(0)
    .max(10 ** 13)
    .optional(),
  description: z.string().max(200).optional(),
});

// ===== Pembantu =====
/** Stempel waktu → ISO WIB (sama dengan data demo; `timeLabelWIB` membaca jamnya). */
const wib = (col: string) =>
  `to_char(${col} at time zone 'Asia/Jakarta', 'YYYY-MM-DD"T"HH24:MI:SS"+07:00"')`;

/** Huruf pertama nama roster, kapital (aman untuk karakter di luar BMP). */
function initialOf(name: string): string {
  return (Array.from(name)[0] ?? '').toUpperCase();
}

interface Person {
  id: string;
  name: string;
}

function person(id: string, name: string | null): Person {
  // Pembuat entri selalu anggota ruang (S6 tidak punya keluar ruang); bila tidak, lebih baik gagal
  // daripada mengarang nama.
  if (name === null) throw new Error('pembuat bukan anggota ruang');
  return { id, name };
}

const ENTRY_KINDS = new Set<EntryVM['kind']>([
  'income',
  'expense',
  'transfer',
  'opening_balance',
  'space_transfer',
  'adjustment',
  // S7: reimburse talangan (satu baris utama +nominal, seperti pemasukan).
  'reimbursement',
  // S11: pokok utang dan cicilan (satu baris utama; arah dari tandanya).
  'debt_principal',
  'debt_payment',
  // S14: perubahan nilai aset (satu baris utama; naik = in, turun = out).
  'valuation',
]);

function entryKind(kind: string): EntryVM['kind'] {
  if (!ENTRY_KINDS.has(kind as EntryVM['kind'])) throw new Error('jenis entri tidak dikenal');
  return kind as EntryVM['kind'];
}

// ===== Entri =====
interface EntryRow {
  id: string;
  version: number;
  kind: string;
  space_kind: 'personal' | 'shared';
  occurred_on: string;
  created_at: string;
  created_by: string;
  created_by_name: string | null;
  account_id: string;
  account_name: string;
  amount: number;
  main_in: boolean;
  counter_account_id: string | null;
  counter_account_name: string | null;
  category_id: string | null;
  category_name: string | null;
  category_icon: string | null;
  description: string | null;
  voided_at: string | null;
  direction: 'out' | 'in' | null;
  shared_note: string | null;
  reimbursable: boolean;
  moved_at: string | null;
  fee: number | null;
  reimburses_entry_id: string | null;
  // S11: utang yang ditunjuk pokok/cicilan (kosong untuk jenis lain).
  debt_id: string | null;
  debt_direction: 'borrowed' | 'lent' | null;
  debt_title: string | null;
  debt_contact_name: string | null;
  debt_deleted: boolean | null;
  voided_with_debt: boolean;
  // S12: dompet sistem patungan (pengeluaran Bersama) dan kaki Pribadi yang berpasangan dengannya.
  account_pocket: string;
  account_asset_kind: AssetKind | null;
  split_leg: 'bill' | 'settle' | 'receive' | null;
  // S14: trade saham yang menaungi entri ini (kosong untuk entri biasa).
  trade_id: string | null;
  trade_ticker: string | null;
  trade_side: 'buy' | 'sell' | 'opening' | null;
  trade_shares: number | null;
  trade_account_id: string | null;
  trade_account_name: string | null;
  // S15: trip entri (kosong bila tidak bertrip); `trip_archived` hanya berarti bila `trip_id` terisi.
  trip_id: string | null;
  trip_name: string | null;
  trip_archived: boolean | null;
}

/**
 * Kolom + join entri. Biaya (`fee`) hanya ada di kaki keluar `space_transfer` ruangnya sendiri:
 * setor = kaki Pribadi, ambil = kaki Bersama (S8-D1a); kaki masuk tidak pernah punya baris biaya,
 * dan sub-kueri dibatasi `space_id` entri sehingga biaya kaki Pribadi tak pernah tampil di Bersama.
 * `$1` = ruang konteks; setiap join memakai `space_id` entri. Baris lawan
 * (`counter`) hanya ada di transfer satu ruang: kaki `space_transfer` tidak punya baris lawan
 * (lawannya entri lain di ruang lain, lewat `link_id`, yang tidak pernah diikuti di sini).
 */
const ENTRY_COLUMNS = `
  e.id, e.version, e.kind::text as kind, e.space_kind::text as space_kind, e.occurred_on,
  ${wib('e.created_at')} as created_at, e.created_by, r.display_name as created_by_name,
  m.account_id, ma.name as account_name, abs(m.amount) as amount, m.amount > 0 as main_in,
  case when e.kind = 'transfer' then c.account_id end as counter_account_id,
  case when e.kind = 'transfer' then ca.name end as counter_account_name,
  e.category_id, cat.name as category_name, cat.icon as category_icon,
  e.description, ${wib('e.voided_at')} as voided_at, e.direction::text as direction,
  e.shared_note, e.reimbursable, ${wib('e.moved_at')} as moved_at,
  case when e.kind = 'transfer' or (e.kind = 'space_transfer' and e.direction = 'out') then
    (select abs(sum(fl.amount))::bigint from app.entry_lines fl
      where fl.space_id = e.space_id and fl.entry_id = e.id and fl.role = 'fee') end as fee, e.reimburses_entry_id,
  e.debt_id, dbt.direction as debt_direction, dbt.title as debt_title,
  dct.name as debt_contact_name, dbt.voided_at is not null as debt_deleted,
  e.voided_with_debt, ma.pocket::text as account_pocket, ad.asset_kind as account_asset_kind,
  case when e.kind = 'space_transfer' and e.space_kind = 'personal' then (
    select case when e.direction = 'in' then 'receive'
                when exists (select 1 from app.settlements t where t.in_entry_id = p.id) then 'settle'
                else 'bill' end
      from app.entries p
      join app.entry_lines pl on pl.space_id = p.space_id and pl.entry_id = p.id and pl.role = 'main'
      join app.accounts pa on pa.space_id = pl.space_id and pa.id = pl.account_id
     where p.link_id = e.link_id and p.space_id <> e.space_id and pa.pocket = 'patungan') end
    as split_leg,
  st.id as trade_id, sh.ticker as trade_ticker, st.side as trade_side, st.shares as trade_shares,
  sa.id as trade_account_id, sa.name as trade_account_name,
  e.trip_id, trp.name as trip_name, trp.archived_at is not null as trip_archived`;

/**
 * Kaki dompet sistem `patungan` di Bersama (masuk tagihan/pelunasan, keluar terima) tidak pernah
 * tampil sebagai transaksi (bukan `Setoran dari {nama}`, S12-ADR1): mereka bagian dari baris Patungan.
 */
const HIDE_SYSTEM_LEG = `not (e.kind = 'space_transfer' and ma.pocket = 'patungan')`;

const ENTRY_JOINS = `
  join app.entry_lines m
    on m.space_id = e.space_id and m.entry_id = e.id and m.role = 'main'
  join app.accounts ma on ma.space_id = e.space_id and ma.id = m.account_id
  left join app.entry_lines c
    on c.space_id = e.space_id and c.entry_id = e.id and c.role = 'counter'
  left join app.accounts ca on ca.space_id = e.space_id and ca.id = c.account_id
  left join app.asset_details ad on ad.space_id = ma.space_id and ad.account_id = ma.id
  left join app.categories cat on cat.space_id = e.space_id and cat.id = e.category_id
  left join app.debts dbt on dbt.space_id = e.space_id and dbt.id = e.debt_id
  left join app.contacts dct on dct.space_id = dbt.space_id and dct.id = dbt.contact_id
  left join app.stock_trades st on st.space_id = e.space_id and st.id = e.stock_trade_id
  left join app.stock_holdings sh on sh.space_id = st.space_id and sh.id = st.holding_id
  left join app.accounts sa on sa.space_id = sh.space_id and sa.id = sh.account_id
  left join app.trips trp on trp.space_id = e.space_id and trp.id = e.trip_id
  left join app.space_roster($1) r on r.user_id = e.created_by`;

const ENTRY_ORDER = 'order by e.occurred_on desc, e.created_at desc, e.id desc';

function toEntryVM(row: EntryRow): EntryVM {
  const by = person(row.created_by, row.created_by_name);
  const kind = entryKind(row.kind);
  const vm: EntryVM = {
    id: row.id,
    version: row.version,
    kind,
    occurredOn: row.occurred_on,
    createdAt: row.created_at,
    createdBy: { ...by, initial: initialOf(by.name) },
    accountId: row.account_id,
    accountName: row.account_name,
    amount: row.amount,
  };
  if (kind === 'transfer' && row.counter_account_id !== null) {
    vm.counterAccountId = row.counter_account_id;
    if (row.counter_account_name !== null) vm.counterAccountName = row.counter_account_name;
  }
  if (row.category_id !== null) vm.categoryId = row.category_id;
  if (row.category_name !== null) vm.categoryName = row.category_name;
  if (row.category_icon !== null) vm.categoryIcon = row.category_icon;
  // Pertahanan berlapis: deskripsi kaki Bersama tidak pernah dikirim walau kolomnya terisi.
  const privateLeg = kind === 'space_transfer' && row.space_kind === 'shared';
  if (row.description !== null && !privateLeg) vm.description = row.description;
  if (row.voided_at !== null) vm.voidedAt = row.voided_at;
  if (kind === 'space_transfer' && row.direction !== null) vm.direction = row.direction;
  // Cocokkan saldo: nominal tetap absolut, arah dari tanda baris utama (naik = in, turun = out).
  // Utang (S11): sama, uang masuk/keluar dompet dari tanda baris utama.
  if (
    kind === 'adjustment' ||
    kind === 'debt_principal' ||
    kind === 'debt_payment' ||
    kind === 'valuation'
  ) {
    vm.direction = row.main_in ? 'in' : 'out';
  }
  if (kind === 'valuation' && row.account_asset_kind !== null)
    vm.assetKind = row.account_asset_kind;
  if (row.shared_note !== null) vm.sharedNote = row.shared_note;
  // Ubah = ganti-penuh: nilai talangan sekarang harus ikut terkirim apa adanya.
  if (row.reimbursable) vm.reimbursable = true;
  if (kind === 'space_transfer') vm.spaceKind = row.space_kind;
  if (row.fee !== null && row.fee > 0) vm.fee = row.fee;
  if (row.moved_at !== null) vm.movedAt = row.moved_at;
  if (row.reimburses_entry_id !== null) vm.reimbursesEntryId = row.reimburses_entry_id;
  if (row.account_pocket === 'patungan' && kind === 'expense') {
    // Pengeluaran Bersama dari tagihan patungan: dompet sistem tidak tampil; hanya kalimat pembayar.
    vm.split = { role: 'bill', payerName: by.name };
    vm.accountName = `Dibayar dari dompet pribadi ${by.name}`;
  } else if (row.split_leg !== null) {
    vm.split = { role: row.split_leg };
  }
  if (
    row.trade_id !== null &&
    row.trade_ticker !== null &&
    row.trade_side !== null &&
    row.trade_shares !== null &&
    row.trade_account_id !== null &&
    row.trade_account_name !== null
  ) {
    vm.trade = {
      id: row.trade_id,
      ticker: row.trade_ticker,
      side: row.trade_side,
      shares: row.trade_shares,
      accountId: row.trade_account_id,
      accountName: row.trade_account_name,
    };
  }
  if (row.trip_id !== null && row.trip_name !== null) {
    vm.tripId = row.trip_id;
    vm.tripName = row.trip_name;
    if (row.trip_archived === true) vm.tripArchived = true;
  }
  if (row.debt_id !== null && row.debt_direction !== null && row.debt_contact_name !== null) {
    vm.debt = {
      id: row.debt_id,
      direction: row.debt_direction,
      contactName: row.debt_contact_name,
      ...(row.debt_title === null ? {} : { title: row.debt_title }),
      ...(row.debt_deleted === true ? { deleted: true as const } : {}),
      ...(row.voided_with_debt ? { voidedWithDebt: true as const } : {}),
    };
  }
  return vm;
}

/** Batas baris daftar Transaksi (pengaman; paginasi ditunda). */
export const ENTRY_LIMIT = 1000;

async function queryEntries(c: pg.PoolClient, sql: string, params: unknown[]): Promise<EntryVM[]> {
  const { rows } = await c.query<EntryRow>(sql, params);
  return rows.map(toEntryVM);
}

/**
 * Entri hidup ruang ini pada satu bulan WIB, terbaru di atas; `accountId` = baris utama/lawan.
 * Dibatasi 1000 baris sebagai pengaman; paginasi ditunda (belum ada penanda "lainnya").
 */
export async function listEntriesTx(
  c: pg.PoolClient,
  ctx: LedgerCtx,
  i: { month: string; accountId?: string; filter?: TransaksiFilter },
): Promise<EntryVM[]> {
  const m = month.parse(i.month);
  const accountId = i.accountId === undefined ? null : uuid.parse(i.accountId);
  // Filter Transaksi (`?q=&kategori=&dompet=&dari=&sampai=`): sudah divalidasi `parseTransaksiFilter`,
  // tetapi id dan tanggal diparse ulang di sini (jalur lain tidak boleh melewati validasi).
  const f = i.filter ?? {};
  const categoryId = f.categoryId === undefined ? null : uuid.parse(f.categoryId);
  const filterAccount = f.accountId === undefined ? null : uuid.parse(f.accountId);
  const directOnly = f.directOnly === true;
  const exceptIds =
    f.exceptIds === undefined || f.exceptIds.length === 0
      ? null
      : f.exceptIds.slice(0, EXCEPT_MAX).map((x) => uuid.parse(x));
  const ranged = f.from !== undefined || f.to !== undefined;
  const lo = ranged ? (f.from ?? '2000-01-01') : `${m}-01`;
  const hi = ranged ? (f.to ?? '2100-12-31') : null;
  const like = f.q === undefined || f.q === '' ? null : likePattern(f.q.slice(0, SEARCH_MAX));
  return queryEntries(
    c,
    `select ${ENTRY_COLUMNS}
       from app.entries e ${ENTRY_JOINS}
      where e.space_id = $1 and e.voided_at is null and ${HIDE_SYSTEM_LEG}
        and e.occurred_on >= $2::date
        and e.occurred_on <= coalesce($4::date, (($2::date + interval '1 month')::date - 1))
        and ($3::uuid is null or exists (
              select 1 from app.entry_lines l
               where l.space_id = e.space_id and l.entry_id = e.id and l.account_id = $3))
        and ($5::uuid is null or exists (
              select 1 from app.entry_lines l
               where l.space_id = e.space_id and l.entry_id = e.id and l.account_id = $5))
        and ($6::uuid is null or e.category_id = $6
             or (not $8::boolean and exists (
                   select 1 from app.categories k
                    where k.space_id = e.space_id and k.id = e.category_id and k.parent_id = $6)))
        and ($9::uuid[] is null or e.category_id is null or e.category_id <> all($9::uuid[]))
        and ($7::text is null
             or coalesce(e.description, '') ilike $7 escape '\\'
             or coalesce(cat.name, '') ilike $7 escape '\\'
             or ma.name ilike $7 escape '\\'
             or coalesce(ca.name, '') ilike $7 escape '\\')
      ${ENTRY_ORDER}
      limit ${String(ENTRY_LIMIT)}`,
    [ctx.spaceId, lo, accountId, hi, filterAccount, categoryId, like, directOnly, exceptIds],
  );
}

export async function listEntries(
  ctx: LedgerCtx,
  i: { month: string; accountId?: string },
): Promise<EntryVM[]> {
  month.parse(i.month);
  if (i.accountId !== undefined) uuid.parse(i.accountId);
  return withLedger(ctx.pools, ctx.userId, ctx.spaceId, (c) => listEntriesTx(c, ctx, i));
}

/**
 * Pengeluaran hidup satu trip (Detail trip, S15-TR8), terbaru di atas, dibatasi `n` (`truncated` bila
 * masih ada yang lebih lama; rincian dan total tetap dari SQL atas SEMUA pengeluaran trip). Trip
 * wajib di `ctx.spaceId` (join `space_id` entri). Entri patungan tampil (terkunci di UI).
 */
export async function tripEntriesTx(
  c: pg.PoolClient,
  ctx: LedgerCtx,
  tripId: string,
  n: number,
): Promise<{ entries: EntryVM[]; truncated: boolean }> {
  const t = uuid.parse(tripId);
  const l = z.number().int().min(1).max(1000).parse(n);
  const rows = await queryEntries(
    c,
    `select ${ENTRY_COLUMNS}
       from app.entries e ${ENTRY_JOINS}
      where e.space_id = $1 and e.trip_id = $2 and e.voided_at is null and ${HIDE_SYSTEM_LEG}
      ${ENTRY_ORDER}
      limit $3`,
    [ctx.spaceId, t, l + 1],
  );
  return { entries: rows.slice(0, l), truncated: rows.length > l };
}

/** Batas atas jumlah entri riwayat satu dompet per halaman (`?tampil=`). */
export const ACCOUNT_HISTORY_MAX = 1000;
const historyLimit = z.number().int().min(1).max(ACCOUNT_HISTORY_MAX);

/**
 * Riwayat satu dompet (semua bulan): entri hidup yang menyentuh dompet ini sebagai baris utama atau
 * lawan, terbaru di atas, dibatasi `n` (`hasMore` bila masih ada yang lebih lama). Entri pembuka
 * (Saldo awal) dikembalikan terpisah dan tidak ikut hitungan `n`, supaya tidak terpotong.
 */
export async function accountEntriesTx(
  c: pg.PoolClient,
  ctx: LedgerCtx,
  accountId: string,
  n: number,
): Promise<{ entries: EntryVM[]; opening: EntryVM[]; hasMore: boolean }> {
  const id = uuid.parse(accountId);
  const l = historyLimit.parse(n);
  const touches = `exists (
            select 1 from app.entry_lines l
             where l.space_id = e.space_id and l.entry_id = e.id and l.account_id = $2)`;
  const rows = await queryEntries(
    c,
    `select ${ENTRY_COLUMNS}
       from app.entries e ${ENTRY_JOINS}
      where e.space_id = $1 and e.voided_at is null and e.kind <> 'opening_balance'
        and ${HIDE_SYSTEM_LEG} and ${touches}
      ${ENTRY_ORDER}
      limit $3`,
    [ctx.spaceId, id, l + 1],
  );
  const opening = await queryEntries(
    c,
    `select ${ENTRY_COLUMNS}
       from app.entries e ${ENTRY_JOINS}
      where e.space_id = $1 and e.voided_at is null and e.kind = 'opening_balance'
        and ${touches}
      ${ENTRY_ORDER}
      limit 10`,
    [ctx.spaceId, id],
  );
  return { entries: rows.slice(0, l), opening, hasMore: rows.length > l };
}

export async function accountEntries(
  ctx: LedgerCtx,
  accountId: string,
  n: number,
): Promise<{ entries: EntryVM[]; opening: EntryVM[]; hasMore: boolean }> {
  uuid.parse(accountId);
  historyLimit.parse(n);
  return withLedger(ctx.pools, ctx.userId, ctx.spaceId, (c) =>
    accountEntriesTx(c, ctx, accountId, n),
  );
}

/** `limit` entri hidup terbaru ruang ini (1–100). */
export async function recentEntriesTx(
  c: pg.PoolClient,
  ctx: LedgerCtx,
  n: number,
): Promise<EntryVM[]> {
  const l = limit.parse(n);
  return queryEntries(
    c,
    `select ${ENTRY_COLUMNS}
       from app.entries e ${ENTRY_JOINS}
      where e.space_id = $1 and e.voided_at is null and ${HIDE_SYSTEM_LEG}
      ${ENTRY_ORDER}
      limit $2`,
    [ctx.spaceId, l],
  );
}

export async function recentEntries(ctx: LedgerCtx, n: number): Promise<EntryVM[]> {
  limit.parse(n);
  return withLedger(ctx.pools, ctx.userId, ctx.spaceId, (c) => recentEntriesTx(c, ctx, n));
}

interface HistoryRow {
  version: number;
  op: HistoryVM['op'];
  at: string;
  changed_by: string;
  changed_by_name: string | null;
  amount: number | null;
}

/**
 * Satu entri ruang ini, termasuk yang dibatalkan, dengan riwayat urut versi (lama → baru).
 * `null` bila id bukan uuid, tidak ada, atau milik ruang lain (disamakan).
 */
export async function getEntryTx(
  c: pg.PoolClient,
  ctx: LedgerCtx,
  entryId: string,
): Promise<{ entry: EntryVM; history: HistoryVM[] } | null> {
  const parsed = uuid.safeParse(entryId);
  if (!parsed.success) return null;
  const [entry] = await queryEntries(
    c,
    `select ${ENTRY_COLUMNS}
       from app.entries e ${ENTRY_JOINS}
      where e.space_id = $1 and e.id = $2 and ${HIDE_SYSTEM_LEG}`,
    [ctx.spaceId, parsed.data],
  );
  if (!entry) return null;
  const { rows } = await c.query<HistoryRow>(
    `select h.version, h.op::text as op, ${wib('h.changed_at')} as at, h.changed_by,
            r.display_name as changed_by_name,
            (select abs((l ->> 'amount')::bigint)
               from jsonb_array_elements(h.snapshot -> 'lines') l
              where l ->> 'role' = 'main') as amount
       from app.entry_history h
       left join app.space_roster($1) r on r.user_id = h.changed_by
      where h.space_id = $1 and h.entry_id = $2
      order by h.version`,
    [ctx.spaceId, parsed.data],
  );
  const history = rows.map((row): HistoryVM => {
    const by = person(row.changed_by, row.changed_by_name);
    const vm: HistoryVM = {
      version: row.version,
      op: row.op,
      at: row.at,
      by: { name: by.name, initial: initialOf(by.name) },
      changedBy: row.changed_by,
    };
    if (row.amount !== null) vm.amount = row.amount;
    return vm;
  });
  return { entry, history };
}

export async function getEntry(
  ctx: LedgerCtx,
  entryId: string,
): Promise<{ entry: EntryVM; history: HistoryVM[] } | null> {
  // Bukan uuid = tidak ada, tanpa meminjam koneksi.
  if (!uuid.safeParse(entryId).success) return null;
  return withLedger(ctx.pools, ctx.userId, ctx.spaceId, (c) => getEntryTx(c, ctx, entryId));
}

/** Sampah: `api.trash_list(p_limit => 100)` (batal ≤ 90 hari, terbaru dulu) + bentuk entri. */
export async function trashListTx(c: pg.PoolClient, ctx: LedgerCtx): Promise<TrashVM[]> {
  const { rows } = await c.query<EntryRow & { purge_after: string }>(
    `select ${ENTRY_COLUMNS}, ${wib('t.purge_after')} as purge_after
       from api.trash_list(p_space_id => $1, p_limit => 100) with ordinality
            as t (entry_id, version, kind, direction, occurred_on, description, amount,
                  voided_at, voided_by, purge_after, n)
       join app.entries e on e.space_id = $1 and e.id = t.entry_id
       ${ENTRY_JOINS}
      order by t.n`,
    [ctx.spaceId],
  );
  // S14: satu baris per transaksi saham (dipulihkan lewat restore_stock_trade sebagai satu paket):
  // kaki valuasi untung/rugi jual tidak tampil sendiri.
  return rows
    .filter((row) => !(row.trade_id !== null && row.kind === 'valuation'))
    .map((row) => ({ entry: toEntryVM(row), purgeAfter: row.purge_after }));
}

export async function trashList(ctx: LedgerCtx): Promise<TrashVM[]> {
  return withLedger(ctx.pools, ctx.userId, ctx.spaceId, (c) => trashListTx(c, ctx));
}

// ===== Dompet dan kategori =====
export interface AccountRow {
  id: string;
  name: string;
  pocket: Pocket;
  wallet_type: WalletType;
  opened_on: string;
  archived: boolean;
  balance: number;
  /** Hanya dompet `aset` (S14). */
  asset_kind?: AssetKind | null;
}

/**
 * Dompet ruang ini dengan saldo (`app.account_balances`). Dompet terarsip disembunyikan kecuali
 * saldonya ≠ 0 (tidak mungkin: `api.archive_account` mewajibkan saldo 0, BSD §2.2 butir 4).
 * Dompet sistem `patungan` (S12) tidak pernah ikut: bukan dompet pengguna.
 */
export async function listAccountsTx(c: pg.PoolClient, ctx: LedgerCtx): Promise<AccountVM[]> {
  const { rows } = await c.query<AccountRow>(
    `select a.id, a.name, a.pocket::text as pocket, a.wallet_type::text as wallet_type,
            a.opened_on, a.archived_at is not null as archived, b.balance, d.asset_kind
       from app.accounts a
       join app.account_balances b on b.space_id = a.space_id and b.account_id = a.id
       left join app.asset_details d on d.space_id = a.space_id and d.account_id = a.id
      where a.space_id = $1 and (a.archived_at is null or b.balance <> 0)
        and a.pocket <> 'patungan'
      order by a.sort_order, a.created_at, a.id`,
    [ctx.spaceId],
  );
  return rows.map(mapAccountRow);
}

export function mapAccountRow(r: AccountRow): AccountVM {
  return {
    id: r.id,
    name: r.name,
    pocket: r.pocket,
    walletType: r.wallet_type,
    openedOn: r.opened_on,
    archived: r.archived,
    balance: r.balance,
    ...(r.asset_kind === undefined || r.asset_kind === null ? {} : { assetKind: r.asset_kind }),
  };
}

export async function listAccounts(ctx: LedgerCtx): Promise<AccountVM[]> {
  return withLedger(ctx.pools, ctx.userId, ctx.spaceId, (c) => listAccountsTx(c, ctx));
}

interface CategoryRow {
  id: string;
  parent_id: string | null;
  name: string;
  type: 'income' | 'expense';
  icon: string;
  archived: boolean;
}

/** Kategori ruang ini: kategori awal dulu (urutan seed), lalu buatan pengguna (urut dibuat). */
export async function listCategoriesTx(
  c: pg.PoolClient,
  ctx: LedgerCtx,
  opts: { includeArchived?: boolean } = {},
): Promise<CategoryVM[]> {
  const includeArchived = opts.includeArchived === true;
  const { rows } = await c.query<CategoryRow>(
    `select c.id, c.parent_id, c.name, c.type::text as type, c.icon,
            c.archived_at is not null as archived
       from app.categories c
      where c.space_id = $1 and ($2::boolean or c.archived_at is null)
      order by c.is_system desc, c.sort_order, c.created_at, c.id`,
    [ctx.spaceId, includeArchived],
  );
  return rows.map((r) => ({
    id: r.id,
    parentId: r.parent_id,
    name: r.name,
    type: r.type,
    icon: r.icon,
    archived: r.archived,
  }));
}

export async function listCategories(
  ctx: LedgerCtx,
  opts: { includeArchived?: boolean } = {},
): Promise<CategoryVM[]> {
  return withLedger(ctx.pools, ctx.userId, ctx.spaceId, (c) => listCategoriesTx(c, ctx, opts));
}

/**
 * Pilihan trip di Catat (S15-TR14): trip AKTIF ruang ini saja yang berakhir paling lama
 * `TRIP_CHOICE_WINDOW_DAYS` hari lalu atau akan datang, maks `TRIP_CHOICE_MAX`, mulai terbaru dulu.
 * Selalu dibatasi `space_id` ruang yang dimaksud: nama trip ruang lain tidak pernah ikut.
 */
export async function tripChoicesTx(c: pg.PoolClient, ctx: LedgerCtx): Promise<TripChoiceVM[]> {
  const { rows } = await c.query<{ id: string; name: string; starts_on: string; ends_on: string }>(
    `select t.id, t.name, t.starts_on, t.ends_on
       from app.trips t
      where t.space_id = $1 and t.archived_at is null
        and t.ends_on >= app.today() - $2::int
      order by t.starts_on desc, t.name collate "C", t.id
      limit $3`,
    [ctx.spaceId, TRIP_CHOICE_WINDOW_DAYS, TRIP_CHOICE_MAX],
  );
  return rows.map((r) => ({ id: r.id, name: r.name, startsOn: r.starts_on, endsOn: r.ends_on }));
}

export async function listTripChoices(ctx: LedgerCtx): Promise<TripChoiceVM[]> {
  return withLedger(ctx.pools, ctx.userId, ctx.spaceId, (c) => tripChoicesTx(c, ctx));
}

/**
 * Semua trip AKTIF ruang ini untuk pemilih sheet Ubah (Kendala 7 bingkai S15: pengeluaran lama di
 * luar jendela 30 hari Catat tetap bisa dimasukkan lewat Ubah). Dibatasi ruang konteks.
 */
export async function activeTripChoicesTx(
  c: pg.PoolClient,
  ctx: LedgerCtx,
): Promise<TripChoiceVM[]> {
  const { rows } = await c.query<{ id: string; name: string; starts_on: string; ends_on: string }>(
    `select t.id, t.name, t.starts_on, t.ends_on
       from app.trips t
      where t.space_id = $1 and t.archived_at is null
      order by t.starts_on desc, t.name collate "C", t.id
      limit 200`,
    [ctx.spaceId],
  );
  return rows.map((r) => ({ id: r.id, name: r.name, startsOn: r.starts_on, endsOn: r.ends_on }));
}

/** Opsi Catat layout `[ruang]`: dompet + kategori aktif ruang ini dalam SATU transaksi. */
export interface RuangShellData {
  accounts: AccountVM[];
  categories: CategoryVM[];
  /** Trip aktif ruang ini untuk pemilih Catat (S15); tidak ada bila tidak ada trip yang bisa dipilih. */
  trips?: TripChoiceVM[];
  /** Bersama dua anggota (S12-CT1): penonton dan anggota lain untuk toggle patungan; selain itu tidak ada. */
  split?: SplitContextVM;
}

export async function loadRuangShell(ctx: LedgerCtx): Promise<RuangShellData> {
  return withLedger(ctx.pools, ctx.userId, ctx.spaceId, async (c) => {
    const accounts = await listAccountsTx(c, ctx);
    const categories = await listCategoriesTx(c, ctx);
    const split = await splitContextTx(c, ctx);
    const trips = await tripChoicesTx(c, ctx);
    return {
      accounts,
      categories,
      ...(split === null ? {} : { split }),
      ...(trips.length === 0 ? {} : { trips }),
    };
  });
}

/** Id kategori saran (urutan `api.suggest_categories`, 6 teratas); jam kosong = jam WIB DB. */
export async function suggestCategoriesTx(
  c: pg.PoolClient,
  ctx: LedgerCtx,
  i: {
    type: 'income' | 'expense';
    hour?: number | undefined;
    amount?: Rupiah | undefined;
    description?: string | undefined;
  },
): Promise<string[]> {
  const v = suggestSchema.parse(i);
  const { rows } = await c.query<{ category_id: string }>(
    `select s.category_id
       from api.suggest_categories(
              p_space_id => $1, p_type => $2::app.category_type, p_hour => $3::smallint,
              p_amount => $4::bigint, p_description => $5)
            with ordinality as s (category_id, score, source, n)
      order by s.n`,
    [ctx.spaceId, v.type, v.hour ?? null, v.amount ?? null, v.description ?? null],
  );
  return rows.map((r) => r.category_id);
}

export async function suggestCategories(
  ctx: LedgerCtx,
  i: {
    type: 'income' | 'expense';
    hour?: number | undefined;
    amount?: Rupiah | undefined;
    description?: string | undefined;
  },
): Promise<string[]> {
  suggestSchema.parse(i);
  return withLedger(ctx.pools, ctx.userId, ctx.spaceId, (c) => suggestCategoriesTx(c, ctx, i));
}

// ===== Ringkasan =====
/** `api.month_summary` untuk bulan `YYYY-MM` (kolom kantor tidak dipakai VM). */
export async function monthSummaryTx(
  c: pg.PoolClient,
  ctx: LedgerCtx,
  m: string,
): Promise<MonthSummaryVM> {
  const first = `${month.parse(m)}-01`;
  const { rows } = await c.query<{
    pemasukan: number;
    pengeluaran: number;
    selisih: number;
    transfer: number;
  }>(
    // `transfer` dihitung ulang tanpa kaki dompet sistem patungan (`x_patungan`, S12): uang patungan
    // lewat Bersama bukan pindah antar dompet pengguna; kolom lain dari SQL apa adanya.
    `select s.pemasukan, s.pengeluaran, s.selisih,
            (select coalesce(sum(abs(l.amount)), 0)::bigint
               from app.report_lines l
              where l.space_id = $1 and l.occurred_on >= $2::date
                and l.occurred_on < ($2::date + interval '1 month')::date
                and l.entry_kind in ('transfer', 'space_transfer') and l.role = 'main'
                and l.report_class <> 'x_patungan') as transfer
       from api.month_summary(p_space_id => $1, p_month => $2::date) s`,
    [ctx.spaceId, first],
  );
  const r = rows[0];
  if (!r) throw new Error('month_summary kosong');
  return {
    pemasukan: r.pemasukan,
    pengeluaran: r.pengeluaran,
    selisih: r.selisih,
    transfer: r.transfer,
  };
}

export async function monthSummary(ctx: LedgerCtx, m: string): Promise<MonthSummaryVM> {
  month.parse(m);
  return withLedger(ctx.pools, ctx.userId, ctx.spaceId, (c) => monthSummaryTx(c, ctx, m));
}

/** Hasil mentah `api.safe_to_spend` (S9: sampai akhir periode gajian; semua angka SQL). */
export type SafeToSpendRaw = SafeToSpendVM & { until: IsoDate; daysLeft: number; perDay: Rupiah };

/** `api.safe_to_spend` dengan hari ini = `app.today()` (p_today kosong). */
export async function safeToSpendTx(c: pg.PoolClient, ctx: LedgerCtx): Promise<SafeToSpendRaw> {
  const { rows } = await c.query<{
    operasional: number;
    bills_until_eom: number;
    budget_wajib_remaining: number;
    total: number;
    per_day: number;
    days_left: number;
    until: string;
  }>(
    `select s.operasional, s.bills_until_eom, s.budget_wajib_remaining, s.total, s.per_day,
            s.days_left, s.until
       from api.safe_to_spend(p_space_id => $1) s`,
    [ctx.spaceId],
  );
  const r = rows[0];
  if (!r) throw new Error('safe_to_spend kosong');
  return {
    operasional: r.operasional,
    billsUntilEom: r.bills_until_eom,
    budgetWajibRemaining: r.budget_wajib_remaining,
    aman: r.total,
    until: r.until,
    daysLeft: r.days_left,
    perDay: r.per_day,
  };
}

export async function safeToSpend(ctx: LedgerCtx): Promise<SafeToSpendRaw> {
  return withLedger(ctx.pools, ctx.userId, ctx.spaceId, (c) => safeToSpendTx(c, ctx));
}

/** Laju belanja (K7, `api.spend_pace`): rata-rata harian 30 hari dan tagihan lewat jatuh tempo. */
export interface SpendPace {
  avgDaily: Rupiah;
  overdueBills: number;
}

export async function spendPaceTx(c: pg.PoolClient, ctx: LedgerCtx): Promise<SpendPace> {
  const { rows } = await c.query<{ avg_daily: number; overdue_bills: number }>(
    `select p.avg_daily, p.overdue_bills from api.spend_pace(p_space_id => $1) p`,
    [ctx.spaceId],
  );
  const r = rows[0];
  if (!r) throw new Error('spend_pace kosong');
  return { avgDaily: r.avg_daily, overdueBills: r.overdue_bills };
}

// ===== Periode gajian (S9, K1) =====
/**
 * `November 2026 · 23 Okt – 24 Nov` (label bulan + rentang). Hanya memformat tanggal SQL.
 */
export function periodLabel(labelMonth: IsoDate, from: IsoDate, to: IsoDate): string {
  return `${monthYearLabel(labelMonth.slice(0, 7))} · ${shortDateLabel(from)} – ${shortDateLabel(to)}`;
}

/**
 * Dasar periode dari bentuknya: bulan kalender (aturan gajian kosong) selalu mulai tanggal 1 bulan
 * label; periode gajian berlabel bulan SESUDAH gajian efektif yang memulainya, jadi `starts_on`
 * tidak pernah sama dengan `label_month` (gajian tanggal 1 = label bulan berikutnya).
 */
export function periodBasis(labelMonth: IsoDate, from: IsoDate): 'gajian' | 'kalender' {
  return from === labelMonth ? 'kalender' : 'gajian';
}

/** Periode yang memuat hari ini (`api.pay_period`, tanggal dari `app.today()`). */
export async function payPeriodTx(c: pg.PoolClient, ctx: LedgerCtx): Promise<PeriodVM> {
  const { rows } = await c.query<{
    starts_on: string;
    ends_on: string;
    label_month: string;
    holidays_known: boolean;
    days_left: number;
  }>(
    `select p.starts_on, p.ends_on, p.label_month, p.holidays_known, p.days_left
       from api.pay_period(p_space_id => $1) p`,
    [ctx.spaceId],
  );
  const r = rows[0];
  if (!r) throw new Error('pay_period kosong');
  return {
    label: periodLabel(r.label_month, r.starts_on, r.ends_on),
    from: r.starts_on,
    to: r.ends_on,
    labelMonth: r.label_month,
    daysLeft: r.days_left,
    holidaysKnown: r.holidays_known,
    basis: periodBasis(r.label_month, r.starts_on),
  };
}

/**
 * Catatan kartu Aman di sekitar gajian (AK-01, AK-03). Hanya baca; tanpa rumus baru:
 * - `no_budget`: tidak ada anggaran wajib berlabel periode ini, tetapi bulan label sebelumnya ada;
 * - `no_income`: umur periode (hari ini − awal) < 7 hari dan tidak ada pemasukan hidup sejak awal.
 */
export async function amanHintsTx(
  c: pg.PoolClient,
  ctx: LedgerCtx,
  period: { from: IsoDate; labelMonth: IsoDate },
): Promise<AmanHint[]> {
  const { rows } = await c.query<{ no_budget: boolean; age: number; has_income: boolean }>(
    `select (not exists (select 1 from app.budgets b
                          where b.space_id = $1 and b.month = $2::date and b.wajib)
            and exists (select 1 from app.budgets b
                         where b.space_id = $1 and b.wajib
                           and b.month = ($2::date - interval '1 month')::date)) as no_budget,
            (app.today() - $3::date)::int as age,
            exists (select 1 from app.entries e
                     where e.space_id = $1 and e.voided_at is null and e.kind = 'income'
                       and e.occurred_on >= $3::date) as has_income`,
    [ctx.spaceId, period.labelMonth, period.from],
  );
  const r = rows[0];
  const hints: AmanHint[] = [];
  if (r?.no_budget === true) hints.push({ kind: 'no_budget' });
  if (r !== undefined && !r.has_income && r.age >= 0 && r.age < 7) {
    hints.push({ kind: 'no_income', days: r.age });
  }
  return hints;
}

export async function payPeriod(ctx: LedgerCtx): Promise<PeriodVM> {
  return withLedger(ctx.pools, ctx.userId, ctx.spaceId, (c) => payPeriodTx(c, ctx));
}

/**
 * Status hari ini (WIB server): ada pengeluaran hidup ruang ini dengan `occurred_on = app.today()`,
 * dan apakah hari ini ditandai tanpa pengeluaran. Hanya `expense` yang dihitung (ruling review
 * akhir S6): pemasukan, transfer, antar ruang, saldo awal, dan cocokkan saldo tidak menyembunyikan
 * tombol "Tidak ada pengeluaran hari ini". Baris `no_spend_days` tidak pernah dihapus; UI yang
 * menyembunyikan status tanda bila ada pengeluaran.
 */
export async function todayStatusTx(c: pg.PoolClient, ctx: LedgerCtx): Promise<TodayStatusVM> {
  const { rows } = await c.query<{ has_expense: boolean; no_spend: boolean }>(
    `select exists (select 1 from app.entries e
                     where e.space_id = $1 and e.voided_at is null
                       and e.occurred_on = app.today()
                       and e.kind = 'expense')
              as has_expense,
            exists (select 1 from app.no_spend_days d
                     where d.space_id = $1 and d.on_date = app.today()) as no_spend`,
    [ctx.spaceId],
  );
  const r = rows[0];
  return { hasExpense: r?.has_expense === true, noSpendMarked: r?.no_spend === true };
}

export async function todayStatus(ctx: LedgerCtx): Promise<TodayStatusVM> {
  return withLedger(ctx.pools, ctx.userId, ctx.spaceId, (c) => todayStatusTx(c, ctx));
}

/**
 * Ada pengeluaran hidup di ruang ini (checklist Beranda "Catat satu pengeluaran"), kapan pun.
 * Bukan fungsi SQL baru: satu `exists` dengan `space_id` eksplisit.
 */
export async function hasExpenseTx(c: pg.PoolClient, ctx: LedgerCtx): Promise<boolean> {
  const { rows } = await c.query<{ any: boolean }>(
    `select exists (select 1 from app.entries e
                     where e.space_id = $1 and e.voided_at is null and e.kind = 'expense')
              as any`,
    [ctx.spaceId],
  );
  return rows[0]?.any === true;
}

export async function hasExpense(ctx: LedgerCtx): Promise<boolean> {
  return withLedger(ctx.pools, ctx.userId, ctx.spaceId, (c) => hasExpenseTx(c, ctx));
}
