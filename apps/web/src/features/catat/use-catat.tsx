'use client';

import { nowTimeWIB, type IsoDate, type Rupiah } from '@dompetku/domain';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { suggestTrip } from '@/features/ledger/trip-present';
import type { AccountVM, CategoryVM, LedgerErrorCode, Ruang } from '@/features/ledger/types';
import { newClientId } from './client-id';

/** Batas nominal server (`private.check_amount`, Rp 10 triliun). */
const MAX_AMOUNT = 10 ** 13;
import {
  isPromise,
  type CatatDraft,
  type CatatOptions,
  type CatatPreset,
  type CatatSource,
  type CatatStatus,
  type CatatType,
  type FreeTextPreview,
  type ReceiptApplied,
  type ReceiptReadPreview,
  type SaveOutcome,
} from './source';

export type { CatatDraft, CatatStatus, CatatType } from './source';

export interface UseCatatArgs {
  source: CatatSource;
  today: IsoDate;
  ruang: Ruang;
  /** Jam WIB untuk saran kategori; bawaan jam sekarang. */
  hourWIB?: number;
  /** Nominal yang sudah diketik sebelum sheet selesai dimuat. */
  initialAmount?: Rupiah | null | undefined;
  /** Setor/tarik modal trading: transfer dengan arah dan dompet trading terkunci (S12-TR4). */
  preset?: CatatPreset | undefined;
  /**
   * Buka sebagai transfer antar ruang dengan tujuan sudah terisi (`Setor` di kartu Tujuan Bersama,
   * ruang sumber = `ruang`). Berbeda dari `preset`: tidak ada yang terkunci, jenis dan tujuan
   * tetap bisa diganti, dan dompet sumber awal = dompet biasa pertama (operasional lebih dulu).
   */
  initialTransfer?: { toRuang: Ruang; counterAccountId: string } | undefined;
}

/** Galat yang terikat ke satu kolom (S6-C5, S15-TR15): kode → nama kolom server. */
const FIELD_OF: Partial<
  Record<LedgerErrorCode, 'occurred_on' | 'account_id' | 'category_id' | 'trip_id'>
> = {
  before_opening: 'occurred_on',
  account_archived: 'account_id',
  category_archived: 'category_id',
  trip_archived: 'trip_id',
  trip_entry_invalid: 'trip_id',
};

export type FieldCode =
  | 'before_opening'
  | 'account_archived'
  | 'category_archived'
  | 'trip_archived'
  | 'trip_entry_invalid'
  // Ubah: `Tidak diganti` ditolak karena talangan sudah punya reimburse hidup.
  | 'reimbursement_exists';

/**
 * Jenis galat simpan tanpa bingkai sendiri (keputusan controller, s6-bingkai.md "Tambahan
 * salinan"): `network` = S6-C2; `not_found` tanpa Coba lagi; lainnya = kendala server.
 */
export type GalatKind = 'network' | 'server' | 'not_found';
/** Galat Catat (S7): `GalatKind` ditambah dua galat transfer antar ruang (S7-C1) tanpa Coba lagi. */
export type CatatGalatKind =
  | GalatKind
  | 'cross_space_not_allowed'
  | 'cross_space_kantor'
  | 'split_needs_partner'
  // S14: aset tidak bisa minus (balapan dengan tab lain; sumber aset dijaga di klien juga).
  | 'asset_negative'
  // FE-01: aplikasi dari rilis lama; "Muat ulang" menggantikan "Coba lagi".
  | 'stale';

/** Dompet tujuan di ruang lain (S7-C1): dimuat saat halaman "Ruang lain…" dibuka. */
export interface CrossTargets {
  /** Ruang tujuan = kebalikan ruang sheet. */
  target: Ruang;
  status: 'idle' | 'loading' | 'ready' | 'error';
  accounts: AccountVM[];
}

/** Dompet Pribadi pembayar patungan (S12-CT1): dimuat malas saat toggle pertama kali menyala. */
export interface PersonalWallets {
  status: 'idle' | 'loading' | 'ready' | 'error';
  accounts: AccountVM[];
}

/** Dompet Pribadi yang boleh membayar patungan: aktif, operasional/tabungan (sama dengan DB). */
const payerOk = (a: AccountVM) =>
  !a.archived && (a.pocket === 'operasional' || a.pocket === 'tabungan');

const otherRuang = (r: Ruang): Ruang => (r === 'pribadi' ? 'bersama' : 'pribadi');

function usable(o: CatatOptions | null, hidden: ReadonlySet<string>): AccountVM[] {
  return (o?.accounts ?? []).filter((a) => !a.archived && !hidden.has(a.id));
}

/**
 * Dompet biasa: bukan Kantor, bukan Trading (pemilih setor/tarik modal, S12-TR4), dan bukan aset
 * (isi/cairkan aset memilih dompet biasa di sisi lawan, S14-AS5).
 */
const ordinary = (a: AccountVM) =>
  a.pocket !== 'kantor' && a.pocket !== 'trading' && a.pocket !== 'aset';

/** Dompet yang bisa jadi sumber/tujuan pencatatan biasa: bukan Trading dan bukan aset (S14). */
const spendable = (a: AccountVM) => a.pocket !== 'trading' && a.pocket !== 'aset';

/** Dompet saham hanya berubah lewat Beli/Jual saham (S14): tidak pernah di pemilih transfer. */
const isStock = (a: AccountVM) => a.pocket === 'aset' && a.assetKind === 'saham';

/** Preset yang mengunci dompet halaman sebagai TUJUAN (Setor modal, Isi aset). */
const intoPreset = (p: CatatPreset | undefined) => p?.kind === 'setor' || p?.kind === 'isi';

/**
 * `defaultAccountId` dari sumber; lalu operasional pertama; lalu dompet pertama. Dompet Trading
 * tidak pernah bawaan (bukan sumber pengeluaran/pemasukan); hanya Trading yang ada = kosong.
 */
function defaultAccountId(o: CatatOptions): string {
  const accounts = usable(o, new Set()).filter(spendable);
  if (o.defaultAccountId !== undefined && accounts.some((a) => a.id === o.defaultAccountId)) {
    return o.defaultAccountId;
  }
  return accounts.find((a) => a.pocket === 'operasional')?.id ?? accounts[0]?.id ?? '';
}

/** Dompet awal sheet setor/tarik: dompet biasa pertama (operasional lebih dulu) di sisi lawan. */
function presetDraft(
  o: CatatOptions,
  preset: CatatPreset,
): Pick<CatatDraft, 'accountId' | 'counterAccountId'> {
  const other = usable(o, new Set()).filter(ordinary);
  const pick = (other.find((a) => a.pocket === 'operasional') ?? other[0])?.id;
  if (intoPreset(preset)) {
    return { accountId: pick ?? '', counterAccountId: preset.account.id };
  }
  return {
    accountId: preset.account.id,
    ...(pick === undefined ? {} : { counterAccountId: pick }),
  };
}

/** Sumber awal transfer antar ruang: dompet biasa pertama (operasional lebih dulu); tidak ada = kosong. */
function transferSourceId(o: CatatOptions): string {
  const own = usable(o, new Set()).filter(ordinary);
  return (own.find((a) => a.pocket === 'operasional') ?? own[0])?.id ?? '';
}

function clear(
  d: CatatDraft,
  fields: {
    category?: boolean;
    /** Tujuan transfer, termasuk pilihan antar ruang dan catatan Bersama. */
    counter?: boolean;
    description?: boolean;
    reimbursable?: boolean;
    sharedNote?: boolean;
    /** Bagi tagihan (S12-CT1). */
    split?: boolean;
    /** Trip (S15-TR14). */
    trip?: boolean;
  },
): CatatDraft {
  const next = { ...d };
  if (fields.category === true) delete next.categoryId;
  if (fields.counter === true) {
    delete next.counterAccountId;
    delete next.toRuang;
    delete next.sharedNote;
  }
  if (fields.description === true) delete next.description;
  if (fields.reimbursable === true) delete next.reimbursable;
  if (fields.sharedNote === true) delete next.sharedNote;
  if (fields.split === true) delete next.split;
  if (fields.trip === true) delete next.tripId;
  return next;
}

/** Saldo cukup untuk draf ini (pemasukan tidak pernah mengurangi saldo). */
function enough(d: CatatDraft, account: AccountVM | undefined): boolean {
  if (d.type === 'income' || account === undefined || d.amount === null) return true;
  return d.amount <= account.balance;
}

/** Layout effect di klien; `useEffect` di server (tanpa peringatan SSR). */
const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

export function useCatat({
  source,
  today,
  ruang,
  hourWIB,
  initialAmount,
  preset,
  initialTransfer,
}: UseCatatArgs) {
  const [hour] = useState(() => hourWIB ?? Number(nowTimeWIB().slice(0, 2)));
  // Opsi ruang awal dimuat di efek (bukan di initializer state): sumber nyata memicu Server Action,
  // dan initializer StrictMode berjalan dua kali. Sumber sinkron (prototipe) terisi di layout effect,
  // sebelum cat pertama, sehingga tidak ada kedipan keadaan memuat.
  const [opts, setOpts] = useState<CatatOptions | null>(null);
  const [draft, setDraft] = useState<CatatDraft>(() => ({
    type: preset === undefined && initialTransfer === undefined ? 'expense' : 'transfer',
    amount: initialAmount ?? null,
    accountId: '',
    ...(initialTransfer === undefined
      ? {}
      : { toRuang: initialTransfer.toRuang, counterAccountId: initialTransfer.counterAccountId }),
    date: today,
    dateChosen: false,
    ruang,
    clientId: newClientId(),
  }));
  // Draf terbaru untuk callback asinkron (hasil baca struk tiba sesudah render lama).
  const draftRef = useRef(draft);
  useEffect(() => {
    draftRef.current = draft;
  });
  const [chips, setChips] = useState<CategoryVM[]>([]);
  const [status, setStatus] = useState<CatatStatus>('idle');
  const [fieldCode, setFieldCode] = useState<FieldCode | null>(null);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set());
  const [hiddenCategories, setHiddenCategories] = useState<ReadonlySet<string>>(() => new Set());
  const [hiddenTrips, setHiddenTrips] = useState<ReadonlySet<string>>(() => new Set());
  const [archivedCategoryId, setArchivedCategoryId] = useState<string | null>(null);
  const [archivedTripName, setArchivedTripName] = useState<string | null>(null);
  const [tripSuggested, setTripSuggested] = useState(false);
  const [galatKind, setGalatKind] = useState<CatatGalatKind | null>(null);
  const [switchFailed, setSwitchFailed] = useState<Ruang | null>(null);
  // Dompet tujuan antar ruang: dimuat malas, dibuang saat ruang sumber berganti.
  const [cross, setCross] = useState<CrossTargets>(() => ({
    target: otherRuang(ruang),
    status: 'idle',
    accounts: [],
  }));
  const crossSeq = useRef(0);
  // Dompet Pribadi untuk toggle `Dibayar dari dompet pribadi` (S12-CT1), dimuat malas.
  const [personal, setPersonal] = useState<PersonalWallets>({ status: 'idle', accounts: [] });
  const personalSeq = useRef(0);

  // Ref, bukan state: klik ganda dalam satu tick (sebelum render ulang) tetap satu permintaan.
  const busy = useRef(false);
  const allowNegative = useRef(false);
  const optsSeq = useRef(0);
  const chipsSeq = useRef(0);
  // Jenis & tanggal terbaru untuk jawaban opsi yang tiba terlambat (state di closure bisa basi).
  const typeRef = useRef<CatatType>(
    preset === undefined && initialTransfer === undefined ? 'expense' : 'transfer',
  );
  const dateRef = useRef<IsoDate>(today);
  // Saran awal K9 berhenti setelah pengguna menyentuh pemilih Trip (memilih, mengganti, atau Lepas).
  const tripTouched = useRef(false);

  const requestChips = (r: Ruang, type: CatatType) => {
    const seq = ++chipsSeq.current;
    if (type === 'transfer') {
      setChips([]);
      return;
    }
    const got = source.chips(r, type, hour);
    if (!isPromise(got)) {
      setChips(got);
      return;
    }
    setChips([]);
    got.then(
      (c) => {
        if (seq === chipsSeq.current) setChips(c);
      },
      () => {
        if (seq === chipsSeq.current) setChips([]);
      },
    );
  };

  /** Opsi ruang tiba (Promise atau sinkron): dompet bawaan, saran trip K9, lalu chip. */
  const receive = (r: Ruang, o: CatatOptions) => {
    setOpts(o);
    const picked =
      preset !== undefined
        ? presetDraft(o, preset).accountId
        : initialTransfer !== undefined
          ? transferSourceId(o)
          : defaultAccountId(o);
    const pickedAccount = o.accounts.find((a) => a.id === picked);
    const eligibleTrip =
      typeRef.current === 'expense' && preset === undefined && pickedAccount?.pocket !== 'kantor';
    const suggested =
      !tripTouched.current && eligibleTrip ? suggestTrip(o.trips ?? [], dateRef.current) : null;
    setTripSuggested(suggested !== null);
    setDraft((d) => {
      if (d.ruang !== r) return d;
      const base = {
        ...d,
        ...(preset === undefined ? { accountId: picked } : presetDraft(o, preset)),
      };
      if (suggested !== null) return { ...base, tripId: suggested.id };
      return tripTouched.current ? base : clear(base, { trip: true });
    });
    requestChips(r, typeRef.current);
  };

  const started = useRef(false);
  useIsoLayoutEffect(() => {
    // Efek ganda StrictMode (pasang, lepas, pasang) tetap satu permintaan.
    if (started.current) return;
    started.current = true;
    const got = source.options(ruang);
    const seq = optsSeq.current;
    if (!isPromise(got)) {
      receive(ruang, got);
      return;
    }
    got.then(
      (o) => {
        if (seq === optsSeq.current) receive(ruang, o);
      },
      () => {
        if (seq === optsSeq.current) setOpts({ accounts: [], categories: [] });
      },
    );
    // Sekali per pemasangan hook (guard `started` menahan efek ganda StrictMode); sumber dan ruang
    // awal sengaja tidak jadi dependensi.
  }, []);

  const loading = opts === null;
  const saving = status === 'menyimpan';
  const accounts = usable(opts, hidden);
  const selectedAccount = opts?.accounts.find((a) => a.id === draft.accountId);
  // Bagi tagihan (S12-CT1): hanya pengeluaran Bersama dengan dua anggota (`options.split`).
  const splitAvailable =
    draft.ruang === 'bersama' &&
    draft.type === 'expense' &&
    opts?.split !== undefined &&
    preset === undefined;
  const personalAccounts = personal.accounts.filter((a) => !hidden.has(a.id));
  const splitAccount =
    draft.split === undefined
      ? undefined
      : personalAccounts.find((a) => a.id === draft.split?.accountId);
  // Dompet yang saldonya berkurang: dompet Pribadi pembayar bila dibagi, selain itu dompet terpilih.
  const payerAccount = draft.split === undefined ? selectedAccount : splitAccount;
  // Setor modal/Isi aset: tujuan hanya dompet halaman ini; Tarik modal/Cairkan: sumber hanya dompet itu.
  const lockedTo = intoPreset(preset) ? preset?.account.id : undefined;
  const destinations =
    preset === undefined
      ? accounts.filter((a) => a.id !== draft.accountId && !isStock(a))
      : accounts.filter((a) => (lockedTo === undefined ? ordinary(a) : a.id === lockedTo));
  // Dompet Kantor dan Trading tidak pernah ikut antar ruang (S7-C1; modal hanya satu ruang): bukan
  // sumber bila tujuan di ruang lain. Trading juga bukan sumber pengeluaran/pemasukan (S12-TR4).
  const isCross = draft.toRuang !== undefined;
  const sourceAccounts =
    preset !== undefined
      ? accounts.filter((a) => (intoPreset(preset) ? ordinary(a) : a.id === preset.account.id))
      : isCross
        ? accounts.filter(ordinary)
        : draft.type === 'transfer'
          ? accounts.filter((a) => !isStock(a))
          : accounts.filter(spendable);
  const crossBlocked = selectedAccount?.pocket === 'kantor';
  const crossAccount = isCross
    ? cross.accounts.find((a) => a.id === draft.counterAccountId)
    : undefined;
  // Tujuan transfer: dompet ruang ini atau dompet di ruang lain. Server menolak tanggal sebelum
  // salah satu dari kedua dompet dibuka, jadi pemilih tanggal ikut tanggal buka yang lebih akhir.
  const counterAccount =
    draft.type !== 'transfer'
      ? undefined
      : isCross
        ? crossAccount
        : accounts.find((a) => a.id === draft.counterAccountId);
  const sharedNoteVisible = draft.type === 'transfer' && isCross;
  // Talangan (S7-C2): hanya pengeluaran Pribadi dari dompet bukan Kantor (Kantor sudah x_kantor).
  const canReimburse =
    draft.type === 'expense' && draft.ruang === 'pribadi' && selectedAccount?.pocket !== 'kantor';
  // Pemilih Trip (S15-TR14): hanya pengeluaran biasa non-Kantor non-talangan (patungan Bersama boleh, K6).
  const canTrip =
    draft.type === 'expense' &&
    draft.reimbursable !== true &&
    preset === undefined &&
    (draft.split !== undefined || selectedAccount?.pocket !== 'kantor');
  const tripOptions = (opts?.trips ?? []).filter((t) => !hiddenTrips.has(t.id));
  const selectedTrip =
    draft.tripId === undefined ? null : (opts?.trips?.find((t) => t.id === draft.tripId) ?? null);
  const allCategories = (opts?.categories ?? [])
    .filter(
      (c) =>
        !c.archived &&
        !hiddenCategories.has(c.id) &&
        draft.type !== 'transfer' &&
        c.type === draft.type,
    )
    .sort((a, b) => a.name.localeCompare(b.name, 'id'));

  const hasAmount = draft.amount !== null && draft.amount > 0;
  const valid =
    !loading &&
    hasAmount &&
    (draft.split === undefined ? draft.accountId !== '' : draft.split.accountId !== '') &&
    (draft.type === 'transfer'
      ? draft.counterAccountId !== undefined
      : draft.categoryId !== undefined);
  // Aset tidak bisa minus (S14-AS5): sumber aset dengan nominal di atas nilainya = tidak bisa disimpan.
  const assetShort =
    draft.type === 'transfer' &&
    selectedAccount?.pocket === 'aset' &&
    draft.amount !== null &&
    draft.amount > selectedAccount.balance
      ? selectedAccount
      : undefined;
  // Batas server (private.check_amount): di atasnya jawabannya "kendala di server", jadi cegah di klien.
  const amountTooBig = draft.amount !== null && draft.amount > MAX_AMOUNT;
  const canSave =
    valid && !saving && galatKind !== 'not_found' && assetShort === undefined && !amountTooBig;

  const toIdle = () => {
    setStatus('idle');
    setFieldCode(null);
    setGalatKind(null);
  };

  /** Isian dikunci selama menyimpan (S6-C1). */
  const update = (patch: (d: CatatDraft) => CatatDraft) => {
    if (busy.current) return;
    setDraft(patch);
  };

  const setAmount = (amount: Rupiah | null) => {
    if (busy.current) return;
    // Bagian pasangan yang melebihi nominal baru dibuang (kembali sama rata), bukan dikirim tak sah.
    update((d) => ({
      ...d,
      amount,
      ...(d.split?.partnerShare !== undefined && (amount === null || d.split.partnerShare > amount)
        ? { split: { accountId: d.split.accountId } }
        : {}),
    }));
    if (status === 'saldo_kurang' && enough({ ...draft, amount }, payerAccount)) toIdle();
    if (galatKind === 'asset_negative') toIdle();
  };
  const setCategory = (categoryId: string) => {
    if (busy.current) return;
    update((d) => ({ ...d, categoryId }));
    if (status === 'field' && fieldCode === 'category_archived') toIdle();
  };
  const setAccount = (accountId: string) => {
    if (busy.current) return;
    const next = opts?.accounts.find((a) => a.id === accountId);
    const isKantor = next?.pocket === 'kantor';
    update((d) =>
      clear(
        { ...d, accountId },
        {
          // Tujuan satu ruang yang sama dengan sumber baru gugur; Kantor memutus antar ruang dan trip.
          counter:
            (d.toRuang === undefined && d.counterAccountId === accountId) ||
            (d.toRuang !== undefined &&
              (isKantor || next?.pocket === 'trading' || next?.pocket === 'aset')),
          reimbursable: isKantor,
          trip: isKantor,
        },
      ),
    );
    if (isKantor) setTripSuggested(false);
    if (galatKind === 'cross_space_kantor') toIdle();
    if (
      status === 'field' &&
      (fieldCode === 'account_archived' ||
        (isKantor && (fieldCode === 'trip_archived' || fieldCode === 'trip_entry_invalid')))
    ) {
      toIdle();
    }
    if (status === 'saldo_kurang' && draft.split === undefined && enough(draft, next)) toIdle();
  };
  const dropCrossError = () => {
    if (galatKind === 'cross_space_not_allowed' || galatKind === 'cross_space_kantor') toIdle();
  };
  /** Tujuan di ruang yang sama: melepas pilihan antar ruang (dan catatan Bersama). */
  const setCounterAccount = (counterAccountId: string) => {
    if (busy.current) return;
    update((d) => {
      const next = clear(d, { counter: true });
      return { ...next, counterAccountId };
    });
    dropCrossError();
  };
  /** Muat dompet tujuan di ruang lain (halaman "Ruang lain…"); aman dipanggil ulang setelah galat. */
  const loadCrossTargets = () => {
    const target = otherRuang(draft.ruang);
    if (cross.status === 'ready' && cross.target === target) return;
    const seq = ++crossSeq.current;
    let got: AccountVM[] | Promise<AccountVM[]>;
    try {
      got = source.spaceTransferTargets(target);
    } catch {
      setCross({ target, status: 'error', accounts: [] });
      return;
    }
    if (!isPromise(got)) {
      setCross({ target, status: 'ready', accounts: got });
      return;
    }
    setCross({ target, status: 'loading', accounts: [] });
    got.then(
      (accounts) => {
        if (seq === crossSeq.current) setCross({ target, status: 'ready', accounts });
      },
      () => {
        if (seq === crossSeq.current) setCross({ target, status: 'error', accounts: [] });
      },
    );
  };
  // Setor ke tujuan: nama dompet tujuan di ruang lain perlu terisi sebelum sheet digambar penuh.
  const crossPreloaded = useRef(false);
  useIsoLayoutEffect(() => {
    if (initialTransfer === undefined || crossPreloaded.current) return;
    crossPreloaded.current = true;
    loadCrossTargets();
    // Sekali per pemasangan (guard menahan efek ganda StrictMode).
  }, []);
  /** Pilih dompet tujuan di ruang lain: `toRuang` = ruang tujuan, catatan Bersama dipertahankan. */
  const setCrossTarget = (counterAccountId: string) => {
    if (busy.current) return;
    update((d) => ({ ...d, counterAccountId, toRuang: cross.target }));
    dropCrossError();
  };
  const setSharedNote = (sharedNote: string) => {
    update((d) => (sharedNote === '' ? clear(d, { sharedNote: true }) : { ...d, sharedNote }));
  };
  const setReimbursable = (on: boolean) => {
    if (busy.current) return;
    update((d) => {
      const allowed =
        d.type === 'expense' &&
        d.ruang === 'pribadi' &&
        opts?.accounts.find((a) => a.id === d.accountId)?.pocket !== 'kantor';
      if (on && allowed) return { ...clear(d, { trip: true }), reimbursable: true };
      return clear(d, { reimbursable: true });
    });
    if (on) {
      setTripSuggested(false);
      if (
        status === 'field' &&
        (fieldCode === 'trip_archived' || fieldCode === 'trip_entry_invalid')
      ) {
        toIdle();
      }
    }
  };
  /** Muat dompet Pribadi (sekali; ulang setelah galat) dan isi dompet bawaan toggle. */
  const loadPersonal = () => {
    if (personal.status === 'ready' || personal.status === 'loading') return;
    const seq = ++personalSeq.current;
    const arrived = (o: CatatOptions) => {
      const accounts = o.accounts.filter(payerOk);
      setPersonal({ status: 'ready', accounts });
      const pick = (accounts.find((a) => a.pocket === 'operasional') ?? accounts[0])?.id ?? '';
      setDraft((d) =>
        d.split?.accountId === '' ? { ...d, split: { ...d.split, accountId: pick } } : d,
      );
    };
    let got: CatatOptions | Promise<CatatOptions>;
    try {
      got = source.options('pribadi');
    } catch {
      setPersonal({ status: 'error', accounts: [] });
      return;
    }
    if (!isPromise(got)) {
      arrived(got);
      return;
    }
    setPersonal({ status: 'loading', accounts: [] });
    got.then(
      (o) => {
        if (seq === personalSeq.current) arrived(o);
      },
      () => {
        if (seq === personalSeq.current) setPersonal({ status: 'error', accounts: [] });
      },
    );
  };
  /** Sakelar `Dibayar dari dompet pribadi`: menyala = dompet Pribadi pembayar + bagian sama rata. */
  const setSplit = (on: boolean) => {
    if (busy.current || (on && !splitAvailable)) return;
    const pick =
      personal.status === 'ready'
        ? ((personalAccounts.find((a) => a.pocket === 'operasional') ?? personalAccounts[0])?.id ??
          '')
        : '';
    update((d) => (on ? { ...d, split: { accountId: pick } } : clear(d, { split: true })));
    if (status === 'saldo_kurang' || (status === 'galat' && galatKind === 'split_needs_partner')) {
      toIdle();
    }
    if (on) loadPersonal();
  };
  const setSplitAccount = (accountId: string) => {
    if (busy.current) return;
    update((d) => (d.split === undefined ? d : { ...d, split: { ...d.split, accountId } }));
    if (status === 'field' && fieldCode === 'account_archived') toIdle();
    if (
      status === 'saldo_kurang' &&
      enough(
        draft,
        personalAccounts.find((a) => a.id === accountId),
      )
    ) {
      toIdle();
    }
  };
  /** Bagian anggota lain (CT2); kosong = sama rata. */
  const setPartnerShare = (partnerShare: Rupiah | undefined) => {
    if (busy.current) return;
    update((d) =>
      d.split === undefined
        ? d
        : {
            ...d,
            split: {
              accountId: d.split.accountId,
              ...(partnerShare === undefined ? {} : { partnerShare }),
            },
          },
    );
  };
  const setDate = (date: IsoDate) => {
    if (busy.current) return;
    dateRef.current = date;
    const shouldSuggest = !tripTouched.current && canTrip && opts !== null;
    const suggested = shouldSuggest ? suggestTrip(tripOptions, date) : null;
    if (shouldSuggest) setTripSuggested(suggested !== null);
    update((d) => {
      const next = { ...d, date, dateChosen: true };
      if (!shouldSuggest) return next;
      return suggested === null ? clear(next, { trip: true }) : { ...next, tripId: suggested.id };
    });
    if (status === 'field' && fieldCode === 'before_opening') toIdle();
  };
  const setTrip = (tripId: string | null) => {
    if (busy.current) return;
    tripTouched.current = true;
    setTripSuggested(false);
    update((d) => (tripId === null ? clear(d, { trip: true }) : { ...d, tripId }));
    if (
      status === 'field' &&
      (fieldCode === 'trip_archived' || fieldCode === 'trip_entry_invalid')
    ) {
      toIdle();
    }
  };
  const setDescription = (description: string) => {
    update((d) => (description === '' ? clear(d, { description: true }) : { ...d, description }));
  };
  const setType = (type: CatatType) => {
    if (busy.current) return;
    typeRef.current = type;
    update((d) => {
      const next = clear(
        { ...d, type },
        {
          category: true,
          counter: true,
          reimbursable: true,
          split: true,
          trip: type !== 'expense',
        },
      );
      // Trading dan aset hanya sumber/tujuan transfer: jenis lain memindahkan dompet ke bawaan.
      const current = opts?.accounts.find((a) => a.id === d.accountId);
      return type !== 'transfer' && opts !== null && current !== undefined && !spendable(current)
        ? { ...next, accountId: defaultAccountId(opts) }
        : next;
    });
    if (type !== 'expense') setTripSuggested(false);
    dropCrossError();
    if (
      status === 'saldo_kurang' ||
      (status === 'field' &&
        (fieldCode === 'category_archived' ||
          (type !== 'expense' &&
            (fieldCode === 'trip_archived' || fieldCode === 'trip_entry_invalid'))))
    ) {
      toIdle();
    }
    requestChips(draft.ruang, type);
  };

  /**
   * Isi draf dari hasil baca struk (foto). Hanya mengisi kolom yang MASIH KOSONG: nominal, kategori,
   * tanggal (belum dipilih), dan keterangan yang sudah diketik atau dipilih orang tidak ditimpa
   * diam-diam; yang tidak ditimpa dikembalikan di `kept` supaya UI memberi tahu. Dompet tidak diisi
   * dari struk. Tidak pernah menyimpan.
   */
  const applyReceipt = (preview: ReceiptReadPreview): ReceiptApplied => {
    const none: ReceiptApplied = { filled: [], kept: [] };
    if (busy.current || preset !== undefined || typeRef.current !== 'expense') return none;
    const cur = draftRef.current;
    const category =
      preview.categoryId === null
        ? undefined
        : (opts?.categories ?? []).find(
            (cat) =>
              cat.id === preview.categoryId &&
              !cat.archived &&
              !hiddenCategories.has(cat.id) &&
              cat.type === 'expense',
          );
    const filled: ReceiptApplied['filled'][number][] = [];
    const kept: ReceiptApplied['kept'][number][] = [];
    const mark = (field: ReceiptApplied['filled'][number], empty: boolean, has: boolean) => {
      if (!has) return false;
      (empty ? filled : kept).push(field);
      return empty;
    };
    const fillAmount = mark('amount', cur.amount === null || cur.amount === 0, true);
    const fillCategory = mark('category', cur.categoryId === undefined, category !== undefined);
    const fillDate = mark('date', !cur.dateChosen, preview.occurredOn !== null);
    const fillNote = mark(
      'description',
      cur.description === undefined || cur.description === '',
      preview.description !== '',
    );
    update((d) => {
      const next = { ...d };
      if (fillAmount && (d.amount === null || d.amount === 0)) next.amount = preview.amount;
      if (fillCategory && d.categoryId === undefined && category !== undefined) {
        next.categoryId = category.id;
      }
      if (fillDate && !d.dateChosen && preview.occurredOn !== null) {
        next.date = preview.occurredOn;
        next.dateChosen = true;
      }
      if (fillNote && (d.description === undefined || d.description === '')) {
        next.description = preview.description;
      }
      return next;
    });
    if (fillDate && preview.occurredOn !== null) dateRef.current = preview.occurredOn;
    if (status !== 'idle' && galatKind !== 'not_found') toIdle();
    return { filled, kept };
  };

  /**
   * Isi draf dari hasil pratinjau Catat teks bebas (S17). Tidak pernah menyimpan otomatis:
   * hanya memperbarui kolom yang sah untuk ruang aktif agar pengguna meninjau lalu menekan Simpan.
   */
  const applyParsed = (preview: FreeTextPreview) => {
    if (busy.current || preset !== undefined) return;
    const prevType = typeRef.current;
    typeRef.current = preview.type;
    const nextDate = preview.occurredOn ?? dateRef.current;
    if (preview.occurredOn !== null) {
      dateRef.current = preview.occurredOn;
    }

    const validAccount =
      preview.accountId !== null
        ? accounts.find((a) => a.id === preview.accountId && spendable(a))
        : undefined;
    const validCategory =
      preview.categoryId !== null
        ? (opts?.categories ?? []).find(
            (cat) =>
              cat.id === preview.categoryId &&
              !cat.archived &&
              !hiddenCategories.has(cat.id) &&
              cat.type === preview.type,
          )
        : undefined;

    const targetAccountId = validAccount?.id ?? draft.accountId;
    const targetAccount = opts?.accounts.find((a) => a.id === targetAccountId);
    const eligibleTrip = preview.type === 'expense' && targetAccount?.pocket !== 'kantor';
    const suggested =
      !tripTouched.current && eligibleTrip && opts !== null
        ? suggestTrip(tripOptions, nextDate)
        : null;
    if (!tripTouched.current) setTripSuggested(suggested !== null);

    update((d) => {
      const base = clear(
        {
          ...d,
          type: preview.type,
          amount: preview.amount,
          accountId:
            validAccount !== undefined
              ? validAccount.id
              : opts !== null && targetAccount !== undefined && !spendable(targetAccount)
                ? defaultAccountId(opts)
                : d.accountId,
          ...(preview.occurredOn !== null ? { date: preview.occurredOn, dateChosen: true } : {}),
        },
        {
          counter: true,
          reimbursable: true,
          split: true,
          category: prevType !== preview.type || validCategory !== undefined,
          description: preview.description !== '',
          trip: !eligibleTrip || (!tripTouched.current && suggested === null),
        },
      );
      return {
        ...base,
        ...(validCategory !== undefined ? { categoryId: validCategory.id } : {}),
        ...(preview.description !== '' ? { description: preview.description } : {}),
        ...(suggested !== null ? { tripId: suggested.id } : {}),
      };
    });

    if (status !== 'idle' && galatKind !== 'not_found') toIdle();
    if (prevType !== preview.type) {
      requestChips(draft.ruang, preview.type);
    }
  };

  /**
   * Dompet dan kategori ruang lama tidak sah di ruang baru; nominal tetap. Ruang baru = niat baru,
   * jadi clientId baru. Opsi ruang tujuan diminta dari sumber (mode nyata: action, data ruang itu saja).
   */
  const switchRuang = (next: Ruang) => {
    if (busy.current) return;
    const prev = {
      ruang: draft.ruang,
      accountId: draft.accountId,
      tripId: draft.tripId,
      tripTouched: tripTouched.current,
      tripSuggested,
      clientId: draft.clientId,
      opts,
      hidden,
      hiddenCategories,
      hiddenTrips,
    };
    const seq = ++optsSeq.current;
    // `not_found` bertahan sampai sheet ditutup: pindah ruang tidak membuka Simpan diam-diam.
    if (galatKind !== 'not_found') toIdle();
    setSwitchFailed(null);
    setHidden(new Set());
    setHiddenCategories(new Set());
    setHiddenTrips(new Set());
    setArchivedTripName(null);
    tripTouched.current = false;
    setTripSuggested(false);
    const got = source.options(next);
    // Tujuan antar ruang dihitung dari ruang sumber: dibuang, dimuat ulang bila dibuka lagi.
    crossSeq.current++;
    setCross({ target: otherRuang(next), status: 'idle', accounts: [] });
    const reset = (accountId: string, suggestedTripId?: string) => {
      setDraft((d) => {
        const cleaned = clear(
          { ...d, ruang: next, accountId, clientId: newClientId() },
          { category: true, counter: true, reimbursable: true, split: true, trip: true },
        );
        return suggestedTripId === undefined ? cleaned : { ...cleaned, tripId: suggestedTripId };
      });
    };
    if (!isPromise(got)) {
      setOpts(got);
      const picked = defaultAccountId(got);
      const pickedAccount = got.accounts.find((a) => a.id === picked);
      const eligible =
        typeRef.current === 'expense' && preset === undefined && pickedAccount?.pocket !== 'kantor';
      const suggested = eligible ? suggestTrip(got.trips ?? [], dateRef.current) : null;
      setTripSuggested(suggested !== null);
      reset(picked, suggested?.id);
      requestChips(next, typeRef.current);
      return;
    }
    setOpts(null);
    setChips([]);
    reset('');
    got.then(
      (o) => {
        if (seq === optsSeq.current) receive(next, o);
      },
      () => {
        if (seq !== optsSeq.current) return;
        // Gagal memuat ruang tujuan: kembali ke ruang lama; suntingan lain selama memuat tetap.
        setOpts(prev.opts);
        setCross({ target: otherRuang(prev.ruang), status: 'idle', accounts: [] });
        setHidden(prev.hidden);
        setHiddenCategories(prev.hiddenCategories);
        setHiddenTrips(prev.hiddenTrips);
        tripTouched.current = prev.tripTouched;
        setTripSuggested(prev.tripSuggested);
        setDraft((d) => {
          const restored = {
            ...d,
            ruang: prev.ruang,
            accountId: prev.accountId,
            clientId: prev.clientId,
          };
          return prev.tripId === undefined
            ? clear(restored, { trip: true })
            : { ...restored, tripId: prev.tripId };
        });
        requestChips(prev.ruang, typeRef.current);
        setSwitchFailed(next);
      },
    );
  };

  const send = async (clientId: string, negative: boolean): Promise<SaveOutcome | null> => {
    if (busy.current || !valid || galatKind === 'not_found') return null;
    busy.current = true;
    allowNegative.current = negative;
    setStatus('menyimpan');
    setFieldCode(null);
    setGalatKind(null);
    setSwitchFailed(null);
    let out: SaveOutcome;
    try {
      out = await source.save({ ...draft, clientId, allowNegative: negative });
    } catch {
      out = { ok: false, code: 'network' };
    } finally {
      busy.current = false;
    }
    if (out.ok) {
      setStatus('idle');
      // Simpan berikutnya (sheet yang sama) adalah niat baru.
      setDraft((d) => ({ ...d, clientId: newClientId() }));
      return out;
    }
    const field = FIELD_OF[out.code];
    if (out.code === 'saldo_negatif') setStatus('saldo_kurang');
    else if (out.code === 'idem_mismatch') setStatus('idem_mismatch');
    else if (field !== undefined) {
      setStatus('field');
      setFieldCode(out.code as FieldCode);
      if (out.code === 'account_archived') {
        setHidden((h) => new Set([...h, draft.split?.accountId ?? draft.accountId]));
      }
      if (out.code === 'category_archived' && draft.categoryId !== undefined) {
        const archived = draft.categoryId;
        setArchivedCategoryId(archived);
        setHiddenCategories((h) => new Set([...h, archived]));
        setChips((c) => c.filter((x) => x.id !== archived));
        setDraft((d) => clear(d, { category: true }));
      }
      if (out.code === 'trip_archived' && draft.tripId !== undefined) {
        const archivedId = draft.tripId;
        const found = opts.trips?.find((t) => t.id === archivedId);
        setArchivedTripName(found?.name ?? null);
        setHiddenTrips((h) => new Set([...h, archivedId]));
        setTripSuggested(false);
      }
    } else {
      setStatus('galat');
      setGalatKind(
        out.stale === true
          ? 'stale'
          : out.code === 'network' ||
              out.code === 'not_found' ||
              out.code === 'cross_space_not_allowed' ||
              out.code === 'cross_space_kantor' ||
              out.code === 'asset_negative'
            ? out.code
            : out.code === 'split_needs_partner' || out.code === 'split_shared_only'
              ? 'split_needs_partner'
              : 'server',
      );
    }
    return out;
  };

  /** Simpan biasa (tanpa saldo negatif). Tidak berbuat apa-apa selama menyimpan. */
  const save = () => send(draft.clientId, false);
  /** "Coba lagi" (S6-C2): clientId yang sama, jadi server mengembalikan entri yang sama bila sudah tercatat. */
  const retry = () => {
    if (galatKind === 'stale') {
      // Isian sudah dicadangkan sebelum dikirim; sesudah dimuat ulang sheet menawarkan melanjutkannya.
      window.location.reload();
      return Promise.resolve(null);
    }
    return galatKind === 'not_found'
      ? Promise.resolve(null)
      : send(draft.clientId, allowNegative.current);
  };
  /** "Tetap simpan" (S6-C3): clientId sama, `allowNegative`. */
  const saveAnyway = () => send(draft.clientId, true);
  /** "Simpan sebagai catatan baru" (S6-C4): satu-satunya jalan (selain pindah ruang) ke clientId baru. */
  const saveAsNew = () => {
    if (busy.current || galatKind === 'not_found') return Promise.resolve(null);
    const id = newClientId();
    setDraft((d) => ({ ...d, clientId: id }));
    return send(id, allowNegative.current);
  };

  /** Pulihkan isian cadangan (FE-01): hanya ruang yang sama dan dompet yang masih ada. */
  const restore = (d: CatatDraft): boolean => {
    if (busy.current || d.ruang !== draft.ruang) return false;
    if (opts?.accounts.some((a) => a.id === d.accountId) !== true) return false;
    setDraft(d);
    toIdle();
    return true;
  };

  const archivedAccount =
    fieldCode === 'account_archived'
      ? opts?.accounts.find((a) => a.id === draft.accountId)
      : undefined;

  const archivedCategory =
    fieldCode === 'category_archived' && archivedCategoryId !== null
      ? opts?.categories.find((c) => c.id === archivedCategoryId)
      : undefined;

  return {
    draft,
    chips,
    archivedCategory,
    galatKind,
    allCategories,
    accounts,
    selectedAccount,
    archivedAccount,
    destinations,
    sourceAccounts,
    cross,
    crossAccount,
    crossBlocked,
    sharedNoteVisible,
    canReimburse,
    canTrip,
    tripOptions,
    selectedTrip,
    tripSuggested,
    archivedTripName,
    splitAvailable,
    splitPeople: opts?.split,
    personal: { ...personal, accounts: personalAccounts },
    payerAccount,
    counterAccount,
    loadPersonal,
    setSplit,
    setSplitAccount,
    setPartnerShare,
    loadCrossTargets,
    setCrossTarget,
    setSharedNote,
    setReimbursable,
    setTrip,
    canSave,
    assetShort,
    amountTooBig,
    loading,
    status,
    field: fieldCode === null ? null : (FIELD_OF[fieldCode] ?? null),
    fieldCode,
    switchFailed,
    setAmount,
    setCategory,
    setAccount,
    setCounterAccount,
    setDate,
    setDescription,
    setType,
    applyParsed,
    applyReceipt,
    switchRuang,
    save,
    retry,
    saveAnyway,
    saveAsNew,
    restore,
  };
}
