'use client';

import type { DemoState, DemoStore } from '@dompetku/demo-data';
import type { IsoDate, Rupiah } from '@dompetku/domain';
import { useId, useRef, useState, type RefObject } from 'react';
import { Button } from '@/components/ui/button';
import { FieldLabel } from '@/components/ui/field';
import { FieldError, FieldHint } from '@/components/ui/field-messages';
import { CircleNotchIcon } from '@/components/ui/icons/circle-notch';
import { WarningCircleIcon } from '@/components/ui/icons/warning-circle';
import { MoneyInput } from '@/components/ui/money-input';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { Sheet } from '@/components/ui/sheet';
import { SpaceTag } from '@/components/ui/space-tag';
import { TextField } from '@/components/ui/text-field';
import { toast } from '@/components/ui/toast';
import { newClientId } from '@/features/ledger/client-id';
import type { LedgerErrorCode, Ruang, UserPocket, WalletType } from '@/features/ledger/types';
import { POCKET_LABEL, RUANG_NAME, WALLET_TYPE_LABEL } from './context';

const WALLET_TYPES: WalletType[] = ['bank', 'ewallet', 'cash'];
const FORM_ID = 'tambah-dompet';
/** Salinan S12-TR1. */
const TRADING_HINT =
  'Untuk rekening saham, kripto, atau sejenisnya. Saldonya tidak dihitung di Aman dipakai.';
/** Sama dengan batas skema server (`createAccountSchema`). */
export const WALLET_NAME_MAX = 40;

/** `clientId` = kunci idempoten satu percobaan (dipakai ulang bila "Coba lagi" dengan isian sama). */
export interface AccountSubmit {
  clientId: string;
  name: string;
  pocket: UserPocket;
  walletType: WalletType;
  /** Saldo hari ini; 0 = tanpa entri Saldo awal. */
  openingBalance: Rupiah;
}

export type AccountSubmitResult = { ok: true } | { ok: false; code: LedgerErrorCode };

interface Errors {
  name?: string;
  pocket?: string;
}

type Galat = 'network' | 'server' | 'idem';

const GALAT_TEXT: Record<Galat, string> = {
  network:
    'Belum tersimpan. Koneksi terputus saat mengirim. Coba lagi tidak akan menambah dua kali.',
  server: 'Belum tersimpan. Ada kendala di server. Coba lagi tidak akan menambah dua kali.',
  // Kunci sama, isi beda: percobaan sebelumnya mungkin sudah tersimpan di server.
  idem: 'Dompet ini mungkin sudah tersimpan. Tutup lalu periksa daftar dompet.',
};

function Form({
  ruang,
  allowTrading,
  allowKas,
  existingNames,
  onSubmit,
  nameRef,
  onDone,
}: {
  ruang: Ruang;
  allowTrading: boolean;
  allowKas: boolean;
  /** Nama dompet yang sudah ada di ruang ini (dua dompet bernama sama ditolak). */
  existingNames: readonly string[];
  onSubmit: (input: AccountSubmit) => Promise<AccountSubmitResult>;
  nameRef: RefObject<HTMLInputElement | null>;
  onDone: (name: string) => void;
}) {
  const [name, setName] = useState('');
  const [pocket, setPocket] = useState<UserPocket | null>(null);
  const [walletType, setWalletType] = useState<WalletType>('bank');
  const [opening, setOpening] = useState<Rupiah | null>(null);
  const [errors, setErrors] = useState<Errors>({});
  const [galat, setGalat] = useState<Galat | null>(null);
  const busy = useRef(false);
  // Satu clientId per sesi sheet (lahir saat sheet dibuka), tidak pernah diganti: server bisa saja
  // sudah menyimpan sebelum koneksi putus, dan mengubah isian lalu mengirim ulang dengan kunci baru
  // membuat dompet kembar dengan Saldo awal kedua.
  const [clientId] = useState(newClientId);
  const pocketLabel = useId();
  const pocketError = useId();
  const typeLabel = useId();
  const openingHint = useId();
  const tradingHint = useId();
  const pocketRef = useRef<HTMLDivElement>(null);
  const pockets: UserPocket[] =
    ruang === 'pribadi'
      ? [
          'operasional',
          'tabungan',
          ...(allowTrading ? (['trading'] as const) : []),
          ...(allowKas ? (['kantor'] as const) : []),
        ]
      : ['operasional', 'tabungan'];

  async function submit() {
    if (busy.current) return;
    const trimmed = name.trim();
    const next: Errors = {};
    if (trimmed === '') next.name = 'Nama dompet wajib diisi.';
    else if (trimmed.length > WALLET_NAME_MAX) {
      next.name = `Nama dompet maksimal ${String(WALLET_NAME_MAX)} karakter.`;
    } else {
      const same = existingNames.find((n) => n.toLowerCase() === trimmed.toLowerCase());
      if (same !== undefined)
        next.name = `Dompet bernama ${same} sudah ada di ${RUANG_NAME[ruang]}.`;
    }
    if (pocket === null) next.pocket = 'Pilih jenis dompet.';
    setErrors(next);
    setGalat(null);
    // Fokus pindah ke kolom pertama yang salah.
    if (next.name !== undefined) {
      nameRef.current?.focus();
      return;
    }
    if (pocket === null) {
      pocketRef.current?.querySelector<HTMLElement>('[role="radio"]')?.focus();
      return;
    }
    const openingBalance = opening ?? 0;
    busy.current = true;
    let res: AccountSubmitResult;
    try {
      res = await onSubmit({
        clientId,
        name: trimmed,
        pocket,
        walletType,
        openingBalance,
      });
    } catch {
      res = { ok: false, code: 'network' };
    } finally {
      busy.current = false;
    }
    if (res.ok) {
      onDone(trimmed);
      return;
    }
    if (res.code === 'pocket_personal_only') {
      setErrors({ pocket: 'Dompet Trading hanya ada di Pribadi.' });
      pocketRef.current?.querySelector<HTMLElement>('[role="radio"]')?.focus();
      return;
    }
    if (res.code === 'name_taken') {
      // Nama ganda yang lolos cek klien (dompet lain menambah di waktu sama, atau huruf berbeda
      // yang dilipat server): galat kolom, bukan kotak peringatan.
      setErrors({ name: `Nama ini sudah dipakai dompet lain di ${RUANG_NAME[ruang]}.` });
      nameRef.current?.focus();
      return;
    }
    setGalat(res.code === 'network' ? 'network' : res.code === 'idem_mismatch' ? 'idem' : 'server');
  }

  return (
    <>
      <form
        id={FORM_ID}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
        className="flex flex-col gap-3"
      >
        <TextField
          label="Nama"
          value={name}
          onChange={setName}
          error={errors.name}
          placeholder="Contoh: BCA, Tunai"
          autoComplete="off"
          maxLength={WALLET_NAME_MAX}
          inputRef={nameRef}
        />
        <div ref={pocketRef} className="flex flex-col gap-1.5">
          <FieldLabel id={pocketLabel}>Jenis</FieldLabel>
          <SegmentedControl
            labelledBy={pocketLabel}
            aria={
              errors.pocket ? { 'aria-invalid': true, 'aria-describedby': pocketError } : undefined
            }
            items={pockets.map((p) => ({ value: p, label: POCKET_LABEL[p] }))}
            value={pocket}
            onChange={(v) => {
              const p = pockets.find((x) => x === v);
              if (p) setPocket(p);
            }}
          />
          {pocket === 'trading' ? <FieldHint id={tradingHint}>{TRADING_HINT}</FieldHint> : null}
          {errors.pocket ? <FieldError id={pocketError}>{errors.pocket}</FieldError> : null}
        </div>
        <div className="flex flex-col gap-1.5">
          <FieldLabel id={typeLabel}>Tipe</FieldLabel>
          <SegmentedControl
            labelledBy={typeLabel}
            items={WALLET_TYPES.map((t) => ({ value: t, label: WALLET_TYPE_LABEL[t] }))}
            value={walletType}
            onChange={(v) => {
              const t = WALLET_TYPES.find((x) => x === v);
              if (t) setWalletType(t);
            }}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <MoneyInput
            label="Saldo hari ini"
            optional
            value={opening}
            onChange={setOpening}
            describedBy={openingHint}
          />
          <FieldHint id={openingHint}>
            Kosongkan bila belum tahu; bisa diisi nanti. Dicatat sebagai &quot;Saldo awal&quot; di
            riwayat dompet.
          </FieldHint>
        </div>
      </form>
      {galat === null ? null : (
        <div
          role="alert"
          className="flex flex-col items-start gap-2 rounded-lg bg-danger-tint p-3 text-label font-semibold text-danger"
        >
          <p className="flex items-start gap-2">
            <WarningCircleIcon size={18} weight="fill" className="mt-px shrink-0" />
            <span className="text-pretty">{GALAT_TEXT[galat]}</span>
          </p>
          {galat === 'idem' ? null : (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                void submit();
              }}
            >
              Coba lagi
            </Button>
          )}
        </div>
      )}
    </>
  );
}

/**
 * Sheet Tambah dompet (W2), untuk kedua mode: `onSubmit` async memutuskan ke mana dompet disimpan
 * (store demo, atau Server Action `createAccountAction`). Berhasil: sheet menutup dan toast
 * menyebut ruang. Gagal jaringan/server: peringatan + Coba lagi dengan `clientId` yang sama.
 */
export function AddAccountSheet({
  open,
  onOpenChange,
  ruang,
  allowTrading = false,
  allowKas = true,
  existingNames,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  ruang: Ruang;
  /** Mode nyata di Pribadi: opsi Jenis `Trading` (S12-TR1); prototipe tidak punya. */
  allowTrading?: boolean;
  /** Kas Terpisah dinyalakan di Pengaturan (0154); bawaan menyala (prototipe). */
  allowKas?: boolean;
  existingNames: readonly string[];
  onSubmit: (input: AccountSubmit) => Promise<AccountSubmitResult>;
}) {
  const nameRef = useRef<HTMLInputElement>(null);
  const [saving, setSaving] = useState(false);
  async function guarded(input: AccountSubmit) {
    setSaving(true);
    try {
      return await onSubmit(input);
    } finally {
      setSaving(false);
    }
  }
  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        // Esc/overlay/Tutup tidak menutup selama menyimpan.
        if (!saving) onOpenChange(next);
      }}
      title={`Tambah dompet · ${RUANG_NAME[ruang]}`}
      titleContent={
        <>
          Tambah dompet
          <SpaceTag space={ruang} />
        </>
      }
      tint={ruang}
      initialFocus={nameRef}
      footer={
        <Button
          type="submit"
          form={FORM_ID}
          // Tidak pernah `disabled`: fokus tidak jatuh ke <body> (R8); submit dijaga di formulir.
          aria-disabled={saving || undefined}
          aria-busy={saving || undefined}
          className="w-full aria-disabled:border-hairline aria-disabled:bg-surface-2 aria-disabled:text-text-muted aria-disabled:hover-pointer:bg-surface-2"
        >
          {saving ? (
            <>
              <CircleNotchIcon
                size={18}
                weight="bold"
                className="shrink-0 motion-safe:animate-spin"
              />
              Menyimpan…
            </>
          ) : (
            'Simpan dompet'
          )}
        </Button>
      }
    >
      <Form
        ruang={ruang}
        allowTrading={allowTrading}
        allowKas={allowKas}
        existingNames={existingNames}
        onSubmit={guarded}
        nameRef={nameRef}
        onDone={(name) => {
          toast({ message: `Dompet ${name} ditambahkan di ${RUANG_NAME[ruang]}` });
          onOpenChange(false);
        }}
      />
    </Sheet>
  );
}

/** Pembungkus prototipe: simpan ke store demo (tanggal buka = hari ini demo). */
export function DemoAddAccountSheet({
  open,
  onOpenChange,
  state,
  store,
  ruang,
  today,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  state: DemoState;
  store: DemoStore;
  ruang: Ruang;
  today: IsoDate;
}) {
  return (
    <AddAccountSheet
      open={open}
      onOpenChange={onOpenChange}
      ruang={ruang}
      existingNames={state.accounts.filter((a) => a.ruang === ruang).map((a) => a.name)}
      onSubmit={(input) => {
        // Prototipe tidak menawarkan Trading (`allowTrading` mati), jadi jenis ini tidak datang.
        if (input.pocket === 'trading') {
          return Promise.resolve({ ok: false, code: 'invalid' });
        }
        const ownerId = ruang === 'pribadi' ? (state.members[0]?.id ?? null) : null;
        store.addAccount(
          {
            ruang,
            ownerId,
            name: input.name,
            pocket: input.pocket,
            walletType: input.walletType,
            openedOn: today,
          },
          input.openingBalance,
        );
        return Promise.resolve({ ok: true });
      }}
    />
  );
}
