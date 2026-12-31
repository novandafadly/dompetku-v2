'use client';

import { formatRupiah, fullDateLabel, todayWIB } from '@dompetku/domain';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  useActionState,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  useTransition,
} from 'react';
import { errorState, guardAction } from '@/lib/safe-action';
import { Button } from '@/components/ui/button';
import { Sheet } from '@/components/ui/sheet';
import { focusRing } from '@/components/ui/styles';
import { PasswordField } from '@/features/auth/password-field';
import { PETUNJUK_ENTRI_BARU } from '@/components/brand/nama-lama';
import type { ReminderPrefsVM, ReminderTimezone } from '@/features/pengaturan/pengingat-aturan';
import { setShortcutEnabled, shortcutEnabled } from '@/features/shell/shortcut-pref';
import {
  cancelAccountDeletionAction,
  setPaydayRuleAction,
  updateReminderPrefsAction,
  updateSettingsAction,
} from '../_actions/pengaturan';
import { SelectField } from '@/components/ui/form-parts';
import type { Ruang } from '@/features/ledger/types';
import { MenuBack } from './menu-back';
import type { AccountClosureVM, PaydayInfoVM, UserSettingsVM } from '@/server/ledger/settings';
import type { LeaveOverviewVM } from '@/server/ledger/keluar';
import { leaveSharedAction, removePartnerAction } from '../_actions/keluar';
import {
  addPasskeyAction,
  addPasskeyOptionsAction,
  changePasswordAction,
  deleteAccountAction,
  passkeySignInOptionsAction,
  reauthPasskeyAction,
  reauthTotpAction,
  regenerateRecoveryCodesAction,
  removeAuthenticatorAction,
  removePasskeyAction,
  signOutOtherDevicesAction,
  totpBeginSettingsAction,
  totpConfirmSettingsAction,
  type FormState,
  type TotpSettingsBegin,
  type SecurityResult,
} from '@/server/auth/actions';
import { createCredential, getAssertion } from '../../(auth)/_components/passkey';

const IDLE: FormState = { kind: 'idle' };
const changePasswordGuarded = guardAction(changePasswordAction, errorState);
const deleteAccountGuarded = guardAction(deleteAccountAction, errorState);

export const PengaturanBack = MenuBack;

export function PasswordForm() {
  const [state, action, pending] = useActionState(changePasswordGuarded, IDLE);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const fieldError = (field: string) =>
    state.kind === 'error' && state.field === field ? state.message : undefined;
  return (
    <form
      action={(form) => {
        action(form);
        setCurrent('');
        setNext('');
      }}
      noValidate
      className="flex flex-col gap-4"
    >
      <PasswordField
        label="Kata sandi saat ini"
        name="current"
        autoComplete="current-password"
        value={current}
        onChange={setCurrent}
        error={fieldError('current')}
      />
      <PasswordField
        label="Kata sandi baru"
        name="password"
        autoComplete="new-password"
        value={next}
        onChange={setNext}
        error={fieldError('password')}
        hint="Minimal 12 karakter."
      />
      {state.kind === 'error' && state.field === undefined ? (
        <p role="alert" className="text-body font-medium text-danger">
          {state.message}
        </p>
      ) : null}
      {state.kind === 'done' ? (
        <p role="status" className="text-body font-medium text-text">
          {state.message}
        </p>
      ) : null}
      <Button type="submit" size="lg" loading={pending}>
        Ganti kata sandi
      </Button>
    </form>
  );
}

const ERROR_COPY: Record<string, string> = {
  partner_exists:
    'Pasanganmu masih tergabung di Bersama. Sendiri hanya bisa dipilih bila Bersama tidak berisi pasangan.',
  kas_in_use: 'Masih ada Kas Terpisah yang aktif. Arsipkan dulu sebelum mematikannya.',
};

function FieldError({ message }: { message: string }) {
  return (
    <p role="alert" className="text-body font-medium text-danger">
      {message}
    </p>
  );
}

const subscribeNever = () => () => undefined;

/** Pintasan `c` untuk Catat (WCAG 2.1.4): disimpan di perangkat ini, seperti tema. */
export function ShortcutSwitch() {
  const [, bump] = useState(0);
  // Server dan hidrasi memakai nilai bawaan (menyala); sesudahnya dibaca dari penyimpanan.
  const on = useSyncExternalStore(subscribeNever, shortcutEnabled, () => true);
  return (
    <label className="flex min-h-11 flex-wrap items-center gap-x-3 rounded-xl border border-hairline p-3">
      <input
        type="checkbox"
        role="switch"
        checked={on}
        onChange={(e) => {
          setShortcutEnabled(e.target.checked);
          bump((n) => n + 1);
        }}
        className={`size-5 shrink-0 accent-accent ${focusRing}`}
      />
      <span className="text-body font-bold text-text">Tekan C untuk mencatat</span>
      <span className="basis-full pl-8 text-body text-text-soft">
        Membuka Catat dari papan ketik di halaman mana pun. Berlaku di perangkat ini saja.
      </span>
    </label>
  );
}

/** Mode ruang (Sendiri/Berdua) dan saklar Kas Terpisah; simpan langsung, galat dari SQL ditampilkan. (Warna Meong ada di halaman Profil.) */
export function RuangSettingsForm({ initial }: { initial: UserSettingsVM }) {
  const router = useRouter();
  const [value, setValue] = useState(initial);
  const [error, setError] = useState<{ field: 'mode' | 'other'; message: string } | null>(null);
  const [pending, start] = useTransition();
  function save(patch: { spaceMode?: 'sendiri' | 'berdua'; kasAktif?: boolean }) {
    setError(null);
    start(async () => {
      const res = await updateSettingsAction(patch);
      if (res.ok) {
        setValue(res.value);
        router.refresh();
      } else {
        setError({
          field: patch.spaceMode === undefined ? 'other' : 'mode',
          message: ERROR_COPY[res.error.code] ?? 'Belum tersimpan. Coba lagi.',
        });
      }
    });
  }
  return (
    <div className="flex flex-col gap-4">
      <fieldset className="flex flex-col gap-2" disabled={pending}>
        <legend className="text-body font-semibold text-text">Cara kamu memakai Sakuvo</legend>
        {(
          [
            ['sendiri', 'Sendiri', 'Hanya ruang Pribadi.'],
            ['berdua', 'Berdua', 'Pribadi dan Bersama dengan pasangan atau keluarga.'],
          ] as const
        ).map(([id, label, hint]) => (
          <label
            key={id}
            className="flex min-h-11 flex-wrap items-center gap-x-3 rounded-xl border border-hairline p-3"
          >
            <input
              type="radio"
              name="space_mode"
              id={`mode-${id}`}
              checked={value.spaceMode === id}
              onChange={() => {
                save({ spaceMode: id });
              }}
              className={`size-5 shrink-0 accent-accent ${focusRing}`}
            />
            <span className="text-body font-bold text-text">{label}</span>
            <span className="basis-full pl-8 text-body text-text-soft">{hint}</span>
          </label>
        ))}
        {error?.field === 'mode' ? <FieldError message={error.message} /> : null}
      </fieldset>
      <label className="flex min-h-11 flex-wrap items-center gap-x-3 rounded-xl border border-hairline p-3">
        <input
          type="checkbox"
          role="switch"
          checked={value.kasAktif}
          disabled={pending}
          onChange={(e) => {
            save({ kasAktif: e.target.checked });
          }}
          className={`size-5 shrink-0 accent-accent ${focusRing}`}
        />
        <span className="text-body font-bold text-text">Kas Terpisah</span>
        <span className="basis-full pl-8 text-body text-text-soft">
          Saldo yang tidak masuk kekayaan bersih dan anggaran pribadi, misalnya kas kantor atau
          organisasi.
        </span>
      </label>
      {error !== null && error.field !== 'mode' ? <FieldError message={error.message} /> : null}
    </div>
  );
}

/**
 * Hapus akun (0155): saat belum diminta, form kata sandi + frasa HAPUS; saat masa tenggang,
 * tanggal penghapusan dan tombol batal. Sesudah permintaan, sesi berakhir (redirect ke masuk).
 */
export function DeleteAccountForm({ closure }: { closure: AccountClosureVM }) {
  const router = useRouter();
  const [state, action, pending] = useActionState(deleteAccountGuarded, IDLE);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [cancelPending, startCancel] = useTransition();
  const [cancelError, setCancelError] = useState(false);
  const fieldError = (field: string) =>
    state.kind === 'error' && state.field === field ? state.message : undefined;

  if (closure.status === 'pending' && closure.purgeAfter !== null) {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-body text-text">
          Akunmu dijadwalkan dihapus pada{' '}
          <strong>{fullDateLabel(todayWIB(new Date(closure.purgeAfter)))}</strong>. Sampai tanggal
          itu kamu masih bisa membatalkannya.
        </p>
        <Button
          type="button"
          size="lg"
          variant="secondary"
          loading={cancelPending}
          onClick={() => {
            setCancelError(false);
            startCancel(async () => {
              const res = await cancelAccountDeletionAction();
              if (res.ok) router.refresh();
              else setCancelError(true);
            });
          }}
        >
          Batalkan penghapusan
        </Button>
        {cancelError ? (
          <p role="alert" className="text-body font-medium text-danger">
            Belum berhasil dibatalkan. Coba lagi.
          </p>
        ) : null}
      </div>
    );
  }
  return (
    <form
      action={(form) => {
        action(form);
        setPassword('');
        setConfirm('');
      }}
      noValidate
      className="flex flex-col gap-4"
    >
      <p className="text-body text-text-soft">
        Setelah 30 hari, seluruh isi ruang Pribadimu dihapus permanen dan namamu diganti menjadi
        Pengguna terhapus. Kalau kamu masih berpasangan, Bersama langsung dibekukan hari ini: jadi
        arsip baca saja untuk kalian berdua, pasanganmu diberi tahu, dan masing-masing mendapat
        Bersama baru yang kosong. Arsip tetap arsip walau penghapusan dibatalkan. Sebelum 30 hari
        kamu bisa membatalkan penghapusan. Salinan cadangan sistem hilang sendiri sesuai masa
        simpannya.
      </p>
      <PasswordField
        label="Kata sandi"
        name="password"
        autoComplete="current-password"
        value={password}
        onChange={setPassword}
        error={fieldError('password')}
      />
      <label className="flex flex-col gap-1.5">
        <span className="text-body font-semibold text-text">Ketik HAPUS untuk mengonfirmasi</span>
        <input
          name="confirm"
          value={confirm}
          onChange={(e) => {
            setConfirm(e.target.value);
          }}
          autoComplete="off"
          className={`min-h-11 rounded-xl border border-hairline bg-surface-2 px-3 text-body text-text ${focusRing}`}
        />
        {fieldError('confirm') ? (
          <span role="alert" className="text-body font-medium text-danger">
            {fieldError('confirm')}
          </span>
        ) : null}
      </label>
      {state.kind === 'error' && state.field === undefined ? (
        <p role="alert" className="text-body font-medium text-danger">
          {state.message}
        </p>
      ) : null}
      <Button type="submit" size="lg" variant="danger" loading={pending}>
        Hapus akun saya
      </Button>
    </form>
  );
}

const REMINDER_ERROR_COPY: Record<string, string> = {
  invalid_timezone: 'Zona waktu belum didukung.',
  invalid_quiet_hours: 'Jam mulai dan selesai jam tenang harus berbeda.',
  invalid_max_per_day: 'Frekuensi maksimal harus antara 1 sampai 20 per hari.',
};

const MAX_PER_DAY_OPTIONS = Array.from({ length: 20 }, (_, i) => i + 1);

const TIMEZONE_OPTIONS: readonly { id: ReminderTimezone; label: string }[] = [
  { id: 'Asia/Jakarta', label: 'WIB (Asia/Jakarta)' },
  { id: 'Asia/Makassar', label: 'WITA (Asia/Makassar)' },
  { id: 'Asia/Jayapura', label: 'WIT (Asia/Jayapura)' },
];

/** Preferensi pengingat tagihan H-1 di aplikasi: waktu lokal, jam tenang, frekuensi, dan nominal. */
export function ReminderSettingsForm({ initial }: { initial: ReminderPrefsVM }) {
  const router = useRouter();
  const [value, setValue] = useState(initial);
  // Jam tenang diketik lewat draf lokal dan baru disimpan saat fokus keluar, supaya isian tidak
  // dikirim (dan dikunci) di tengah pengetikan.
  const [quietStart, setQuietStart] = useState(initial.quietStart);
  const [quietEnd, setQuietEnd] = useState(initial.quietEnd);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function save(patch: {
    timezone?: ReminderTimezone;
    quietStart?: string;
    quietEnd?: string;
    maxPerDay?: number;
    showAmounts?: boolean;
    inAppBillsH1?: boolean;
  }) {
    setError(null);
    setStatus(null);
    start(async () => {
      const res = await updateReminderPrefsAction(patch);
      if (res.ok) {
        setValue(res.value);
        setQuietStart(res.value.quietStart);
        setQuietEnd(res.value.quietEnd);
        setStatus('Preferensi pengingat tersimpan.');
        router.refresh();
      } else {
        setQuietStart(value.quietStart);
        setQuietEnd(value.quietEnd);
        setError(REMINDER_ERROR_COPY[res.error.code] ?? 'Belum tersimpan. Coba lagi.');
      }
    });
  }

  /** Simpan jam tenang dari nilai lokal saat blur; kosong atau tidak berubah = tidak menyimpan. */
  function commitQuiet(start: string, end: string) {
    if (!start || !end) {
      setQuietStart(value.quietStart);
      setQuietEnd(value.quietEnd);
      return;
    }
    if (start === value.quietStart && end === value.quietEnd) return;
    if (start === end) {
      setError(REMINDER_ERROR_COPY.invalid_quiet_hours ?? null);
      setQuietStart(value.quietStart);
      setQuietEnd(value.quietEnd);
      return;
    }
    save({ quietStart: start, quietEnd: end });
  }

  return (
    <div className="flex flex-col gap-4">
      <label className="flex min-h-11 flex-wrap items-start gap-x-3 gap-y-1 rounded-xl border border-hairline p-3">
        <input
          type="checkbox"
          role="switch"
          checked={value.inAppBillsH1}
          disabled={pending}
          onChange={(e) => {
            save({ inAppBillsH1: e.target.checked });
          }}
          className={`mt-0.5 size-5 shrink-0 accent-accent ${focusRing}`}
        />
        <span className="min-w-0 flex-1 text-body font-bold text-text">
          Pengingat tagihan H-1 di aplikasi
        </span>
        <span className="basis-full pl-8 text-body text-text-soft">
          Tampilkan pengingat sehari sebelum tagihan jatuh tempo. Tagihan yang sudah lunas,
          dilewati, dibatalkan, atau dipindah tanggal tidak diingatkan lagi.
        </span>
      </label>

      <label className="flex min-h-11 flex-wrap items-start gap-x-3 gap-y-1 rounded-xl border border-hairline p-3">
        <input
          type="checkbox"
          role="switch"
          checked={value.showAmounts}
          disabled={pending}
          onChange={(e) => {
            save({ showAmounts: e.target.checked });
          }}
          className={`mt-0.5 size-5 shrink-0 accent-accent ${focusRing}`}
        />
        <span className="min-w-0 flex-1 text-body font-bold text-text">
          Tampilkan nominal di pengingat
        </span>
        <span className="basis-full pl-8 text-body text-text-soft">
          Matikan bila ingin menyembunyikan angka nominal pada pengingat dalam aplikasi.
        </span>
      </label>

      <div className="grid grid-cols-1 gap-3 tablet:grid-cols-2">
        <label className="flex flex-col gap-1.5">
          <span className="text-body font-semibold text-text">Zona waktu</span>
          <select
            value={value.timezone}
            disabled={pending}
            onChange={(e) => {
              save({ timezone: e.target.value as ReminderTimezone });
            }}
            className={`min-h-11 rounded-xl border border-hairline bg-surface-2 px-3 text-body text-text ${focusRing}`}
          >
            {TIMEZONE_OPTIONS.map((tz) => (
              <option key={tz.id} value={tz.id}>
                {tz.label}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1.5">
          <span className="text-body font-semibold text-text">Maksimal pengingat per hari</span>
          <select
            value={value.maxPerDay}
            disabled={pending}
            onChange={(e) => {
              save({ maxPerDay: Number(e.target.value) });
            }}
            className={`min-h-11 rounded-xl border border-hairline bg-surface-2 px-3 text-body tabular-nums text-text ${focusRing}`}
          >
            {MAX_PER_DAY_OPTIONS.map((n) => (
              <option key={n} value={n}>
                {n} per hari
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="grid grid-cols-1 gap-3 tablet:grid-cols-2">
        <label className="flex flex-col gap-1.5">
          <span className="text-body font-semibold text-text">Jam tenang mulai</span>
          <input
            type="time"
            value={quietStart}
            onChange={(e) => {
              setQuietStart(e.target.value);
            }}
            onBlur={() => {
              commitQuiet(quietStart, quietEnd);
            }}
            className={`min-h-11 rounded-xl border border-hairline bg-surface-2 px-3 text-body tabular-nums text-text ${focusRing}`}
          />
        </label>

        <label className="flex flex-col gap-1.5">
          <span className="text-body font-semibold text-text">Jam tenang selesai</span>
          <input
            type="time"
            value={quietEnd}
            onChange={(e) => {
              setQuietEnd(e.target.value);
            }}
            onBlur={() => {
              commitQuiet(quietStart, quietEnd);
            }}
            className={`min-h-11 rounded-xl border border-hairline bg-surface-2 px-3 text-body tabular-nums text-text ${focusRing}`}
          />
        </label>
      </div>

      <p className="text-label text-text-soft">
        Pengingat yang jatuh di jam tenang ditunda sampai jam tenang berakhir. Kanal luar seperti
        email dan Web Push akan hadir berikutnya dengan persetujuan terpisah dan detail sensitif
        tersembunyi secara bawaan.
      </p>

      {error ? (
        <p role="alert" className="text-body font-medium text-danger">
          {error}
        </p>
      ) : null}
      {status ? (
        <p role="status" className="text-body font-medium text-text">
          {status}
        </p>
      ) : null}
    </div>
  );
}

const PAYDAY_ERROR_COPY: Record<string, string> = {
  invalid: 'Pilih tanggal antara 1 dan 31, atau kosongkan.',
};

function ruleText(rule: number | null): string {
  return rule === null ? 'bulan kalender' : `tanggal ${String(rule)}`;
}

/**
 * Tanggal gajian ruang ini (0173). Bebas saat ruang belum punya anggaran atau tagihan; sesudahnya
 * berlaku mulai periode berikutnya supaya anggaran dan tagihan yang sudah ada tidak bergeser. Teks
 * menyebut kapan berlaku; tanggalnya dihitung SQL.
 */
export function PaydayForm({ ruang, initial }: { ruang: Ruang; initial: PaydayInfoVM }) {
  const router = useRouter();
  const [info, setInfo] = useState(initial);
  const [value, setValue] = useState(info.rule === null ? '' : String(info.rule));
  const [result, setResult] = useState<
    { kind: 'ok'; message: string } | { kind: 'error'; message: string } | null
  >(null);
  const [pending, start] = useTransition();
  function save() {
    setResult(null);
    start(async () => {
      const rule = value === '' ? null : Number(value);
      const res = await setPaydayRuleAction(ruang, { rule });
      if (!res.ok) {
        setResult({
          kind: 'error',
          message: PAYDAY_ERROR_COPY[res.error.code] ?? 'Belum tersimpan. Coba lagi.',
        });
        return;
      }
      setInfo(res.value);
      setResult({
        kind: 'ok',
        message: res.value.pending
          ? `Tersimpan. Berlaku mulai periode yang dimulai ${fullDateLabel(res.value.pending.firstPayday)}.`
          : 'Tersimpan. Berlaku sekarang.',
      });
      router.refresh();
    });
  }
  return (
    <div className="flex flex-col gap-3">
      <p className="text-body text-text-soft">
        Sekarang: <strong className="text-text">{ruleText(info.rule)}</strong>. Periode berjalan{' '}
        {fullDateLabel(info.period.startsOn)} sampai {fullDateLabel(info.period.endsOn)}.
      </p>
      {info.pending ? (
        <p className="text-body text-text-soft">
          Menunggu: {ruleText(info.pending.rule)}, mulai periode{' '}
          {fullDateLabel(info.pending.firstPayday)}.
        </p>
      ) : null}
      {info.canChange ? (
        <>
          <SelectField
            label="Tanggal gajian"
            value={value}
            onChange={setValue}
            busy={pending}
            hint={
              info.immediate
                ? 'Berlaku langsung: ruang ini belum punya anggaran atau tagihan.'
                : 'Berlaku mulai periode berikutnya, supaya anggaran dan tagihan yang ada tidak bergeser.'
            }
          >
            <option value="">Tanpa tanggal (bulan kalender)</option>
            {Array.from({ length: 31 }, (_, i) => String(i + 1)).map((d) => (
              <option key={d} value={d}>
                Tanggal {d}
              </option>
            ))}
          </SelectField>
          {result?.kind === 'error' ? <FieldError message={result.message} /> : null}
          {result?.kind === 'ok' ? (
            <p role="status" className="text-body font-medium text-text">
              {result.message}
            </p>
          ) : null}
          <Button
            type="button"
            size="lg"
            loading={pending}
            disabled={value === (info.rule === null ? '' : String(info.rule))}
            onClick={save}
          >
            Simpan tanggal gajian
          </Button>
        </>
      ) : null}
    </div>
  );
}

/** Unduhan CSV (route handler), bukan halaman. */
const eksporHref = (ruang: string): string => `/${ruang}/laporan/ekspor`;

const ERR_LEAVE = 'Belum berhasil. Coba lagi sebentar lagi.';

/**
 * Keluar dari Bersama (0175). Dua langkah: ringkasan akibat dulu, baru konfirmasi. Pemilik ruang melihat
 * tombol "Keluarkan pasangan"; keduanya berakhir sama (arsip baca saja untuk berdua, Bersama baru kosong).
 */
export function LeaveSharedForm({ overview }: { overview: LeaveOverviewVM }) {
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [error, setError] = useState(false);
  const [done, setDone] = useState(false);
  const remove = overview.isOwner && overview.partnerName !== null;
  if (done) {
    return (
      <div role="status" className="flex flex-col gap-2 text-body text-text">
        <p>
          Selesai. Bersama yang lama sekarang jadi arsip baca saja, dan kamu punya Bersama baru yang
          kosong.
        </p>
        <Link
          href="/pribadi/arsip"
          className="self-start font-bold text-accent-text hover-pointer:underline"
        >
          Buka arsip
        </Link>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <p className="text-body text-text-soft">
        {remove
          ? 'Mengeluarkan pasangan mengakhiri Bersama untuk kalian berdua. Tidak perlu persetujuan.'
          : 'Keluar mengakhiri Bersama untuk kalian berdua. Tidak perlu persetujuan pasangan.'}{' '}
        Bersama yang lama dibekukan jadi arsip baca saja yang bisa dibuka dan diekspor oleh kalian
        berdua; masing-masing mendapat Bersama baru yang kosong. Catatan Pribadimu tidak berubah.
      </p>
      {open ? (
        <div className="flex flex-col gap-3 rounded-xl border border-hairline bg-surface-2 p-3">
          <h3 className="text-body font-bold text-text">Yang akan terjadi pada arsip</h3>
          <ul className="flex list-disc flex-col gap-1.5 pl-5 text-body text-text">
            <li>
              Saldo dompet Bersama dibekukan:{' '}
              {overview.accounts.length === 0
                ? 'belum ada dompet'
                : overview.accounts.map((a) => `${a.name} ${formatRupiah(a.balance)}`).join(', ')}
              . Uangnya tidak berpindah ke mana pun.
            </li>
            <li>
              {overview.unsettledAmount > 0
                ? `Patungan belum lunas ${formatRupiah(overview.unsettledAmount)}. Tidak menghalangi keluar; sisanya tetap tercatat di arsip.`
                : 'Tidak ada patungan yang belum lunas.'}
            </li>
            <li>
              {overview.pendingSettlements > 0
                ? `${String(overview.pendingSettlements)} pelunasan belum diterima; tetap tercatat di arsip, tidak bisa diterima lagi.`
                : 'Tidak ada pelunasan yang menunggu diterima.'}
            </li>
            <li>
              Unduh transaksi kapan saja dari arsip. Mau menyimpan salinan sebelum keluar?{' '}
              <a
                href={eksporHref('bersama')}
                className="font-bold text-accent-text hover-pointer:underline"
              >
                Unduh transaksi Bersama periode ini (CSV)
              </a>
              .{' '}
              {overview.partnerName
                ? `${overview.partnerName} diberi tahu lewat email dan Beranda (hanya siapa dan tanggalnya).`
                : ''}
            </li>
          </ul>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="lg"
              variant="danger"
              loading={pending}
              onClick={() => {
                setError(false);
                start(async () => {
                  const res = remove
                    ? await removePartnerAction('bersama')
                    : await leaveSharedAction('bersama');
                  if (res.ok) setDone(true);
                  else setError(true);
                });
              }}
            >
              {remove ? 'Ya, keluarkan pasangan' : 'Ya, keluar dari Bersama'}
            </Button>
            <Button
              type="button"
              size="lg"
              variant="secondary"
              onClick={() => {
                setOpen(false);
              }}
            >
              Batal
            </Button>
          </div>
          {error ? (
            <p role="alert" className="text-body font-medium text-danger">
              {ERR_LEAVE}
            </p>
          ) : null}
        </div>
      ) : (
        <Button
          type="button"
          size="lg"
          variant="secondary"
          onClick={() => {
            setOpen(true);
          }}
        >
          {remove ? 'Keluarkan pasangan' : 'Keluar dari Bersama'}
        </Button>
      )}
    </div>
  );
}

export interface SecurityVM {
  passkeys: { id: string; name: string; createdAt: string | null }[];
  hasTotp: boolean;
  recoveryRemaining: number;
  fresh: boolean;
}

const OTHER_DEVICES_NOTE =
  ' HP yang masih login baru keluar setelah kamu menekan "Keluar dari perangkat lain".';

const SEC_ERROR: Record<string, string> = {
  invalid: 'Kode salah. Coba lagi.',
  last_factor:
    'Ini satu-satunya cara masuk yang kuat. Tambah passkey atau aplikasi autentikator lain dulu.',
  failed: 'Tidak bisa diproses. Muat ulang halaman, lalu coba lagi.',
  no_factor: 'Cara konfirmasi ini tidak tersedia untuk akunmu.',
};

/**
 * Keamanan akun (CY-01): kelola cara masuk. Setiap perubahan butuh konfirmasi ulang dengan
 * passkey atau kode autentikator (berlaku 10 menit); server menolak menghapus faktor kuat terakhir.
 */
export function SecurityPanel({ initial: vm }: { initial: SecurityVM }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [confirmFor, setConfirmFor] = useState<(() => Promise<SecurityResult>) | null>(null);
  /** Galat verifikasi diri (kode salah, dijeda, passkey dibatalkan): tampil di dalam jendela. */
  const [reauthError, setReauthError] = useState<string | null>(null);
  /** Tombol yang memulai aksi: fokus kembali ke sana sesudah jendela verifikasi ditutup. */
  const [origin, setOrigin] = useState<HTMLElement | null>(null);
  const reauthFocus = useRef<HTMLElement | null>(null);
  const messageRef = useRef<HTMLParagraphElement>(null);
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState<string[] | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [totpOpen, setTotpOpen] = useState(false);
  const [totpPw, setTotpPw] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [scan, setScan] = useState<Extract<TotpSettingsBegin, { kind: 'scan' }> | null>(null);
  const [pwError, setPwError] = useState<string | undefined>(undefined);

  // Pesan hasil dirender di bawah kartu: di HP bisa di luar layar, jadi digulirkan ke tampilan.
  useEffect(() => {
    if (message !== null) messageRef.current?.scrollIntoView({ block: 'nearest' });
  }, [message]);

  const rememberOrigin = () => {
    setOrigin(document.activeElement instanceof HTMLElement ? document.activeElement : null);
  };
  const closeReauth = () => {
    setConfirmFor(null);
    setCode('');
    setReauthError(null);
  };

  const finish = (r: SecurityResult, okText: string, inSheet = false) => {
    if (r.kind === 'ok') {
      setMessage({ tone: 'ok', text: okText });
      closeReauth();
      setConfirmDelete(null);
      router.refresh();
      return true;
    }
    const text = r.kind === 'throttled' ? r.message : (SEC_ERROR[r.kind] ?? SEC_ERROR.failed ?? '');
    if (inSheet) setReauthError(text);
    else setMessage({ tone: 'error', text });
    return false;
  };

  /** Jalankan aksi; bila server minta konfirmasi ulang, tampilkan panel konfirmasi lalu ulangi. */
  const run = (fn: () => Promise<SecurityResult>, okText: string) => {
    setMessage(null);
    rememberOrigin();
    start(async () => {
      const r = await fn();
      if (r.kind === 'reauth') {
        setConfirmFor(() => async () => {
          const again = await fn();
          if (again.kind === 'reauth') {
            setReauthError('Verifikasi belum berlaku. Coba verifikasi lagi.');
            return again;
          }
          // Sudah terverifikasi: apa pun hasil aksinya (mis. satu-satunya cara masuk), jendela ditutup
          // dan hasilnya tampil di kartu.
          closeReauth();
          finish(again, okText);
          return again;
        });
        return;
      }
      finish(r, okText);
    });
  };

  const confirmTotp = () => {
    const next = confirmFor;
    if (!next) return;
    start(async () => {
      setReauthError(null);
      const r = await reauthTotpAction(code);
      if (r.kind !== 'ok') {
        finish(r, '', true);
        return;
      }
      await next();
    });
  };

  const confirmPasskey = () => {
    const next = confirmFor;
    if (!next) return;
    start(async () => {
      setReauthError(null);
      const opts = await passkeySignInOptionsAction();
      if (!opts.ok) {
        setReauthError(SEC_ERROR.failed ?? '');
        return;
      }
      const a = await getAssertion(opts.options);
      if ('error' in a) {
        setReauthError('Passkey dibatalkan atau tidak didukung perangkat ini.');
        return;
      }
      const r = await reauthPasskeyAction(a.response);
      if (r.kind !== 'ok') {
        finish(r, '', true);
        return;
      }
      await next();
    });
  };

  const beginTotp = () => {
    setMessage(null);
    rememberOrigin();
    setPwError(undefined);
    const pw = totpPw;
    const attempt = async (): Promise<SecurityResult> => {
      const r = await totpBeginSettingsAction(pw);
      if (r.kind === 'scan') {
        setScan(r);
        setTotpPw('');
        return { kind: 'ok' };
      }
      if (r.kind === 'reauth') return { kind: 'reauth' };
      if (r.field === 'password') setPwError(r.message);
      else setMessage({ tone: 'error', text: r.message });
      return { kind: 'failed' };
    };
    start(async () => {
      const r = await attempt();
      if (r.kind === 'reauth') {
        setConfirmFor(() => async () => {
          const again = await attempt();
          if (again.kind === 'reauth') {
            setReauthError('Verifikasi belum berlaku. Coba verifikasi lagi.');
          } else closeReauth();
          return again;
        });
      }
    });
  };

  const confirmSetup = () => {
    setMessage(null);
    start(async () => {
      const r = await totpConfirmSettingsAction(totpCode);
      if (r.kind === 'ok') {
        setScan(null);
        setTotpOpen(false);
        setTotpCode('');
        setMessage({
          tone: 'ok',
          text: 'Aplikasi autentikator terpasang. Perangkat lain tetap masuk; tekan "Keluar dari perangkat lain" bila perlu.',
        });
        router.refresh();
        return;
      }
      if (r.kind === 'reauth') {
        setScan(null);
        setTotpCode('');
        setMessage({
          tone: 'error',
          text: 'Sesi sudah lebih dari 10 menit. Mulai lagi dari awal; kode QR yang tadi tidak berlaku.',
        });
        return;
      }
      if (r.kind === 'throttled') setMessage({ tone: 'error', text: r.message });
      else
        setMessage({
          tone: 'error',
          text: 'Kode salah. Pastikan jam HP tepat, lalu ketik kode terbaru.',
        });
    });
  };

  const addPasskey = async (): Promise<SecurityResult> => {
    const opts = await addPasskeyOptionsAction();
    if (opts.kind === 'reauth') return { kind: 'reauth' };
    const c = await createCredential(opts.options);
    if ('error' in c) return { kind: 'failed' };
    return addPasskeyAction(c.response);
  };

  return (
    <div className="flex flex-col gap-4">
      <section aria-labelledby="sec-passkey" className="flex flex-col gap-2">
        <h3 id="sec-passkey" className="text-body font-bold text-text">
          Passkey
        </h3>
        {vm.passkeys.length === 0 ? (
          <p className="text-body text-text-soft">Belum ada passkey.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {vm.passkeys.map((p) => (
              <li
                key={p.id}
                className="flex items-center justify-between gap-3 rounded-lg border border-hairline p-3"
              >
                <span className="flex min-w-0 flex-col">
                  <span className="truncate text-body font-medium text-text">{p.name}</span>
                  <span className="text-caption text-text-soft">
                    {p.createdAt
                      ? `Dibuat ${fullDateLabel(p.createdAt.slice(0, 10))}`
                      : 'Tanggal tidak diketahui'}
                  </span>
                </span>
                {confirmDelete === p.id ? (
                  <span className="flex gap-2">
                    <Button
                      variant="danger-fill"
                      loading={pending}
                      onClick={() => {
                        run(
                          () => removePasskeyAction(p.id),
                          `Passkey dihapus.${OTHER_DEVICES_NOTE}`,
                        );
                      }}
                    >
                      Ya, hapus
                    </Button>
                    <Button
                      variant="secondary"
                      onClick={() => {
                        setConfirmDelete(null);
                      }}
                    >
                      Batal
                    </Button>
                  </span>
                ) : (
                  <Button
                    variant="danger"
                    aria-label={`Hapus passkey ${p.name}`}
                    onClick={() => {
                      setConfirmDelete(p.id);
                    }}
                  >
                    Hapus
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        <Button
          variant="secondary"
          loading={pending}
          onClick={() => {
            run(addPasskey, 'Passkey ditambahkan.');
          }}
        >
          Tambah passkey
        </Button>
      </section>

      <section aria-labelledby="sec-totp" className="flex flex-col gap-2">
        <h3 id="sec-totp" className="text-body font-bold text-text">
          Aplikasi autentikator
        </h3>
        <p className="text-body text-text-soft">{vm.hasTotp ? 'Terpasang.' : 'Belum terpasang.'}</p>
        {vm.hasTotp ? (
          confirmDelete === 'totp' ? (
            <span className="flex gap-2">
              <Button
                variant="danger-fill"
                loading={pending}
                onClick={() => {
                  run(
                    removeAuthenticatorAction,
                    `Aplikasi autentikator dihapus.${OTHER_DEVICES_NOTE}`,
                  );
                }}
              >
                Ya, hapus autentikator
              </Button>
              <Button
                variant="secondary"
                onClick={() => {
                  setConfirmDelete(null);
                }}
              >
                Batal
              </Button>
            </span>
          ) : (
            <Button
              variant="danger"
              onClick={() => {
                setConfirmDelete('totp');
              }}
            >
              Hapus autentikator
            </Button>
          )
        ) : totpOpen ? (
          scan ? (
            <div className="flex flex-col gap-3">
              <p className="text-body text-text-soft">
                Buka aplikasi autentikator, tambah akun, lalu pindai kode QR. Tidak bisa memindai?
                Ketik kunci di bawahnya.
              </p>
              <p className="text-body text-text-soft">{PETUNJUK_ENTRI_BARU}</p>
              <div className="flex flex-col items-center gap-3 rounded-xl border border-hairline bg-surface-2 p-4">
                <svg
                  role="img"
                  aria-label="Kode QR untuk aplikasi autentikator"
                  viewBox={`0 0 ${String(scan.qrSize)} ${String(scan.qrSize)}`}
                  className="size-48 rounded-md"
                  shapeRendering="crispEdges"
                >
                  <rect width="100%" height="100%" fill="#fff" />
                  <path d={scan.qrPath} fill="#000" />
                </svg>
                <p className="text-caption font-semibold text-text-soft">Kunci manual</p>
                <code className="text-center text-label font-bold tabular-nums break-all text-text">
                  {scan.secret.replace(/(.{4})/g, '$1 ').trim()}
                </code>
              </div>
              <label htmlFor="totp-setup-code" className="text-body text-text-soft">
                Kode 6 angka dari aplikasi autentikator
              </label>
              <input
                id="totp-setup-code"
                inputMode="numeric"
                autoComplete="one-time-code"
                value={totpCode}
                onChange={(e) => {
                  setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6));
                }}
                className="num h-12 rounded-lg border border-border bg-bg px-3 text-title font-bold text-text"
              />
              <Button loading={pending} disabled={totpCode.length !== 6} onClick={confirmSetup}>
                Verifikasi dan pasang
              </Button>
              <Button
                variant="text"
                onClick={() => {
                  setScan(null);
                  setTotpOpen(false);
                  setTotpCode('');
                }}
              >
                Batal
              </Button>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              <PasswordField
                label="Kata sandi kamu"
                name="totp-password"
                autoComplete="current-password"
                value={totpPw}
                onChange={setTotpPw}
                error={pwError}
              />
              <Button loading={pending} disabled={totpPw === ''} onClick={beginTotp}>
                Lanjut
              </Button>
              <Button
                variant="text"
                onClick={() => {
                  setTotpOpen(false);
                  setTotpPw('');
                }}
              >
                Batal
              </Button>
            </div>
          )
        ) : (
          <Button
            variant="secondary"
            onClick={() => {
              setTotpOpen(true);
            }}
          >
            Pasang autentikator
          </Button>
        )}
      </section>

      <section aria-labelledby="sec-pulih" className="flex flex-col gap-2">
        <h3 id="sec-pulih" className="text-body font-bold text-text">
          Kode pemulihan
        </h3>
        <p className="text-body text-text-soft">
          {`${String(vm.recoveryRemaining)} kode belum terpakai. Membuat ulang menghanguskan semua kode yang lama.`}
        </p>
        <Button
          variant="secondary"
          loading={pending}
          onClick={() => {
            setMessage(null);
            start(async () => {
              const r = await regenerateRecoveryCodesAction();
              if (r.kind === 'ok') {
                setCodes(r.codes);
                router.refresh();
                return;
              }
              setConfirmFor(() => async () => {
                const again = await regenerateRecoveryCodesAction();
                if (again.kind === 'ok') {
                  setCodes(again.codes);
                  router.refresh();
                  setConfirmFor(null);
                  setCode('');
                  return { kind: 'ok' } as const;
                }
                return { kind: 'reauth' } as const;
              });
            });
          }}
        >
          Buat ulang kode pemulihan
        </Button>
        {codes ? (
          <div role="status" className="flex flex-col gap-2 rounded-lg border border-hairline p-3">
            <p className="text-body font-medium text-text">
              Simpan kode ini sekarang. Kode tidak ditampilkan lagi.
            </p>
            <ul aria-label="Kode pemulihan baru" className="grid grid-cols-2 gap-2">
              {codes.map((c) => (
                <li key={c} className="num text-body font-bold text-text">
                  {c}
                </li>
              ))}
            </ul>
            <Button
              variant="secondary"
              onClick={() => {
                setCodes(null);
              }}
            >
              Sudah kusimpan
            </Button>
          </div>
        ) : null}
      </section>

      <section aria-labelledby="sec-sesi" className="flex flex-col gap-2">
        <h3 id="sec-sesi" className="text-body font-bold text-text">
          Perangkat lain
        </h3>
        <p className="text-body text-text-soft">
          Keluarkan semua perangkat lain dari akunmu. Nomor WhatsApp yang terhubung ikut diputus.
        </p>
        <Button
          variant="secondary"
          loading={pending}
          onClick={() => {
            run(signOutOtherDevicesAction, 'Semua perangkat lain sudah keluar.');
          }}
        >
          Keluar dari perangkat lain
        </Button>
      </section>

      <Sheet
        open={confirmFor !== null}
        onOpenChange={(o) => {
          if (!o) closeReauth();
        }}
        title="Verifikasi diri"
        returnFocus={origin}
        initialFocus={reauthFocus}
      >
        <p className="text-body text-text-soft">
          Demi keamanan akun, pastikan dulu ini kamu. Setelah itu, perubahannya langsung
          dilanjutkan.
        </p>
        {vm.hasTotp ? (
          <div className="flex flex-col gap-2">
            <label htmlFor="reauth-code" className="text-body text-text-soft">
              Kode 6 angka dari aplikasi autentikator
            </label>
            <input
              id="reauth-code"
              ref={(el) => {
                reauthFocus.current = el;
              }}
              inputMode="numeric"
              autoComplete="one-time-code"
              value={code}
              onChange={(e) => {
                setCode(e.target.value.replace(/\D/g, '').slice(0, 6));
              }}
              className="num h-12 rounded-lg border border-border bg-bg px-3 text-title font-bold text-text"
            />
            <Button loading={pending} disabled={code.length !== 6} onClick={confirmTotp}>
              Verifikasi dengan kode
            </Button>
          </div>
        ) : null}
        {vm.passkeys.length > 0 ? (
          <Button
            ref={(el) => {
              if (!vm.hasTotp) reauthFocus.current = el;
            }}
            variant="secondary"
            loading={pending}
            onClick={confirmPasskey}
          >
            Verifikasi dengan passkey
          </Button>
        ) : null}
        {reauthError === null ? null : (
          <p role="alert" className="text-body font-medium text-danger">
            {reauthError}
          </p>
        )}
        <Button variant="text" onClick={closeReauth}>
          Batal
        </Button>
      </Sheet>
      {message ? (
        <p
          ref={messageRef}
          role={message.tone === 'error' ? 'alert' : 'status'}
          className={`text-body font-medium ${message.tone === 'error' ? 'text-danger' : 'text-text'}`}
        >
          {message.text}
        </p>
      ) : null}
    </div>
  );
}
