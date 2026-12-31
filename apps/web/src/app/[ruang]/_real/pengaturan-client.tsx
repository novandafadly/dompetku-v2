'use client';

import { formatRupiah, fullDateLabel, todayWIB } from '@dompetku/domain';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useActionState, useState, useSyncExternalStore, useTransition } from 'react';
import { errorState, guardAction } from '@/lib/safe-action';
import { Button } from '@/components/ui/button';
import { focusRing } from '@/components/ui/styles';
import { PasswordField } from '@/features/auth/password-field';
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
import { changePasswordAction, deleteAccountAction, type FormState } from '@/server/auth/actions';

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
        <legend className="text-body font-semibold text-text">Cara kamu memakai DompetKu</legend>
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
