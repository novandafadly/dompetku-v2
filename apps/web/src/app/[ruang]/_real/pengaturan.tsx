import Link from 'next/link';
import type { Route } from 'next';
import type { Ruang } from '@/features/ledger/types';
import type { ReminderPrefsVM } from '@/features/pengaturan/pengingat-aturan';
import type { LeaveOverviewVM } from '@/server/ledger/keluar';
import type { AccountClosureVM, PaydayInfoVM, UserSettingsVM } from '@/server/ledger/settings';
import type { SecurityVM } from './pengaturan-client';
import { buildSectionHref } from '@/features/shell/hrefs';
import {
  PengaturanBackIsland,
  PengaturanDeleteIsland,
  PengaturanLeaveIsland,
  PengaturanPaydayIsland,
  PengaturanPasswordIsland,
  PengaturanPengingatIsland,
  PengaturanRuangIsland,
  PengaturanSecurityIsland,
  PengaturanShortcutIsland,
} from './pengaturan-islands';

const WIDTH = 'flex flex-col gap-4 tablet:gap-5 laptop:max-w-180 laptop:pt-6';
const CARD = 'flex flex-col gap-3 rounded-2xl border border-hairline bg-surface p-4';

/** Pengaturan akun mode nyata (Server Component); form ganti kata sandi dimuat malas. */
export function PengaturanReal({
  ruang,
  settings,
  closure,
  reminders,
  payday,
  admin = false,
  leave,
  archiveCount = 0,
  security,
}: {
  ruang: Ruang;
  settings: UserSettingsVM;
  closure: AccountClosureVM;
  reminders?: ReminderPrefsVM | undefined;
  payday?: PaydayInfoVM | undefined;
  /** Akun pengelola layanan: tautan ke layar Pengelola. */
  admin?: boolean;
  /** Ringkasan keluar dari Bersama; hanya bila Bersama berisi dua orang. */
  leave?: LeaveOverviewVM | undefined;
  archiveCount?: number;
  /** Cara masuk akun ini; tanpa nilai ini kartu Keamanan akun tidak tampil. */
  security?: SecurityVM | undefined;
}) {
  return (
    <section className={WIDTH}>
      <PengaturanBackIsland ruang={ruang} />
      <h1 className="text-headline font-extrabold text-text outline-none laptop:text-title-lg">
        Pengaturan
      </h1>
      <div className={CARD}>
        <h2 className="text-title font-bold text-text">Ruang</h2>
        <PengaturanRuangIsland initial={settings} />
      </div>
      {payday ? (
        <div className={CARD}>
          <h2 className="text-title font-bold text-text">Tanggal gajian</h2>
          <PengaturanPaydayIsland ruang={ruang} initial={payday} />
        </div>
      ) : null}
      {reminders ? (
        <div className={CARD}>
          <h2 className="text-title font-bold text-text">Pengingat</h2>
          <PengaturanPengingatIsland initial={reminders} />
        </div>
      ) : null}
      <div className={CARD}>
        <h2 className="text-title font-bold text-text">Papan ketik</h2>
        <PengaturanShortcutIsland />
      </div>
      {security ? (
        <div className={CARD}>
          <h2 className="text-title font-bold text-text">Keamanan akun</h2>
          <p className="text-body text-text-soft">
            Kelola passkey, aplikasi autentikator, dan kode pemulihan. Setiap perubahan meminta
            konfirmasi ulang dan dikabari lewat email.
          </p>
          <PengaturanSecurityIsland initial={security} />
        </div>
      ) : null}
      <div className={CARD}>
        <h2 className="text-title font-bold text-text">Kata sandi</h2>
        <p className="text-body text-text-soft">
          Mengganti kata sandi mengeluarkan semua perangkat lain dan memutus nomor WhatsApp yang
          terhubung.
        </p>
        <PengaturanPasswordIsland />
      </div>
      <div className={CARD}>
        <h2 className="text-title font-bold text-text">Data kamu</h2>
        <p className="text-body text-text-soft">
          Unduh transaksi yang tercatat sebagai CSV atau PDF dari halaman Laporan.
        </p>
        <Link
          href={buildSectionHref(ruang, 'laporan', '')}
          className="self-start text-body font-bold text-accent-text hover-pointer:underline"
        >
          Buka Laporan untuk ekspor
        </Link>
      </div>
      {leave ? (
        <div className={CARD}>
          <h2 className="text-title font-bold text-text">Bersama</h2>
          <PengaturanLeaveIsland overview={leave} />
        </div>
      ) : null}
      {archiveCount > 0 ? (
        <div className={CARD}>
          <h2 className="text-title font-bold text-text">Arsip Bersama</h2>
          <p className="text-body text-text-soft">
            Bersama yang sudah berakhir bisa kamu baca dan ekspor, tetapi tidak bisa diubah.
          </p>
          <Link
            href={`/${ruang}/arsip` as Route}
            className="self-start text-body font-bold text-accent-text hover-pointer:underline"
          >
            Buka arsip
          </Link>
        </div>
      ) : null}
      {admin ? (
        <div className={CARD}>
          <h2 className="text-title font-bold text-text">Pengelola</h2>
          <p className="text-body text-text-soft">Undangan beta, tempat, dan pendaftaran.</p>
          <Link
            href="/pengelola"
            className="self-start text-body font-bold text-accent-text hover-pointer:underline"
          >
            Buka layar Pengelola
          </Link>
        </div>
      ) : null}
      <div className={CARD}>
        <h2 className="text-title font-bold text-text">Hapus akun</h2>
        <PengaturanDeleteIsland closure={closure} />
      </div>
    </section>
  );
}
