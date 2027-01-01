'use client';

import { formatRupiah } from '@dompetku/domain';
import { useState } from 'react';
import { MoneyInput } from '@/components/ui/money-input';
import { TextField } from '@/components/ui/text-field';
import { hitungBeli, MAKS_HARI, MAKS_RUPIAH, type HasilBeli } from './hitung';
import s from './simulasi.module.css';
import { useTertunda } from './umumkan';

// Tiga contoh tetap berdasarkan docs/product/sakuvo.md; kini hanya isian cepat untuk harga.
const CONTOH = [
  { nama: 'Jaket', harga: 500_000 },
  { nama: 'Tiket konser', harga: 1_500_000 },
  { nama: 'Ponsel', harga: 3_000_000 },
] as const;

const clamp = (v: number | null) => (v === null ? null : Math.min(v, MAKS_RUPIAH));

const PERLU = {
  saldo: 'Isi saldo dompet untuk melihat hasilnya.',
  hari: `Isi hari sampai gajian, 1 sampai ${String(MAKS_HARI)}.`,
  harga: 'Isi harga barang lebih dari Rp 0 untuk melihat hasilnya.',
} as const;

function ringkas(h: HasilBeli): string {
  if (h.kind === 'belum') return PERLU[h.perlu];
  if (!h.bisa) return `Belum bisa. Kurang ${formatRupiah(h.kurang)}.`;
  if (h.habis) return 'Bisa, tetapi dana aman habis.';
  return `Bisa. Sisa ${formatRupiah(h.perHari)} per hari selama ${String(h.hari)} hari.`;
}

function Hasil({ hasil }: { hasil: HasilBeli }) {
  if (hasil.kind === 'belum') return <p className={s.kosong}>{PERLU[hasil.perlu]}</p>;
  const { aman, sesudah, hari, perHari, kurang, bisa, habis } = hasil;
  const baris: [string, number, boolean?][] = [
    ['Aman dipakai sebelum membeli', aman],
    ['Setelah membeli', sesudah],
    kurang > 0 ? ['Kekurangan', kurang, true] : ['Sisa per hari', perHari],
  ];
  return (
    <div className={s.hasil} data-testid="hasil-beli">
      <p className={bisa ? s.jawaban : [s.jawaban, s.belum].join(' ')} data-testid="jawaban-beli">
        {bisa ? 'Bisa' : 'Belum bisa'}
      </p>
      <p className={s.keterangan}>Untuk {String(hari)} hari sampai gajian.</p>
      <dl>
        {baris.map(([label, nilai, bahaya]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd className={bahaya === true ? s.bahaya : undefined}>{formatRupiah(nilai)}</dd>
          </div>
        ))}
      </dl>
      {aman < 0 ? (
        <p className={s.peringatan}>
          Saldo belum menutup tagihan dan anggaran wajib, jadi tidak ada dana aman.
        </p>
      ) : kurang > 0 ? (
        <p className={s.peringatan}>Lewat batas. Dana tidak cukup untuk pembelian ini.</p>
      ) : habis ? (
        <p className={s.peringatan}>Dana aman habis. Tidak ada sisa untuk belanja lain.</p>
      ) : null}
    </div>
  );
}

export function SimulasiBeli() {
  const [saldo, setSaldo] = useState<number | null>(4_500_000);
  const [tagihan, setTagihan] = useState<number | null>(1_200_000);
  const [wajib, setWajib] = useState<number | null>(800_000);
  const [hariTeks, setHariTeks] = useState('10');
  const [harga, setHarga] = useState<number | null>(1_500_000);

  const hari = /^\d{1,3}$/.test(hariTeks) ? Number(hariTeks) : null;
  const hariSalah = hariTeks !== '' && (hari === null || hari < 1 || hari > MAKS_HARI);
  const hasil = hitungBeli({ saldo, tagihan, wajib, hari, harga });
  const umum = useTertunda(ringkas(hasil));

  return (
    <div className={s.kartu}>
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
        }}
      >
        <div className={s.isian}>
          <MoneyInput
            label="Saldo dompet"
            value={saldo}
            onChange={(v) => {
              setSaldo(clamp(v));
            }}
          />
          <MoneyInput
            label="Tagihan belum dibayar"
            value={tagihan}
            onChange={(v) => {
              setTagihan(clamp(v));
            }}
          />
          <MoneyInput
            label="Sisa anggaran wajib"
            value={wajib}
            onChange={(v) => {
              setWajib(clamp(v));
            }}
          />
          <TextField
            label="Hari sampai gajian"
            value={hariTeks}
            onChange={(v) => {
              if (/^\d{0,3}$/.test(v)) setHariTeks(v);
            }}
            inputMode="numeric"
            maxLength={3}
            autoComplete="off"
            hint="Hari ini ikut dihitung, hari gajian tidak. Gajian besok = 1."
            error={hariSalah ? `Isi 1 sampai ${String(MAKS_HARI)} hari.` : undefined}
          />
        </div>
        <fieldset className={s.contoh}>
          <legend>Contoh barang</legend>
          <div>
            {CONTOH.map((c) => (
              <label key={c.nama}>
                <input
                  type="radio"
                  name="contoh-barang"
                  checked={harga === c.harga}
                  onChange={() => {
                    setHarga(c.harga);
                  }}
                />
                <span>
                  {c.nama}
                  <b>{formatRupiah(c.harga)}</b>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <MoneyInput
          label="Harga barang"
          value={harga}
          onChange={(v) => {
            setHarga(clamp(v));
          }}
        />
      </form>
      <Hasil hasil={hasil} />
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
