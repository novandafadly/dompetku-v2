'use client';

import { useState } from 'react';
import { SelectField } from '@/components/ui/form-parts';
import { focusRing } from '@/components/ui/styles';

const DAYS = Array.from({ length: 31 }, (_, i) => String(i + 1));

/**
 * Pilihan rumah tangga di langkah terakhir akun dari undangan beta: tanggal gajian (boleh kosong =
 * bulan kalender, bisa diubah di Pengaturan) dan Sendiri/Berdua. Berdua tanpa tempat kedua
 * dinonaktifkan dengan penjelasan; bila tempat habis setelah halaman dibuka, server menolak tanpa
 * membuat apa pun dan pesan galat menawarkan Sendiri.
 */
export function HouseholdFields({
  initialSeats,
  pairPossible,
}: {
  initialSeats: 1 | 2;
  pairPossible: boolean;
}) {
  const [payday, setPayday] = useState('');
  const [seats, setSeats] = useState<'1' | '2'>(initialSeats === 2 && pairPossible ? '2' : '1');
  return (
    <div className="flex flex-col gap-4">
      <input type="hidden" name="payday" value={payday} />
      <input type="hidden" name="seats" value={seats} />
      <SelectField
        label="Tanggal gajian"
        value={payday}
        onChange={setPayday}
        busy={false}
        hint="Periode bulananmu mulai di tanggal ini. Kosongkan untuk bulan kalender; bisa diubah di Pengaturan."
      >
        <option value="">Tanpa tanggal (bulan kalender)</option>
        {DAYS.map((d) => (
          <option key={d} value={d}>
            Tanggal {d}
          </option>
        ))}
      </SelectField>
      <fieldset className="flex flex-col gap-2">
        <legend className="text-body font-semibold text-text">Cara kamu memakai DompetKu</legend>
        {(
          [
            ['1', 'Sendiri', 'Hanya ruang Pribadi. Pasangan bisa diundang nanti.'],
            [
              '2',
              'Berdua',
              pairPossible
                ? 'Pribadi dan Bersama. Satu tempat disiapkan untuk pasanganmu.'
                : 'Tempat untuk pasangan belum tersedia. Pilih Sendiri; kamu bisa mengundang pasangan nanti.',
            ],
          ] as const
        ).map(([id, label, hint]) => {
          const disabled = id === '2' && !pairPossible;
          return (
            <label
              key={id}
              className={`flex min-h-11 flex-wrap items-center gap-x-3 rounded-xl border border-hairline p-3 ${disabled ? 'opacity-70' : ''}`}
            >
              <input
                type="radio"
                name="seats_choice"
                checked={seats === id}
                disabled={disabled}
                onChange={() => {
                  setSeats(id);
                }}
                className={`size-5 shrink-0 accent-accent ${focusRing}`}
              />
              <span className="text-body font-bold text-text">{label}</span>
              <span className="basis-full pl-8 text-body text-text-soft">{hint}</span>
            </label>
          );
        })}
      </fieldset>
    </div>
  );
}
