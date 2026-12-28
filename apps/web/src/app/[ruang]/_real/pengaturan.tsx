import Link from 'next/link';
import type { Ruang } from '@/features/ledger/types';
import type { AccountClosureVM, UserSettingsVM } from '@/server/ledger/settings';
import { buildSectionHref } from '@/features/shell/hrefs';
import {
  PengaturanBackIsland,
  PengaturanDeleteIsland,
  PengaturanPasswordIsland,
  PengaturanRuangIsland,
  PengaturanShortcutIsland,
} from './pengaturan-islands';

const WIDTH = 'flex flex-col gap-4 tablet:gap-5 laptop:max-w-180 laptop:pt-6';
const CARD = 'flex flex-col gap-3 rounded-2xl border border-hairline bg-surface p-4';

/** Pengaturan akun mode nyata (Server Component); form ganti kata sandi dimuat malas. */
export function PengaturanReal({
  ruang,
  settings,
  closure,
}: {
  ruang: Ruang;
  settings: UserSettingsVM;
  closure: AccountClosureVM;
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
      <div className={CARD}>
        <h2 className="text-title font-bold text-text">Papan ketik</h2>
        <PengaturanShortcutIsland />
      </div>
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
      <div className={CARD}>
        <h2 className="text-title font-bold text-text">Hapus akun</h2>
        <PengaturanDeleteIsland closure={closure} />
      </div>
    </section>
  );
}
