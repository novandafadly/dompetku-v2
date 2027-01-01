'use client';

import { formatRupiah } from '@dompetku/domain';
import { useState } from 'react';
import { MoneyInput } from '@/components/ui/money-input';
import { TextField } from '@/components/ui/text-field';
import { hitungPorsi, MAKS_RUPIAH, type HasilPorsi, type Orang } from './hitung';
import s from './simulasi.module.css';
import { useTertunda } from './umumkan';

const CONTOH = [
  { porsi: '50:50', kamu: 50, keterangan: '50 persen untuk kamu dan 50 persen untuk pasangan' },
  { porsi: '60:40', kamu: 60, keterangan: '60 persen untuk kamu dan 40 persen untuk pasangan' },
  { porsi: '70:30', kamu: 70, keterangan: '70 persen untuk kamu dan 30 persen untuk pasangan' },
] as const;

const clamp = (v: number | null) => (v === null ? null : Math.min(v, MAKS_RUPIAH));
const PERSEN = /^\d{1,3}$/;
const persenDari = (teks: string): number | null => {
  if (!PERSEN.test(teks)) return null;
  const n = Number(teks);
  return n <= 100 ? n : null;
};

const PERLU = {
  target: 'Isi target lebih dari Rp 0 untuk melihat hasilnya.',
  porsi: 'Isi porsi 0 sampai 100 persen untuk melihat hasilnya.',
} as const;

function sisaTeks(o: Orang): string {
  return o.lebih > 0
    ? `porsi terpenuhi, ${formatRupiah(o.lebih)} di atas porsi`
    : `sisa ${formatRupiah(o.sisa)}`;
}

function ringkas(h: HasilPorsi): string {
  if (h.kind === 'belum') return PERLU[h.perlu];
  return `Kamu ${sisaTeks(h.kamu)}. Pasangan ${sisaTeks(h.pasangan)}. Progres ${String(h.progres)} persen.`;
}

function Baris({ nama, o }: { nama: string; o: Orang }) {
  return (
    <div data-testid={`sisa-${nama.toLowerCase()}`}>
      <dt>
        Sisa {nama.toLowerCase()} <small>porsi {formatRupiah(o.porsi)}</small>
      </dt>
      <dd>{formatRupiah(o.sisa)}</dd>
      {o.lebih > 0 ? <p className={s.lebih}>{formatRupiah(o.lebih)} di atas porsi</p> : null}
    </div>
  );
}

export function SimulasiPorsi() {
  const [target, setTarget] = useState<number | null>(10_000_000);
  const [kamuTeks, setKamuTeks] = useState('60');
  const [pasanganTeks, setPasanganTeks] = useState('40');
  const [setorKamu, setSetorKamu] = useState<number | null>(2_000_000);
  const [setorPasangan, setSetorPasangan] = useState<number | null>(1_000_000);

  const kamuPersen = persenDari(kamuTeks);
  const hasil = hitungPorsi({ target, kamuPersen, setorKamu, setorPasangan });
  const umum = useTertunda(ringkas(hasil));

  // Isian lain menyesuaikan supaya total tetap 100, seperti di aplikasi.
  function ubahPersen(sisi: 'kamu' | 'pasangan', teks: string) {
    if (!/^\d{0,3}$/.test(teks)) return;
    const n = persenDari(teks);
    const lain = n === null ? '' : String(100 - n);
    if (sisi === 'kamu') {
      setKamuTeks(teks);
      setPasanganTeks(lain);
    } else {
      setPasanganTeks(teks);
      setKamuTeks(lain);
    }
  }
  const persenSalah = (teks: string) => teks !== '' && persenDari(teks) === null;

  return (
    <div className={s.kartu}>
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
        }}
      >
        <MoneyInput
          label="Target tabungan bersama"
          value={target}
          onChange={(v) => {
            setTarget(clamp(v));
          }}
        />
        <fieldset className={s.contoh}>
          <legend>Contoh porsi kamu dan pasangan</legend>
          <div>
            {CONTOH.map((c) => (
              <label key={c.porsi}>
                <input
                  type="radio"
                  name="contoh-porsi"
                  aria-label={`${c.porsi}, ${c.keterangan}`}
                  checked={kamuPersen === c.kamu}
                  onChange={() => {
                    ubahPersen('kamu', String(c.kamu));
                  }}
                />
                <span>{c.porsi}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <div className={s.isian}>
          <TextField
            label="Porsi kamu (%)"
            value={kamuTeks}
            onChange={(v) => {
              ubahPersen('kamu', v);
            }}
            inputMode="numeric"
            maxLength={3}
            autoComplete="off"
            error={persenSalah(kamuTeks) ? 'Isi 0 sampai 100.' : undefined}
          />
          <TextField
            label="Porsi pasangan (%)"
            value={pasanganTeks}
            onChange={(v) => {
              ubahPersen('pasangan', v);
            }}
            inputMode="numeric"
            maxLength={3}
            autoComplete="off"
            hint="Menyesuaikan, total tetap 100."
            error={persenSalah(pasanganTeks) ? 'Isi 0 sampai 100.' : undefined}
          />
          <MoneyInput
            label="Sudah disetor kamu"
            value={setorKamu}
            onChange={(v) => {
              setSetorKamu(clamp(v));
            }}
          />
          <MoneyInput
            label="Sudah disetor pasangan"
            value={setorPasangan}
            onChange={(v) => {
              setSetorPasangan(clamp(v));
            }}
          />
        </div>
      </form>
      {hasil.kind === 'belum' ? (
        <p className={s.kosong}>{PERLU[hasil.perlu]}</p>
      ) : (
        <div className={s.hasil} data-testid="hasil-porsi">
          <p className={s.keterangan}>
            {formatRupiah(hasil.terkumpul)} dari {formatRupiah(hasil.target)}
            {hasil.tercapai ? ' · target tercapai' : ''}
          </p>
          <p className={s.jawaban}>{String(hasil.progres)}%</p>
          <progress
            className={s.bersama}
            value={hasil.progres}
            max={100}
            aria-label="Progres tabungan bersama"
          />
          <dl>
            <Baris nama="Kamu" o={hasil.kamu} />
            <Baris nama="Pasangan" o={hasil.pasangan} />
          </dl>
          <small>Sisa porsi untuk mencapai target, bukan setoran bulanan.</small>
        </div>
      )}
      <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {umum}
      </p>
      <small className={s.privasi}>
        Dihitung di perangkatmu. Angkamu tidak dikirim, tidak disimpan, dan tidak masuk ke alamat
        halaman.
      </small>
    </div>
  );
}
