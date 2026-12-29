'use client';

import { formatRupiah } from '@dompetku/domain';
import { lazy, Suspense, useEffect, useId, useRef, useState, type SubmitEvent } from 'react';
import { Button } from '@/components/ui/button';
import { FieldError } from '@/components/ui/field-messages';
import { ArrowLeftIcon } from '@/components/ui/icons/arrow-left';
import { IconButton } from '@/components/ui/icon-button';
import { MoneyText } from '@/components/ui/money-text';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { Sheet } from '@/components/ui/sheet';
import { TextField } from '@/components/ui/text-field';
import type { ActionResult, Ruang } from '@/features/ledger/types';
import type { DaftarPemetaan, ReviewPemetaan } from '@/features/rencana/pemetaan';
import type { AlokasiAnggaran } from '../_actions/rencana';

const muatModul = () => import('./pemetaan-anggaran');
const PemetaanAnggaran = lazy(muatModul);

const pos = [
  {
    id: 'kebutuhan',
    label: 'Kebutuhan',
    warna: 'bg-chart-aman',
    contoh: 'Sewa, makan, transportasi',
  },
  { id: 'keinginan', label: 'Keinginan', warna: 'bg-chart-tagihan', contoh: 'Hobi dan hiburan' },
  {
    id: 'tabungan',
    label: 'Tabungan',
    warna: 'bg-chart-income',
    contoh: 'Dana darurat dan tujuan',
  },
] as const;
const standar = { kebutuhan: '50', keinginan: '30', tabungan: '20' };
type Porsi = Omit<AlokasiAnggaran, 'pendapatan'>;

function persentase(nilai: typeof standar): Porsi | null {
  if (!pos.every(({ id }) => /^\d{1,3}$/.test(nilai[id]))) return null;
  const kebutuhan = Number(nilai.kebutuhan);
  const keinginan = Number(nilai.keinginan);
  const tabungan = Number(nilai.tabungan);
  return kebutuhan + keinginan + tabungan === 100 ? { kebutuhan, keinginan, tabungan } : null;
}

export default function TemplateAnggaran({
  ruang,
  month,
  periode,
  hitung,
  tutup,
}: {
  ruang: Ruang;
  month: string;
  periode: string;
  hitung: (input: Porsi & { pendapatan: string }) => Promise<ActionResult<AlokasiAnggaran>>;
  tutup: () => void;
}) {
  const form = useId();
  const nominal = useRef<HTMLInputElement>(null);
  const [pendapatan, setPendapatan] = useState('');
  const [mode, setMode] = useState('standar');
  const [kustom, setKustom] = useState(standar);
  const [sibuk, setSibuk] = useState(false);
  const [galat, setGalat] = useState<'pendapatan' | 'persentase' | 'jaringan' | 'versi' | null>(
    null,
  );
  const [hasil, setHasil] = useState<AlokasiAnggaran | null>(null);
  const [daftar, setDaftar] = useState<DaftarPemetaan | null>(null);
  const [review, setReview] = useState<ReviewPemetaan | null>(null);
  // Beri waktu agar ketukan kedua pada Periksa tidak mengenai Terapkan.
  const [siap, setSiap] = useState<ReviewPemetaan | null>(null);
  useEffect(() => {
    if (!review || review.konflik.length) return;
    const timer = window.setTimeout(() => {
      setSiap(review);
    }, 500);
    return () => {
      window.clearTimeout(timer);
    };
  }, [review]);
  const porsi = persentase(mode === 'standar' ? standar : kustom);

  useEffect(() => {
    if (galat === 'pendapatan' && !sibuk) nominal.current?.focus();
  }, [galat, sibuk]);

  async function petakan() {
    if (sibuk) return;
    setSibuk(true);
    setGalat(null);
    try {
      const { muatPemetaanAction } = await muatModul();
      const res = await muatPemetaanAction(ruang, { month });
      if (res.ok) setDaftar(res.value);
      else setGalat(res.error.code === 'conflict' ? 'versi' : 'jaringan');
    } catch {
      setGalat('jaringan');
    } finally {
      setSibuk(false);
    }
  }

  function kembali() {
    if (sibuk) return;
    if (review) setReview(null);
    else setDaftar(null);
  }

  function reset() {
    setGalat(null);
    setHasil(null);
  }

  async function kirim(e: SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    if (sibuk) return;
    if (!porsi) {
      setGalat('persentase');
      return;
    }
    reset();
    setSibuk(true);
    try {
      const res = await hitung({ pendapatan, ...porsi });
      if (res.ok) setHasil(res.value);
      else if (res.error.code === 'invalid')
        setGalat(res.error.field === 'pendapatan' ? 'pendapatan' : 'persentase');
      else setGalat('jaringan');
    } catch {
      setGalat('jaringan');
    } finally {
      setSibuk(false);
    }
  }

  return (
    <Sheet
      open
      title={review ? 'Periksa anggaran' : daftar ? 'Petakan kategori' : 'Bagi pendapatan'}
      headerStart={
        daftar ? (
          <IconButton
            label="Kembali"
            icon={<ArrowLeftIcon size={18} />}
            onClick={kembali}
            disabled={sibuk}
          />
        ) : null
      }
      onBackButton={daftar ? kembali : undefined}
      tint={ruang}
      onOpenChange={() => {
        if (!review || !sibuk) tutup();
      }}
      footer={
        <div className="flex gap-2">
          {daftar ? (
            <>
              <Button variant="text" size="sm" onClick={tutup} disabled={sibuk}>
                Batal
              </Button>
              <Button
                type="submit"
                size="sm"
                className="grow"
                form={form}
                loading={sibuk}
                disabled={
                  review
                    ? siap !== review || review.konflik.length > 0
                    : daftar.kategori.length === 0
                }
              >
                {review ? 'Terapkan anggaran' : 'Periksa anggaran'}
              </Button>
            </>
          ) : hasil ? (
            <>
              <Button variant="text" size="sm" onClick={tutup}>
                Selesai
              </Button>
              <Button className="grow" size="sm" loading={sibuk} onClick={() => void petakan()}>
                Petakan kategori
              </Button>
            </>
          ) : (
            <>
              <Button variant="text" onClick={tutup}>
                Lewati
              </Button>
              <Button form={form} type="submit" className="grow" loading={sibuk}>
                Lihat pembagian
              </Button>
            </>
          )}
        </div>
      }
    >
      <p className="text-label font-medium text-text-soft">
        {ruang === 'pribadi' ? 'Pribadi' : 'Bersama'} · {periode}
      </p>
      {daftar && porsi && hasil ? (
        <Suspense fallback={<p role="status">Memuat kategori…</p>}>
          <PemetaanAnggaran
            form={form}
            ruang={ruang}
            daftar={daftar}
            hasil={hasil}
            dasar={{ month, pendapatan, ...porsi, versi: daftar.versi }}
            review={review}
            siap={siap === review}
            setReview={setReview}
            sibuk={sibuk}
            setSibuk={setSibuk}
            tutup={tutup}
          />
        </Suspense>
      ) : (
        <>
          <form id={form} onSubmit={(e) => void kirim(e)}>
            <fieldset disabled={sibuk} className="flex min-w-0 flex-col gap-3">
              <TextField
                inputRef={nominal}
                label="Pendapatan bersih"
                autoComplete="off"
                inputMode="numeric"
                placeholder={formatRupiah(10_000_000)}
                maxLength={32}
                value={pendapatan}
                onChange={(value) => {
                  setPendapatan(value);
                  reset();
                }}
                error={
                  galat === 'pendapatan'
                    ? 'Masukkan pendapatan lebih dari Rp 0 hingga Rp 10 triliun.'
                    : undefined
                }
              />
              <SegmentedControl
                label="Cara membagi pendapatan"
                items={[
                  { value: 'standar', label: '50/30/20' },
                  { value: 'kustom', label: 'Kustom' },
                ]}
                value={mode}
                onChange={(value) => {
                  setMode(value);
                  reset();
                }}
              />
              {mode === 'kustom' ? (
                <div
                  role="group"
                  aria-label="Persentase alokasi"
                  aria-describedby={galat === 'persentase' ? form + '-galat' : undefined}
                  className="grid grid-cols-3 gap-2"
                >
                  {pos.map(({ id, label }) => (
                    <TextField
                      key={id}
                      label={label + ' (%)'}
                      inputMode="numeric"
                      autoComplete="off"
                      value={kustom[id]}
                      onChange={(value) => {
                        setKustom({ ...kustom, [id]: value });
                        reset();
                      }}
                    />
                  ))}
                </div>
              ) : null}
              {galat === 'persentase' || galat === 'jaringan' || galat === 'versi' ? (
                <div role="alert">
                  <FieldError id={form + '-galat'}>
                    {galat === 'persentase'
                      ? 'Gunakan bilangan bulat 0–100 dengan total 100%.'
                      : galat === 'versi'
                        ? 'Periode berubah. Buka ulang Rencana.'
                        : 'Pembagian belum berhasil. Coba lagi.'}
                  </FieldError>
                </div>
              ) : null}
            </fieldset>
          </form>
          <div role="status" aria-atomic="true" className="flex flex-col gap-3">
            {hasil ? (
              <p className="text-label font-bold">Pembagian {formatRupiah(hasil.pendapatan)}</p>
            ) : null}
            {porsi ? (
              <>
                <div aria-hidden="true" className="flex h-3 gap-0.5 overflow-hidden rounded-sm">
                  {pos.map(({ id, warna }) =>
                    porsi[id] === 0 ? null : (
                      <span key={id} className={warna} style={{ flex: porsi[id] }} />
                    ),
                  )}
                </div>
                <dl className="flex flex-col gap-3">
                  {pos.map(({ id, warna, label, contoh }) => (
                    <div
                      key={id}
                      className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1"
                    >
                      <dt className="flex items-center gap-2 text-label font-semibold">
                        <span className={`size-2.5 rounded-xs ${warna}`} aria-hidden="true" />
                        {label}
                        <span className="text-text-soft">{porsi[id]}%</span>
                      </dt>
                      <dd className="ml-auto max-w-full text-meta text-text-muted">
                        {hasil ? (
                          <MoneyText
                            value={hasil[id]}
                            className="text-text whitespace-normal! [overflow-wrap:anywhere]"
                          />
                        ) : (
                          contoh
                        )}
                      </dd>
                    </div>
                  ))}
                </dl>
              </>
            ) : null}
          </div>
          <p className="text-meta font-medium text-text-soft">
            Pratinjau ini tidak mengubah anggaran atau memindahkan uang. Pilih kategori untuk
            meninjau usulan sebelum diterapkan.
          </p>
        </>
      )}
    </Sheet>
  );
}
