'use client';

import { addDays, dayLabel, formatRupiah, type IsoDate, type Rupiah } from '@dompetku/domain';
import {
  lazy,
  Suspense,
  useEffect,
  useId,
  useRef,
  useState,
  type MouseEvent,
  type SyntheticEvent,
} from 'react';
import { Button } from '@/components/ui/button';
import { CategoryIcon } from '@/components/ui/category-icon';
import { Combobox } from '@/components/ui/combobox';
import { FieldLabel } from '@/components/ui/field';
import { IconButton } from '@/components/ui/icon-button';
import { ArrowLeftIcon } from '@/components/ui/icons/arrow-left';
import { BriefcaseIcon } from '@/components/ui/icons/briefcase';
import { ArrowsLeftRightIcon } from '@/components/ui/icons/arrows-left-right';
import { CalendarBlankIcon } from '@/components/ui/icons/calendar-blank';
import { InfoIcon } from '@/components/ui/icons/info';
import { WarningCircleIcon } from '@/components/ui/icons/warning-circle';
import { NotePencilIcon } from '@/components/ui/icons/note-pencil';
import { UserIcon } from '@/components/ui/icons/user';
import { WalletIcon } from '@/components/ui/icons/wallet';
import { MoneyInput } from '@/components/ui/money-input';
import { Sheet } from '@/components/ui/sheet';
import { SpaceTag } from '@/components/ui/space-tag';
import { focusRing } from '@/components/ui/styles';
import { toast } from '@/components/ui/toast';
import type { Ruang } from '@/features/ledger/types';
import { PATUNGAN_COPY, shareNote } from '@/features/ledger/patungan-copy';
import { AppKeypad } from './app-keypad';
import { earliestDate } from './earliest-date';
import {
  accountArchivedText,
  beforeOpeningText,
  categoryArchivedText,
  CATAT_COPY,
  galatText,
  CatatAlert,
  FieldErrorText,
  NoAccountState,
  noCrossSourceText,
  SaldoKurangRow,
  SavingLabel,
  saldoKurangText,
} from './catat-status';
import { CategoryChips } from './category-chips';
import { FREE_TEXT_COPY } from './free-text-copy';
import { assetMoveToast, modalToast, undoOrNotify } from './saved-toast';
import type {
  CatatPreset,
  CatatSource,
  CatatType,
  FreeTextErrorCode,
  FreeTextPreview,
  SaveOutcome,
} from './source';
import { createCatatFlow } from './telemetry';
import { TRIP_PICKER_COPY, TripPickerRow } from './trip-picker';
import { TYPE_TITLE, TypeMenu, TypeMenuButton } from './type-menu';
import { useCatat } from './use-catat';
import { useKeyboardMode } from './use-keyboard-mode';
import { CROSS_COPY, DateMetaSelect, DestinationChips, MetaSelect } from './wallet-picker';

// Halaman "Ruang lain…" (S7-C1) dimuat malas saat diketuk pertama kali: tidak ikut JS muat awal.
const SpaceTargetPage = lazy(() => import('./space-target-page'));
// Halaman `Pembagian · Bersama` (S12-CT2): dimuat malas saat `Ubah pembagian` diketuk.
const SplitSharesPage = lazy(() => import('./split-shares-page'));
// Halaman `Pilih trip · {Ruang}` (S15-TR14): dimuat malas saat baris Trip diketuk.
const TripChoicePage = lazy(() => import('./trip-choice-page'));

/** Salinan tetap S7-C2. */
const TALANGAN_COPY = {
  label: 'Talangan kantor',
  hint: 'Tidak masuk hitungan pribadi. Tercatat di Menunggu reimburse.',
  /** Mode keyboard: satu baris utuh; teks lengkap tetap terbaca lewat `aria-describedby`. */
  hintShort: 'Tidak masuk hitungan pribadi.',
} as const;

/** Petunjuk pembagian di bawah kategori (S12-CT1): sama rata atau bagian anggota lain. */
function splitHint(partnerShare: number | undefined, partner: string): string {
  return partnerShare === undefined
    ? `Dibagi rata dengan ${partner}`
    : shareNote(partner, partnerShare);
}

const NOTE_MAX = 200;
const DESCRIPTION_MAX = 200;
/** Penghitung catatan muncul dari sini (S7-C1). */
const NOTE_COUNT_FROM = 160;

export interface CatatSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Ruang tujuan saat sheet dibuka. */
  ruang: Ruang;
  /** Prototipe: `demoCatatSource`; mode nyata: `realCatatSource` (app/[ruang]/_real). */
  source: CatatSource;
  today: IsoDate;
  keypad: 'os' | 'app';
  /** Ke mana fokus kembali saat sheet ditutup. */
  returnFocus?: HTMLElement | null;
  /** Nominal yang diketik di placeholder sebelum kode sheet termuat. */
  initialAmount?: Rupiah | null;
  /** S6-C6: menutup Catat lalu membuka Tambah dompet di ruang itu. */
  onAddAccount?: (ruang: Ruang) => void;
  /** Jam WIB untuk saran kategori (galeri/tes); bawaan jam sekarang. */
  hourWIB?: number;
  /** Cara sheet dibuka (telemetri ketukan): tombol Catat (bawaan) atau pintasan `c`. */
  via?: 'pointer' | 'shortcut';
  /** Setor/tarik modal trading (S12-TR4): transfer satu ruang dengan arah terkunci. */
  preset?: CatatPreset;
  /** `Setor` di kartu Tujuan Bersama: transfer antar ruang dengan dompet tujuan terisi (tidak terkunci). */
  initialTransfer?: { toRuang: Ruang; counterAccountId: string };
}

/** Salinan final S12-TR4 (modal trading) dan S14-AS5 (isi/cairkan aset; judul memuat nama aset). */
const PRESET_COPY = {
  setor: {
    title: 'Setor modal',
    note: 'Setor modal bukan pengeluaran. Laporan dan anggaran tidak berubah.',
  },
  tarik: { title: 'Tarik modal', note: 'Tarik modal bukan pemasukan.' },
  isi: {
    title: 'Isi',
    note: 'Bukan pengeluaran. Laporan dan anggaran tidak berubah.',
  },
  cairkan: { title: 'Cairkan', note: 'Bukan pemasukan.' },
} as const;

/** Judul preset: aset menyebut namanya (`Isi Emas Antam`), modal trading tidak. */
const presetTitle = (p: NonNullable<CatatSheetProps['preset']>): string =>
  p.kind === 'isi' || p.kind === 'cairkan'
    ? `${PRESET_COPY[p.kind].title} ${p.account.name}`
    : PRESET_COPY[p.kind].title;

/** Aset tampil dengan label jenis di pemilih (`Emas Antam · Aset`, S14-AS5); dompet lain apa adanya. */
const walletLabel = (a: { name: string; pocket: string }): string =>
  a.pocket === 'aset' ? `${a.name} · Aset` : a.name;

/** Hari ini dan 13 hari ke belakang; mencatat ke masa depan tidak ditawarkan. */
const DATE_CHOICES = 14;

const other = (r: Ruang): Ruang => (r === 'pribadi' ? 'bersama' : 'pribadi');

/** Satu sesi = satu kali sheet dibuka: draf dan clientId lahir baru setiap kali dibuka. */
export function CatatSheet(props: CatatSheetProps) {
  const [session, setSession] = useState(0);
  const [wasOpen, setWasOpen] = useState(props.open);
  if (props.open !== wasOpen) {
    setWasOpen(props.open);
    if (props.open) setSession((s) => s + 1);
  }
  return <CatatSession key={session} {...props} />;
}

function CatatSession({
  open,
  onOpenChange,
  ruang,
  source,
  today,
  keypad,
  returnFocus,
  initialAmount,
  onAddAccount,
  hourWIB,
  via = 'pointer',
  preset,
  initialTransfer,
}: CatatSheetProps) {
  const c = useCatat({
    source,
    today,
    ruang,
    initialAmount,
    preset,
    initialTransfer,
    ...(hourWIB === undefined ? {} : { hourWIB }),
  });
  const { draft, status } = c;
  const { ruangLabel } = source;
  // Isian yang belum tersimpan dari sesi sebelumnya (FE-01): dibaca sekali saat sheet dibuka.
  const [offer, setOffer] = useState(() => source.recoverDraft?.() ?? null);

  // Telemetri: satu alur per sheet dibuka. Sesi yang lahir tertutup (sebelum dibuka pertama kali)
  // tidak pernah menjadi alur. Event lewat `source.track` (kirim-dan-lupakan).
  const [live] = useState(open);
  const [flow] = useState(() =>
    createCatatFlow({
      via,
      ruang,
      // `track` dari sumber saat dibuka: sumber nyata tidak menyimpan keadaan di dalamnya.
      track: (e) => {
        source.track?.(e);
      },
    }),
  );
  useEffect(() => {
    if (live) flow.open();
  }, [live, flow]);
  useEffect(() => {
    flow.setRuang(draft.ruang);
  }, [flow, draft.ruang]);
  // Ditutup tanpa simpan (Esc, Tutup, overlay, Tambah dompet): batal; sesudah simpan tidak.
  useEffect(() => {
    if (live && !open) flow.cancel();
  }, [live, open, flow]);
  // Dilepas dari pohon (pindah rute): batal. Ditunda satu tick agar pasang ulang mode ketat
  // React (dev) tidak dihitung sebagai batal.
  const unmountTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    clearTimeout(unmountTimer.current);
    if (!live) return;
    return () => {
      unmountTimer.current = setTimeout(() => {
        flow.cancel();
      }, 0);
    };
  }, [live, flow]);
  const countTap = (e: MouseEvent) => {
    if (e.target instanceof Element) flow.tap({ detail: e.detail, target: e.target });
  };
  const saving = status === 'menyimpan';
  const primaryRef = useRef<HTMLButtonElement>(null);
  const accountRef = useRef<HTMLSelectElement>(null);
  const dateRef = useRef<HTMLSelectElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const alertId = useId();
  const offerId = useId();
  const switchId = useId();
  const saldoId = useId();
  const fieldErrorId = useId();
  const emptyId = useId();
  const amountRef = useRef<HTMLInputElement>(null);
  const noteRef = useRef<HTMLInputElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const titleRef = useRef<HTMLButtonElement>(null);
  const formId = useId();
  const noteId = useId();
  const amountMaxId = useId();
  const hintId = useId();
  const typeHintId = useId();
  const [page, setPage] = useState<'form' | 'kategori' | 'ruang' | 'bagi' | 'trip'>('form');
  const [menuOpen, setMenuOpen] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);
  const freeTextId = useId();
  const [freeText, setFreeText] = useState('');
  const [freeTextBusy, setFreeTextBusy] = useState(false);
  const [freeTextPreview, setFreeTextPreview] = useState<FreeTextPreview | null>(null);
  const [freeTextError, setFreeTextError] = useState<FreeTextErrorCode | null>(null);
  const [freeTextAmount, setFreeTextAmount] = useState<number | undefined>(undefined);
  const parseSeq = useRef(0);
  const readReceipt = source.readReceipt?.bind(source);
  const prepareReceipt = source.prepareReceipt?.bind(source);
  // Komponen malas dari sumber nyata (bukan impor dinamis di sini: manifest chunk prototipe tetap kecil).
  const CatatFoto = source.photoSection;
  // Foto struk yang sudah disiapkan di browser; belum dikirim ke mana pun sampai Simpan (menempel)
  // atau Baca struk (AI). `attaching` mengunci kontrol saat foto diunggah sesudah simpan berhasil.
  const photoRef = useRef<Blob | null>(null);
  const [attaching, setAttaching] = useState(false);
  // Setelah halaman kategori/trip ditutup: fokus kembali ke pemicu yang membukanya.
  const refocus = useRef<'chosen' | 'more' | 'note' | 'cross' | 'bagi' | 'trip' | null>(null);
  const bagiRef = useRef<HTMLButtonElement>(null);
  const tripChipRef = useRef<HTMLButtonElement>(null);
  const splitHintId = useId();
  const crossMoreRef = useRef<HTMLButtonElement>(null);
  const crossSelectedRef = useRef<HTMLButtonElement>(null);
  const sharedNoteId = useId();
  const sharedCountId = useId();
  const reimbId = useId();
  const chipsRef = useRef<HTMLDivElement>(null);
  const compact = useKeyboardMode(open) && keypad === 'os';
  const label = ruangLabel[draft.ruang];
  const audience = source.sharedAudience?.();
  const target = other(draft.ruang);
  const toLabel = draft.toRuang === undefined ? undefined : ruangLabel[draft.toRuang];
  const baseTitle = `${preset === undefined ? TYPE_TITLE[draft.type] : presetTitle(preset)} · ${label}`;
  // Antar ruang: kedua ruang tertulis di judul (S7-C1), bukan hanya lewat warna.
  const title = toLabel === undefined ? baseTitle : `${baseTitle} → ${toLabel}`;

  useEffect(() => {
    const where = refocus.current;
    if (where === null) return;
    refocus.current = null;
    if (where === 'more') moreRef.current?.focus();
    else if (where === 'cross') (crossSelectedRef.current ?? crossMoreRef.current)?.focus();
    else if (where === 'note') noteRef.current?.focus();
    else if (where === 'bagi') bagiRef.current?.focus();
    else if (where === 'trip') tripChipRef.current?.focus();
    else chipsRef.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
  });

  // Jawaban simpan tiba: galat/kunci bentrok/saldo kurang → tombol kaki; galat kolom → kolomnya.
  const lastStatus = useRef(status);
  useEffect(() => {
    const was = lastStatus.current;
    lastStatus.current = status;
    if (was !== 'menyimpan' || status === 'menyimpan') return;
    if (status === 'field' && c.field === 'category_id') {
      // Kategori dilepas: fokus ke chip pertama (titik masuk roving tabindex).
      chipsRef.current?.querySelector<HTMLElement>('[role="radio"]')?.focus();
    } else if (status === 'field' && c.field === 'trip_id') {
      tripChipRef.current?.focus();
    } else if (status === 'galat' && c.galatKind === 'cross_space_not_allowed') {
      (crossSelectedRef.current ?? crossMoreRef.current)?.focus();
    } else if (status === 'galat' && c.galatKind === 'cross_space_kantor') {
      accountRef.current?.focus();
    } else if (status === 'field') {
      (c.field === 'occurred_on' ? dateRef : accountRef).current?.focus();
    } else if (status === 'galat' && c.galatKind === 'not_found') {
      // Tidak ada yang bisa dicoba lagi: fokus ke Tutup (tombol utama nonaktif).
      primaryRef.current
        ?.closest('[role="dialog"]')
        ?.querySelector<HTMLElement>('button[aria-label="Tutup"]')
        ?.focus();
    } else if (status !== 'idle') primaryRef.current?.focus();
  }, [status, c.field, c.galatKind]);

  /** Menutup di tengah simpan menghasilkan toast tanpa sheet: Esc dan Tutup ditahan (S6-C1). */
  const onSheetOpenChange = (next: boolean) => {
    if (!next && saving) return;
    onOpenChange(next);
  };

  /** Tombol kembali HP di halaman dalam sheet: kembali ke formulir, bukan menutup sheet. */
  const backToForm = () => {
    setPage('form');
  };

  const runFreeText = () => {
    if (saving || freeTextBusy || c.loading) return;
    const trimmed = freeText.trim();
    if (trimmed === '') {
      setFreeTextError('empty');
      setFreeTextPreview(null);
      return;
    }
    if (!source.parseFreeText) return;
    const seq = ++parseSeq.current;
    setFreeTextBusy(true);
    setFreeTextError(null);
    void source.parseFreeText(draft.ruang, trimmed).then(
      (out) => {
        if (seq !== parseSeq.current) return;
        setFreeTextBusy(false);
        if (!out.ok) {
          setFreeTextPreview(null);
          setFreeTextError(out.code);
          setFreeTextAmount(out.amount);
          return;
        }
        c.applyParsed(out.preview);
        if (out.preview.description !== '') setNoteOpen(true);
        setFreeTextPreview(out.preview);
      },
      () => {
        if (seq !== parseSeq.current) return;
        setFreeTextBusy(false);
        setFreeTextPreview(null);
        setFreeTextError('network');
      },
    );
  };

  async function submit(e: SyntheticEvent) {
    e.preventDefault();
    // Tombol utama hanya aria-disabled; Enter/klik saat nonaktif tidak mengirim apa pun.
    if (saving || attaching || !c.canSave) return;
    const run =
      status === 'galat'
        ? c.retry
        : status === 'saldo_kurang'
          ? c.saveAnyway
          : status === 'idem_mismatch'
            ? c.saveAsNew
            : c.save;
    const out: SaveOutcome | null = await run();
    if (out?.ok !== true) return;
    flow.saved();
    // Foto menempel SESUDAH simpan berhasil lewat rute struk yang ada. Gagal = transaksi tetap
    // tersimpan dan orang diberi tahu. Satu kali per sesi: simpan ulang tidak menggandakan foto.
    let photoNote = '';
    const photo = photoRef.current;
    if (photo !== null && !isTransfer && preset === undefined && source.attachReceipt) {
      photoRef.current = null;
      setAttaching(true);
      const up = await source
        .attachReceipt(draft.ruang, out.entryId, photo)
        .catch((): { ok: false } => ({ ok: false }));
      setAttaching(false);
      if (!up.ok) photoNote = ` Foto struk belum ikut tersimpan. Tambahkan dari detail transaksi.`;
    }
    const saved = {
      entryId: out.entryId,
      version: out.version,
      ruang: draft.ruang,
      ...(out.splitId === undefined ? {} : { splitId: out.splitId }),
    };
    const nameOf = (id: string | undefined) => c.accounts.find((a) => a.id === id)?.name ?? '';
    toast({
      message:
        preset === undefined || draft.amount === null
          ? `${out.toast}${photoNote}`
          : preset.kind === 'isi' || preset.kind === 'cairkan'
            ? assetMoveToast(
                preset.kind,
                ruangLabel[draft.ruang],
                draft.amount,
                preset.account.name,
                nameOf(preset.kind === 'isi' ? draft.accountId : draft.counterAccountId),
              )
            : modalToast(
                preset.kind,
                ruangLabel[draft.ruang],
                draft.amount,
                preset.account.name,
                nameOf(preset.kind === 'setor' ? draft.accountId : draft.counterAccountId),
              ),
      action: {
        label: 'Urungkan',
        onAction: () => {
          void undoOrNotify((x: typeof saved) => source.undo(x), saved, toast);
        },
      },
    });
    onOpenChange(false);
  }

  const hasAccounts =
    c.loading || c.accounts.length > 0 || c.selectedAccount !== undefined || c.splitAvailable;
  const crossTarget = c.cross.target;
  const crossLabel = ruangLabel[crossTarget];
  const isTransfer = draft.type === 'transfer';
  const hasAmount = draft.amount !== null && draft.amount > 0;
  const missing = isTransfer
    ? draft.counterAccountId === undefined
    : draft.categoryId === undefined;
  // Galat kategori diarsipkan sudah menyebut langkahnya; petunjuk tidak diulang.
  const showHint = hasAmount && missing && c.fieldCode !== 'category_archived';

  if (page === 'kategori') {
    return (
      <Sheet
        open={open}
        onOpenChange={onSheetOpenChange}
        onBackButton={backToForm}
        title={title}
        titleHidden
        tint={draft.ruang}
        headerStart={
          <>
            <IconButton
              label="Kembali ke Catat"
              icon={<ArrowLeftIcon size={20} />}
              onClick={() => {
                setPage('form');
                refocus.current = 'more';
              }}
            />
            <h3 className="min-w-0 truncate text-subheading font-extrabold">{`Kategori · ${label}`}</h3>
          </>
        }
        returnFocus={returnFocus}
        onClickCapture={countTap}
        fill
      >
        <Combobox
          label="Cari kategori"
          placeholder="Ketik nama kategori"
          emptyText="Tidak ada kategori dengan nama itu."
          items={c.allCategories.map((cat) => ({
            value: cat.id,
            label: cat.name,
            icon: <CategoryIcon name={cat.name} size={32} />,
          }))}
          onSelect={(id) => {
            c.setCategory(id);
            setPage('form');
            refocus.current = 'chosen';
          }}
          onCancel={() => {
            setPage('form');
            refocus.current = 'more';
          }}
        />
      </Sheet>
    );
  }

  if (page === 'bagi' && c.splitPeople !== undefined) {
    const back = () => {
      setPage('form');
      refocus.current = 'bagi';
    };
    return (
      <Sheet
        open={open}
        onOpenChange={onSheetOpenChange}
        onBackButton={backToForm}
        title={title}
        titleHidden
        tint={draft.ruang}
        headerStart={
          <>
            <IconButton
              label="Kembali ke Catat"
              icon={<ArrowLeftIcon size={20} />}
              onClick={back}
            />
            <h3 className="min-w-0 text-subheading leading-tight font-extrabold text-pretty">
              {PATUNGAN_COPY.sharesTitle}
            </h3>
          </>
        }
        returnFocus={returnFocus}
        onClickCapture={countTap}
        fill
      >
        {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions -- Escape dari fokus di dalam halaman */}
        <div
          data-own-escape=""
          onKeyDown={(e) => {
            if (e.key !== 'Escape') return;
            e.preventDefault();
            e.stopPropagation();
            back();
          }}
          className="flex min-h-0 flex-1 flex-col"
        >
          <Suspense
            fallback={
              <p role="status" className="px-1 py-3 text-label font-semibold text-text-muted">
                Memuat pembagian…
              </p>
            }
          >
            <SplitSharesPage
              amount={draft.amount}
              partnerName={c.splitPeople.partner.name}
              partnerShare={draft.split?.partnerShare}
              onApply={(share) => {
                c.setPartnerShare(share);
                back();
              }}
            />
          </Suspense>
        </div>
      </Sheet>
    );
  }

  if (page === 'ruang') {
    return (
      <Sheet
        open={open}
        onOpenChange={onSheetOpenChange}
        onBackButton={backToForm}
        title={title}
        titleHidden
        tint={draft.ruang}
        headerStart={
          <>
            <IconButton
              label={`Kembali ke ${TYPE_TITLE[draft.type]}`}
              icon={<ArrowLeftIcon size={20} />}
              onClick={() => {
                setPage('form');
                refocus.current = 'cross';
              }}
            />
            <h3 className="min-w-0 truncate text-subheading font-extrabold">{`Ke dompet di ${crossLabel}`}</h3>
          </>
        }
        returnFocus={returnFocus}
        onClickCapture={countTap}
        fill
      >
        {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions -- Escape dari fokus di dalam halaman */}
        <div
          data-own-escape=""
          onKeyDown={(e) => {
            if (e.key !== 'Escape') return;
            e.preventDefault();
            e.stopPropagation();
            setPage('form');
            refocus.current = 'cross';
          }}
          className="flex min-h-0 flex-1 flex-col"
        >
          <Suspense
            fallback={
              <p role="status" className="px-1 py-3 text-label font-semibold text-text-muted">
                Memuat dompet…
              </p>
            }
          >
            <SpaceTargetPage
              targets={c.cross}
              targetLabel={crossLabel}
              value={draft.toRuang === undefined ? undefined : draft.counterAccountId}
              onPick={(id) => {
                c.setCrossTarget(id);
                setPage('form');
                refocus.current = 'cross';
              }}
              onRetry={c.loadCrossTargets}
              onAddAccount={(r) => {
                onOpenChange(false);
                onAddAccount?.(r);
              }}
            />
          </Suspense>
        </div>
      </Sheet>
    );
  }

  if (page === 'trip') {
    const back = () => {
      setPage('form');
      refocus.current = 'trip';
    };
    return (
      <Sheet
        open={open}
        onOpenChange={onSheetOpenChange}
        onBackButton={backToForm}
        title={title}
        titleHidden
        tint={draft.ruang}
        headerStart={
          <>
            <IconButton
              label="Kembali ke Catat"
              icon={<ArrowLeftIcon size={20} />}
              onClick={back}
            />
            <h3 className="min-w-0 truncate text-subheading font-extrabold">
              {TRIP_PICKER_COPY.chooseTitle(label)}
            </h3>
          </>
        }
        returnFocus={returnFocus}
        onClickCapture={countTap}
        fill
      >
        {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions -- Escape dari fokus di dalam halaman */}
        <div
          data-own-escape=""
          onKeyDown={(e) => {
            if (e.key !== 'Escape') return;
            e.preventDefault();
            e.stopPropagation();
            back();
          }}
          className="flex min-h-0 flex-1 flex-col"
        >
          <Suspense
            fallback={
              <p role="status" className="px-1 py-3 text-label font-semibold text-text-muted">
                {TRIP_PICKER_COPY.loadingChoices}
              </p>
            }
          >
            <TripChoicePage
              trips={c.tripOptions}
              value={draft.tripId ?? null}
              date={draft.date}
              today={today}
              onSelect={(tripId) => {
                c.setTrip(tripId);
                back();
              }}
            />
          </Suspense>
        </div>
      </Sheet>
    );
  }

  const primaryLabel =
    status === 'galat' && c.galatKind === 'stale'
      ? CATAT_COPY.muatUlang
      : status === 'galat' && (c.galatKind === 'network' || c.galatKind === 'server')
        ? CATAT_COPY.cobaLagi
        : status === 'saldo_kurang'
          ? CATAT_COPY.tetapSimpan
          : status === 'idem_mismatch'
            ? CATAT_COPY.simpanBaru
            : 'Simpan';
  const alertShown = status === 'galat' || status === 'idem_mismatch';
  // Label kaki yang panjang tetap satu baris (S6-C3/C4): "Pindah ke …" jadi ikon berlabel di HP.
  const moveLabelClass =
    status === 'idem_mismatch'
      ? 'sr-only tablet:not-sr-only'
      : status === 'saldo_kurang'
        ? 'sr-only narrow:not-sr-only'
        : undefined;
  const saldoShown = status === 'saldo_kurang' && c.payerAccount !== undefined;
  const describedBy =
    [
      alertShown ? alertId : null,
      c.switchFailed === null ? null : switchId,
      saldoShown ? saldoId : null,
      showHint ? hintId : null,
    ]
      .filter((x) => x !== null)
      .join(' ') || undefined;

  const footer = hasAccounts ? (
    <>
      {keypad === 'app' ? <AppKeypad value={draft.amount} onChange={c.setAmount} /> : null}
      {offer !== null && status === 'idle' && draft.amount === null ? (
        <CatatAlert id={offerId} tone="warning" compact={compact}>
          <span className="flex flex-wrap items-center gap-2">
            <span>{CATAT_COPY.adaCadangan}</span>
            <Button
              variant="text"
              onClick={() => {
                c.restore(offer);
                source.dropDraft?.();
                setOffer(null);
              }}
            >
              {CATAT_COPY.lanjutkan}
            </Button>
            <Button
              variant="text"
              onClick={() => {
                source.dropDraft?.();
                setOffer(null);
              }}
            >
              {CATAT_COPY.buang}
            </Button>
          </span>
        </CatatAlert>
      ) : null}
      {status === 'galat' ? (
        <CatatAlert id={alertId} tone="danger" compact={compact}>
          {galatText(c.galatKind ?? 'network')}
        </CatatAlert>
      ) : null}
      {status === 'idem_mismatch' ? (
        <CatatAlert id={alertId} tone="warning" compact={compact}>
          {CATAT_COPY.idem}
        </CatatAlert>
      ) : null}
      {c.switchFailed === null ? null : (
        <CatatAlert id={switchId} tone="danger" compact={compact}>
          {`Belum bisa pindah ke ${ruangLabel[c.switchFailed]}. Periksa koneksi lalu coba lagi.`}
        </CatatAlert>
      )}
      <p role="status" className="sr-only">
        {saving ? CATAT_COPY.menyimpan : ''}
      </p>
      <div className="flex items-center gap-2">
        {/* Transfer antar ruang sedang disusun: pindah ruang akan membuang pilihannya, jadi disembunyikan. */}
        {draft.toRuang === undefined && preset === undefined ? (
          <Button
            variant="text"
            size="sm"
            className="px-2.5"
            aria-disabled={saving || undefined}
            onClick={() => {
              parseSeq.current += 1;
              setFreeTextBusy(false);
              setFreeTextPreview(null);
              setFreeTextError(null);
              c.switchRuang(target);
            }}
          >
            <ArrowsLeftRightIcon size={18} weight="bold" />
            <span className={moveLabelClass}>Pindah ke {ruangLabel[target]}</span>
          </Button>
        ) : null}
        <Button
          ref={primaryRef}
          type="submit"
          form={formId}
          size={compact ? 'sm' : 'md'}
          // Tidak pernah `disabled`: tombol yang sedang difokus tidak boleh menjatuhkan fokus ke
          // <body> (R8). Nonaktif = aria-disabled; submit dijaga `canSave` di hook.
          aria-disabled={saving || attaching || !c.canSave || undefined}
          aria-busy={saving || attaching || undefined}
          aria-describedby={describedBy}
          className="flex-1 aria-disabled:border-hairline aria-disabled:bg-surface-2 aria-disabled:text-text-muted aria-disabled:hover-pointer:bg-surface-2"
        >
          {saving ? (
            <SavingLabel />
          ) : attaching ? (
            'Mengunggah foto…'
          ) : (
            <>
              {primaryLabel}
              <kbd
                aria-hidden="true"
                className="ml-auto hidden rounded-sm border border-current px-1.5 py-0.5 font-mono text-tag font-bold laptop:inline"
              >
                ↵
              </kbd>
            </>
          )}
        </Button>
      </div>
      <p className="hidden text-caption font-medium text-text-muted laptop:block">
        Enter untuk simpan · Esc untuk menutup
      </p>
    </>
  ) : undefined;

  const { min: opened, limiting: openingWallet } = earliestDate(c.payerAccount, c.counterAccount);
  // Tanggal sebelum dompet dibuka tidak ditawarkan (S6-C5); nilai sekarang tetap ada agar Select jujur.
  const baseDates = Array.from({ length: DATE_CHOICES }, (_, i) => addDays(today, -i)).filter(
    (d) => opened === undefined || d >= opened || d === draft.date,
  );
  const dates = baseDates.includes(draft.date) ? baseDates : [...baseDates, draft.date];
  const splitting = draft.split !== undefined;
  // Patungan menyala tetapi Pribadi belum punya dompet: tidak ada yang bisa membayar, jadi baris bagi rata disembunyikan.
  const noPersonalWallet =
    splitting && c.personal.status === 'ready' && c.personal.accounts.length === 0;
  const personalOptions =
    c.personal.status === 'ready'
      ? c.personal.accounts.map((a) => ({ value: a.id, label: a.name }))
      : [
          {
            value: '',
            label: c.personal.status === 'error' ? 'Gagal dimuat' : PATUNGAN_COPY.loadingWallet,
          },
        ];
  // Transfer antar ruang butuh dompet biasa di ruang sumber; hanya dompet Kantor/Trading/saham
  // membuat "Dari dompet" kosong dan Simpan mati tanpa sebab yang terlihat.
  const noCrossSource =
    !c.loading &&
    draft.type === 'transfer' &&
    draft.toRuang !== undefined &&
    c.sourceAccounts.length === 0 &&
    c.accounts.length > 0;
  const accountOptions = [
    ...c.sourceAccounts,
    ...(c.selectedAccount !== undefined && !c.sourceAccounts.includes(c.selectedAccount)
      ? [c.selectedAccount]
      : []),
  ];
  const categoryError =
    status === 'field' && c.archivedCategory !== undefined
      ? categoryArchivedText(c.archivedCategory.name)
      : null;
  const tripError =
    status !== 'field'
      ? null
      : c.fieldCode === 'trip_archived'
        ? TRIP_PICKER_COPY.archivedError(c.archivedTripName ?? c.selectedTrip?.name ?? 'ini')
        : c.fieldCode === 'trip_entry_invalid'
          ? TRIP_PICKER_COPY.invalidError
          : null;
  const fieldError =
    status !== 'field' ||
    c.payerAccount === undefined ||
    c.fieldCode === 'category_archived' ||
    c.fieldCode === 'trip_archived' ||
    c.fieldCode === 'trip_entry_invalid'
      ? null
      : c.fieldCode === 'before_opening'
        ? beforeOpeningText(
            (openingWallet ?? c.payerAccount).name,
            (openingWallet ?? c.payerAccount).openedOn,
          )
        : accountArchivedText(c.payerAccount.name);
  const showTripRow =
    c.canTrip && (c.tripOptions.length > 0 || c.selectedTrip !== null || tripError !== null);
  const tripPicker = showTripRow ? (
    <TripPickerRow
      selected={c.selectedTrip}
      suggested={c.tripSuggested}
      splitting={splitting}
      compact={compact}
      busy={saving}
      error={tripError}
      errorId={fieldErrorId}
      chipRef={tripChipRef}
      onOpenPicker={() => {
        setPage('trip');
      }}
      onClear={() => {
        c.setTrip(null);
      }}
    />
  ) : null;
  const account = c.payerAccount;
  const saldoText =
    saldoShown && account !== undefined && draft.amount !== null
      ? saldoKurangText(account.name, account.balance, account.balance - draft.amount)
      : null;

  return (
    <Sheet
      open={open}
      onOpenChange={onSheetOpenChange}
      title={title}
      titleContent={
        preset !== undefined ? (
          <>
            <span className="min-w-0 break-words">{presetTitle(preset)}</span>
            <SpaceTag space={draft.ruang} />
          </>
        ) : hasAccounts ? (
          <TypeMenuButton
            ref={titleRef}
            space={draft.ruang}
            title={baseTitle}
            toSpace={
              draft.toRuang === undefined || toLabel === undefined
                ? undefined
                : {
                    space: draft.toRuang,
                    label: toLabel,
                    head: `${TYPE_TITLE[draft.type]} ·`,
                    from: label,
                  }
            }
            open={menuOpen}
            describedBy={typeHintId}
            busy={saving}
            onToggle={() => {
              setMenuOpen((o) => !o);
            }}
          />
        ) : undefined
      }
      headerAction={
        preset !== undefined ? undefined : (
          <>
            <span id={typeHintId} className="sr-only">
              Ganti jenis transaksi
            </span>
            {menuOpen ? (
              <TypeMenu
                value={draft.type}
                onChange={(t: CatatType) => {
                  parseSeq.current += 1;
                  setFreeTextBusy(false);
                  setFreeTextPreview(null);
                  setFreeTextError(null);
                  c.setType(t);
                }}
                onClose={() => {
                  setMenuOpen(false);
                  titleRef.current?.focus();
                }}
                ignore={titleRef}
              />
            ) : null}
          </>
        )
      }
      tint={draft.ruang}
      footer={footer}
      initialFocus={hasAccounts ? amountRef : addRef}
      returnFocus={returnFocus}
      onClickCapture={countTap}
      fill
      compact={compact}
      describedBy={hasAccounts ? undefined : emptyId}
    >
      {hasAccounts ? (
        <div className={`flex flex-col ${compact ? 'gap-2' : 'gap-3'}`}>
          {source.parseFreeText !== undefined && preset === undefined && !isTransfer ? (
            <div className="flex flex-col gap-1.5">
              <label htmlFor={freeTextId} className="text-caption font-semibold text-text-muted">
                {FREE_TEXT_COPY.label}
              </label>
              <div className="flex items-center gap-2">
                <input
                  id={freeTextId}
                  type="text"
                  autoComplete="off"
                  maxLength={300}
                  placeholder={FREE_TEXT_COPY.placeholder}
                  value={freeText}
                  readOnly={saving || freeTextBusy || undefined}
                  aria-disabled={saving || freeTextBusy || undefined}
                  onChange={(e) => {
                    setFreeText(e.target.value);
                    if (freeTextError !== null) setFreeTextError(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter') return;
                    e.preventDefault();
                    runFreeText();
                  }}
                  className="min-h-11 min-w-0 flex-1 rounded-lg border border-border bg-bg px-3 text-body font-medium text-text outline-none placeholder:text-text-muted focus:border-2 focus:border-focus aria-disabled:border-hairline aria-disabled:text-text-muted"
                />
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  aria-disabled={saving || freeTextBusy || c.loading || undefined}
                  aria-busy={freeTextBusy || undefined}
                  className="min-h-11 shrink-0 px-3.5"
                  onClick={runFreeText}
                >
                  {freeTextBusy ? FREE_TEXT_COPY.loading : FREE_TEXT_COPY.action}
                </Button>
              </div>
              {freeTextPreview !== null ? (
                <div
                  role="status"
                  data-testid="free-text-preview"
                  className="flex items-start gap-2 rounded-lg border border-accent-text/25 bg-accent-tint px-3 py-2 text-meta font-semibold text-accent-text"
                >
                  <InfoIcon size={16} className="mt-0.5 shrink-0" />
                  <div className="min-w-0 space-y-0.5 text-pretty">
                    <p>{FREE_TEXT_COPY.previewBanner(freeTextPreview.source)}</p>
                    {freeTextPreview.quota?.exhausted === true ? (
                      <p className="text-caption font-medium text-text-soft">
                        {FREE_TEXT_COPY.quotaExhaustedNote}
                      </p>
                    ) : freeTextPreview.quota !== undefined ? (
                      <p className="text-caption font-medium text-text-soft">
                        {FREE_TEXT_COPY.quotaRemaining(
                          freeTextPreview.quota.remaining,
                          freeTextPreview.quota.limit,
                        )}
                      </p>
                    ) : null}
                  </div>
                </div>
              ) : null}
              {freeTextError !== null ? (
                <p
                  role="alert"
                  data-testid="free-text-error"
                  className="flex items-start gap-2 rounded-lg border border-danger/25 bg-danger-tint px-3 py-2 text-meta font-semibold text-danger"
                >
                  <WarningCircleIcon size={16} weight="fill" className="mt-0.5 shrink-0" />
                  <span className="min-w-0 text-pretty">
                    {FREE_TEXT_COPY.errorMessage(freeTextError, freeTextAmount)}
                  </span>
                </p>
              ) : null}
            </div>
          ) : null}
          {readReceipt !== undefined &&
          prepareReceipt !== undefined &&
          CatatFoto !== undefined &&
          preset === undefined &&
          !isTransfer ? (
            <Suspense fallback={null}>
              <CatatFoto
                canRead={draft.type === 'expense'}
                prepare={prepareReceipt}
                locked={saving || attaching}
                onPhoto={(blob) => {
                  photoRef.current = blob;
                }}
                read={(photo) => readReceipt(draft.ruang, photo)}
                ruang={draft.ruang}
                getDraft={c.getDraft}
                fill={c.fillEmpty}
              />
            </Suspense>
          ) : null}
          <form
            id={formId}
            onSubmit={(e) => {
              void submit(e);
            }}
            className={`flex flex-col ${compact ? 'gap-2' : 'gap-3'}`}
          >
            <MoneyInput
              label="Nominal"
              labelHidden
              size={compact ? 'compact' : 'hero'}
              inputMode={keypad === 'app' ? 'none' : 'numeric'}
              inputRef={amountRef}
              value={draft.amount}
              onChange={c.setAmount}
              readOnly={saving}
            />
            {preset === undefined ? null : (
              <div className="flex flex-col gap-0.5 text-caption font-medium text-text-muted">
                <p>{PRESET_COPY[preset.kind].note}</p>
                {preset.kind === 'tarik' &&
                draft.amount !== null &&
                draft.amount > preset.capitalLeft ? (
                  <p>{`${formatRupiah(draft.amount - preset.capitalLeft)} di atas sisa modal dicatat sebagai hasil ditarik.`}</p>
                ) : null}
              </div>
            )}
            {c.assetShort === undefined ? null : (
              <p
                role="alert"
                className="flex items-start gap-1.5 text-meta font-semibold text-danger"
              >
                <WarningCircleIcon size={16} weight="fill" className="mt-px shrink-0" />
                <span className="min-w-0 text-pretty">
                  {`Nilai ${c.assetShort.name} tidak cukup. Aset tidak bisa minus.`}
                </span>
              </p>
            )}
            {isTransfer ? (
              <DestinationChips
                accounts={c.destinations.map((a) => ({ id: a.id, name: walletLabel(a) }))}
                value={draft.counterAccountId}
                onChange={c.setCounterAccount}
                busy={saving}
                crossEnabled={
                  preset === undefined &&
                  c.selectedAccount?.pocket !== 'trading' &&
                  c.selectedAccount?.pocket !== 'aset'
                }
                crossLabel={
                  draft.toRuang === undefined || toLabel === undefined
                    ? undefined
                    : `${c.crossAccount?.name ?? ''}${c.crossAccount === undefined ? '' : ' · '}${toLabel}`
                }
                crossBlocked={c.crossBlocked}
                crossMoreRef={crossMoreRef}
                crossSelectedRef={crossSelectedRef}
                onOpenCross={() => {
                  c.loadCrossTargets();
                  setPage('ruang');
                }}
              />
            ) : (
              <div ref={chipsRef}>
                <CategoryChips
                  chips={c.chips}
                  all={c.allCategories}
                  value={draft.categoryId}
                  onChange={c.setCategory}
                  moreRef={moreRef}
                  busy={saving}
                  invalid={categoryError !== null}
                  describedBy={categoryError === null ? undefined : fieldErrorId}
                  onMore={() => {
                    setPage('kategori');
                  }}
                />
              </div>
            )}
            {categoryError === null ? null : (
              <FieldErrorText id={fieldErrorId}>{categoryError}</FieldErrorText>
            )}
            {showHint ? (
              <p
                id={hintId}
                className="flex items-center gap-1.5 text-caption font-medium text-text-muted"
              >
                <InfoIcon size={14} className="shrink-0" />
                {isTransfer
                  ? 'Pilih dompet tujuan untuk menyimpan'
                  : 'Pilih kategori untuk menyimpan'}
              </p>
            ) : null}
            {draft.reimbursable === true ? (
              <p
                id={reimbId}
                // Slot petunjuk yang sama dengan petunjuk simpan: tidak ada baris tambahan (S7-C2).
                className={
                  showHint
                    ? 'sr-only'
                    : `flex gap-1.5 text-meta font-semibold text-text-soft ${compact ? 'items-center' : 'items-start'}`
                }
              >
                <InfoIcon size={14} className={`shrink-0 ${compact ? '' : 'mt-0.5'}`} />
                {/* Mode keyboard: satu baris (tinggi sheet); selain itu teks utuh boleh membungkus. */}
                {compact ? (
                  <>
                    <span
                      aria-hidden="true"
                      data-testid="talangan-hint"
                      className="min-w-0 truncate"
                    >
                      {TALANGAN_COPY.hintShort}
                    </span>
                    <span className="sr-only">{TALANGAN_COPY.hint}</span>
                  </>
                ) : (
                  <span className="min-w-0 text-pretty">{TALANGAN_COPY.hint}</span>
                )}
              </p>
            ) : null}
            {draft.split === undefined || c.splitPeople === undefined || noPersonalWallet ? null : (
              <div className="flex items-center gap-2">
                <p
                  id={splitHintId}
                  className={`flex min-w-0 flex-1 gap-1.5 text-meta font-semibold text-text-soft ${compact ? 'items-center' : 'items-start'}`}
                >
                  <InfoIcon size={14} className={`shrink-0 ${compact ? '' : 'mt-0.5'}`} />
                  {compact ? (
                    <>
                      <span aria-hidden="true" className="min-w-0 truncate">
                        {splitHint(draft.split.partnerShare, c.splitPeople.partner.name)}
                      </span>
                      <span className="sr-only">
                        {splitHint(draft.split.partnerShare, c.splitPeople.partner.name)}
                      </span>
                    </>
                  ) : (
                    <span className="min-w-0 text-pretty">
                      {splitHint(draft.split.partnerShare, c.splitPeople.partner.name)}
                    </span>
                  )}
                </p>
                <button
                  ref={bagiRef}
                  type="button"
                  aria-disabled={saving || undefined}
                  onClick={() => {
                    if (saving) return;
                    setPage('bagi');
                  }}
                  className={`inline-flex min-h-11 shrink-0 items-center rounded-md px-2 text-meta font-bold text-accent-text hover-pointer:underline ${focusRing}`}
                >
                  {PATUNGAN_COPY.editShares}
                </button>
              </div>
            )}
            {noCrossSource ? (
              <div className="flex items-center gap-2">
                <p
                  role="status"
                  className="flex min-w-0 flex-1 items-start gap-1.5 text-meta font-semibold text-text-soft"
                >
                  <InfoIcon size={14} className="mt-0.5 shrink-0" />
                  <span className="min-w-0 text-pretty">{noCrossSourceText(label)}</span>
                </p>
                <button
                  type="button"
                  onClick={() => {
                    onOpenChange(false);
                    onAddAccount?.(draft.ruang);
                  }}
                  className={`inline-flex min-h-11 shrink-0 items-center rounded-md px-2 text-meta font-bold text-accent-text hover-pointer:underline ${focusRing}`}
                >
                  {CATAT_COPY.tambahDompet}
                </button>
              </div>
            ) : null}
            {noPersonalWallet ? (
              <div className="flex items-center gap-2">
                <p
                  role="status"
                  className="flex min-w-0 flex-1 items-start gap-1.5 text-meta font-semibold text-text-soft"
                >
                  <InfoIcon size={14} className="mt-0.5 shrink-0" />
                  <span className="min-w-0 text-pretty">{PATUNGAN_COPY.noPersonalWallet}</span>
                </p>
                <button
                  type="button"
                  onClick={() => {
                    onOpenChange(false);
                    onAddAccount?.('pribadi');
                  }}
                  className={`inline-flex min-h-11 shrink-0 items-center rounded-md px-2 text-meta font-bold text-accent-text hover-pointer:underline ${focusRing}`}
                >
                  {PATUNGAN_COPY.addPersonalWallet}
                </button>
              </div>
            ) : null}
            <div
              className={
                preset === undefined
                  ? 'flex gap-2 max-narrow:flex-wrap'
                  : 'flex gap-2 max-narrow:flex-col'
              }
            >
              <MetaSelect
                stacked={preset !== undefined}
                fullRowNarrow={preset === undefined}
                label={
                  splitting
                    ? PATUNGAN_COPY.fromPersonal
                    : draft.type === 'income'
                      ? 'Ke dompet'
                      : 'Dari dompet'
                }
                icon={<WalletIcon size={18} />}
                value={draft.split === undefined ? draft.accountId : draft.split.accountId}
                onChange={splitting ? c.setSplitAccount : c.setAccount}
                options={
                  splitting
                    ? personalOptions
                    : accountOptions.map((a) => ({ value: a.id, label: walletLabel(a) }))
                }
                selectRef={accountRef}
                tight={c.canReimburse || c.splitAvailable}
                busy={saving}
                invalid={c.field === 'account_id'}
                describedBy={c.field === 'account_id' ? fieldErrorId : undefined}
              />
              <DateMetaSelect
                stacked={preset !== undefined}
                label="Tanggal"
                icon={<CalendarBlankIcon size={18} />}
                value={draft.date}
                dataDate={draft.date}
                min={opened}
                max={today}
                onChange={c.setDate}
                options={dates.map((d) => ({ value: d, label: dayLabel(d, today) }))}
                selectRef={dateRef}
                tight={c.canReimburse || c.splitAvailable}
                busy={saving}
                invalid={c.field === 'occurred_on'}
                describedBy={c.field === 'occurred_on' ? fieldErrorId : undefined}
              />
              <IconButton
                label="Tambah keterangan"
                icon={<NotePencilIcon size={20} />}
                aria-expanded={noteOpen}
                aria-controls={noteId}
                className={
                  preset === undefined ? 'tablet:hidden' : 'tablet:hidden max-narrow:self-start'
                }
                onClick={() => {
                  setNoteOpen((o) => !o);
                  refocus.current = noteOpen ? null : 'note';
                }}
              />
              {c.canReimburse ? (
                <button
                  type="button"
                  role="switch"
                  aria-checked={draft.reimbursable === true}
                  aria-label={TALANGAN_COPY.label}
                  aria-describedby={draft.reimbursable === true ? reimbId : undefined}
                  aria-disabled={saving || undefined}
                  onClick={() => {
                    if (!saving) c.setReimbursable(draft.reimbursable !== true);
                  }}
                  // Mati: ubin surface-2; aktif: tint aksen + garis 1 px (aktif juga lewat aria-checked
                  // dan petunjuk, bukan warna saja).
                  className={`inline-flex size-11 shrink-0 items-center justify-center rounded-lg border ${focusRing} ${
                    draft.reimbursable === true
                      ? 'border-accent-text bg-accent-tint text-accent-text'
                      : 'border-hairline bg-surface-2 text-text-soft hover-pointer:bg-hover'
                  } aria-disabled:text-text-muted`}
                >
                  <BriefcaseIcon size={20} />
                </button>
              ) : null}
              {c.splitAvailable ? (
                <button
                  type="button"
                  role="switch"
                  aria-checked={splitting}
                  aria-label={PATUNGAN_COPY.toggle}
                  aria-describedby={splitting ? splitHintId : undefined}
                  aria-disabled={saving || undefined}
                  onClick={() => {
                    if (!saving) c.setSplit(!splitting);
                  }}
                  // Sama dengan Talangan: mati = ubin surface-2; menyala = tint aksen + garis 1 px
                  // (menyala juga lewat aria-checked dan baris petunjuk, bukan warna saja).
                  className={`inline-flex size-11 shrink-0 items-center justify-center rounded-lg border ${focusRing} ${
                    splitting
                      ? 'border-accent-text bg-accent-tint text-accent-text'
                      : 'border-hairline bg-surface-2 text-text-soft hover-pointer:bg-hover'
                  } aria-disabled:text-text-muted`}
                >
                  <UserIcon size={20} />
                </button>
              ) : null}
            </div>
            {fieldError === null ? null : (
              <FieldErrorText id={fieldErrorId}>{fieldError}</FieldErrorText>
            )}
            {c.amountTooBig ? (
              <FieldErrorText id={amountMaxId}>
                Nominal terlalu besar. Maksimal Rp 10.000.000.000.000.
              </FieldErrorText>
            ) : null}
            {saldoText === null ? null : <SaldoKurangRow id={saldoId}>{saldoText}</SaldoKurangRow>}
            {compact ? null : tripPicker}
            <div className={`flex-col gap-1.5 ${noteOpen ? 'flex' : 'hidden tablet:flex'}`}>
              <FieldLabel htmlFor={noteId} optional>
                {c.sharedNoteVisible ? CROSS_COPY.keterangan : 'Keterangan'}
              </FieldLabel>
              <input
                id={noteId}
                ref={noteRef}
                type="text"
                autoComplete="off"
                maxLength={DESCRIPTION_MAX}
                placeholder="Contoh: kopi sore"
                value={draft.description ?? ''}
                readOnly={saving || undefined}
                aria-disabled={saving || undefined}
                onChange={(e) => {
                  c.setDescription(e.target.value);
                }}
                className="min-h-12 w-full min-w-0 rounded-lg border border-border bg-bg px-3.5 text-body font-medium text-text outline-none placeholder:text-text-muted focus:border-2 focus:border-focus aria-disabled:border-hairline aria-disabled:text-text-muted"
              />
            </div>
            {compact ? tripPicker : null}
            {c.sharedNoteVisible ? (
              <div className={`flex-col gap-1.5 ${noteOpen ? 'flex' : 'hidden tablet:flex'}`}>
                <FieldLabel htmlFor={sharedNoteId} optional>
                  {CROSS_COPY.catatan}
                </FieldLabel>
                <input
                  id={sharedNoteId}
                  type="text"
                  autoComplete="off"
                  maxLength={NOTE_MAX}
                  placeholder={
                    audience === undefined ? CROSS_COPY.audienceUmum : CROSS_COPY.audience(audience)
                  }
                  value={draft.sharedNote ?? ''}
                  readOnly={saving || undefined}
                  aria-disabled={saving || undefined}
                  aria-describedby={
                    (draft.sharedNote?.length ?? 0) >= NOTE_COUNT_FROM ? sharedCountId : undefined
                  }
                  onChange={(e) => {
                    c.setSharedNote(e.target.value);
                  }}
                  className="min-h-12 w-full min-w-0 rounded-lg border border-border bg-bg px-3.5 text-body font-medium text-text outline-none placeholder:text-text-muted focus:border-2 focus:border-focus aria-disabled:border-hairline aria-disabled:text-text-muted"
                />
                {(draft.sharedNote?.length ?? 0) >= NOTE_COUNT_FROM ? (
                  <p id={sharedCountId} className="text-caption font-medium text-text-muted">
                    {`${String(draft.sharedNote?.length ?? 0)} / ${String(NOTE_MAX)}`}
                  </p>
                ) : null}
              </div>
            ) : null}
          </form>
        </div>
      ) : (
        <NoAccountState
          id={emptyId}
          ruang={label}
          buttonRef={addRef}
          onAdd={() => {
            onOpenChange(false);
            onAddAccount?.(draft.ruang);
          }}
        />
      )}
    </Sheet>
  );
}
