'use client';

import { RuangSettingsForm } from '../../[ruang]/_real/pengaturan-client';
import { MulaiReal } from '../../[ruang]/_real/mulai';

/** Bingkai tinjauan visual: Panduan (S-mulai) dan pemilih bulu Pengaturan (0156). Data tiruan. */
export function FiturFrames() {
  return (
    <div className="flex flex-col gap-6">
      <div className="max-w-180">
        <MulaiReal ruang="pribadi" />
      </div>
      <div className="max-w-180 rounded-2xl border border-hairline bg-surface p-4">
        <h3 className="mb-3 text-body font-extrabold text-text">Pengaturan: Ruang</h3>
        <RuangSettingsForm initial={{ spaceMode: 'berdua', kasAktif: true, fur: 'abu' }} />
      </div>
    </div>
  );
}
