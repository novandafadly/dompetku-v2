'use client';

import { formatRupiah, fullDateLabel } from '@dompetku/domain';
import { useState, type SubmitEvent, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { MoneyText } from '@/components/ui/money-text';
import { TextField } from '@/components/ui/text-field';
import { WarningIcon } from '@/components/ui/icons/warning';
import { WarningOctagonIcon } from '@/components/ui/icons/warning-octagon';
import type { ActionResult } from '@/features/ledger/types';
import type { HasilBeli } from '../_actions/beranda';

function Peringatan({ bahaya = false, children }: { bahaya?: boolean; children: ReactNode }) {
  const Ikon = bahaya ? WarningOctagonIcon : WarningIcon;
  return (
    <p
      className={`flex items-start gap-2 text-label font-bold ${bahaya ? 'text-danger' : 'text-warning'}`}
    >
      <Ikon size={16} weight="fill" className="mt-0.5 shrink-0" />
      <span>{children}</span>
    </p>
  );
}

function Hasil({ data }: { data: NonNullable<HasilBeli> }) {
  const { sebelum, sesudah, sampai, hari, perHari, kurang, reason } = data;
  const baris: [string, number][] = [
    ['Sebelum pembelian', sebelum],
    ['Setelah pembelian', sesudah],
    kurang > 0 ? ['Kekurangan', kurang] : ['Sisa per hari', perHari],
  ];
  return (
    <div className="mt-3 flex flex-col gap-2 rounded-lg bg-surface-2 p-3 text-label">
      <p
        data-testid="jawaban-beli"
        className={`text-body font-extrabold ${kurang > 0 ? 'text-danger' : 'text-text'}`}
      >
        {kurang > 0 ? 'Belum bisa' : 'Bisa'}
      </p>
      <p className="font-bold">
        Sampai {fullDateLabel(sampai)} · {hari} hari
      </p>
      <dl className="space-y-1 [&_.num]:whitespace-normal! [&_.num]:[overflow-wrap:anywhere]">
        {baris.map(([label, nilai]) => (
          <div key={label} className="flex flex-wrap justify-between gap-x-2">
            <dt className="text-text-soft">{label}</dt>
            <dd className="ml-auto">
              <MoneyText value={nilai} />
            </dd>
          </div>
        ))}
      </dl>
      {kurang > 0 ? (
        <Peringatan bahaya>Lewat batas. Dana tidak cukup untuk pembelian ini.</Peringatan>
      ) : sesudah === 0 ? (
        <Peringatan>Dana aman habis. Tidak ada sisa untuk belanja lain.</Peringatan>
      ) : null}
      {reason?.kind === 'overdue' ? (
        <Peringatan>Hati-hati, ada {reason.count} tagihan lewat jatuh tempo.</Peringatan>
      ) : reason?.kind === 'pace' && sesudah > 0 ? (
        <Peringatan>
          Hati-hati, sisa per hari di bawah rata-rata pengeluaran 30 hari terakhir (
          {formatRupiah(reason.avgDaily)} per hari).
        </Peringatan>
      ) : null}
    </div>
  );
}

export default function FormBeli({
  onSimulasi,
}: {
  onSimulasi: (input: { harga: string }) => Promise<ActionResult<HasilBeli>>;
}) {
  const [invalid, setInvalid] = useState(false);
  const [harga, setHarga] = useState('');
  const [sibuk, setSibuk] = useState(false);
  const [hasil, setHasil] = useState<HasilBeli>(null);
  const [galat, setGalat] = useState('');

  async function hitung(e: SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    if (sibuk) return;
    setSibuk(true);
    setInvalid(false);
    setGalat('');
    setHasil(null);
    const gagal = 'Simulasi belum berhasil. Coba lagi.';
    try {
      const res = await onSimulasi({ harga });
      if (!res.ok) {
        if (res.error.code === 'invalid') setInvalid(true);
        else setGalat(gagal);
      } else if (!res.value) {
        setGalat('Tambahkan dompet sehari-hari untuk mulai simulasi.');
      } else {
        setHasil(res.value);
      }
    } catch {
      setGalat(gagal);
    } finally {
      setSibuk(false);
    }
  }

  return (
    <form onSubmit={(e) => void hitung(e)}>
      <p className="mb-3 text-label text-text-soft">
        Untuk belanja tambahan di luar tagihan dan anggaran wajib yang sudah disisihkan. Simulasi
        ini tidak mencatat transaksi.
      </p>
      <TextField
        label="Harga barang"
        inputMode="numeric"
        autoComplete="off"
        maxLength={32}
        placeholder={formatRupiah(150_000)}
        readOnly={sibuk}
        error={
          invalid
            ? 'Harga harus lebih dari Rp 0 dan maksimal Rp 10 triliun. Contoh 150rb.'
            : undefined
        }
        value={harga}
        onChange={(value) => {
          setHarga(value);
          setInvalid(false);
          setHasil(null);
          setGalat('');
        }}
      />
      <Button type="submit" className="mt-2 w-full" size="sm" loading={sibuk}>
        Simulasikan
      </Button>
      <div role="status" aria-atomic="true">
        {galat ? <Peringatan bahaya>{galat}</Peringatan> : null}
        {hasil ? <Hasil data={hasil} /> : null}
      </div>
    </form>
  );
}
