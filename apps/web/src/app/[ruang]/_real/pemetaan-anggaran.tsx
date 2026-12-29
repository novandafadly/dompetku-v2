'use client';

import { formatRupiah, parseNominal } from '@dompetku/domain';
import { useEffect, useRef, useState, type SubmitEvent } from 'react';
import { Button } from '@/components/ui/button';
import { FieldError } from '@/components/ui/field-messages';
import { fieldBox, rowDivider } from '@/components/ui/styles';
import { TextField } from '@/components/ui/text-field';
import { toast } from '@/components/ui/toast';
import type { Ruang } from '@/features/ledger/types';
import type {
  DaftarPemetaan,
  InputPemetaan,
  KategoriPemetaan,
  Kelompok,
  ReviewPemetaan,
} from '@/features/rencana/pemetaan';
import {
  periksaPemetaanAction,
  terapkanPemetaanAction,
  type AlokasiAnggaran,
} from '../_actions/rencana';

export { muatPemetaanAction } from '../_actions/rencana';

const namaPos = { kebutuhan: 'Kebutuhan', keinginan: 'Keinginan' };
const berubah = 'Data berubah. Buka ulang Rencana dan periksa anggaran terbaru.';
interface Isian {
  kelompok: Kelompok | '';
  nominal: string;
}

function awal(k: KategoriPemetaan): Isian {
  const kelompok = k.kelompok ?? k.saran ?? '';
  return { kelompok, nominal: kelompok && k.lama !== null ? String(k.lama) : '' };
}

const sisaTeks = (n: number) => (n < 0 ? 'Lebih ' + formatRupiah(-n) : 'Sisa ' + formatRupiah(n));

/**
 * Perkiraan sisa per pos saat mengetik: aturan sama dengan server (pilihan sah menimpa pos dan
 * nominal lama, sisanya tetap). Angka pasti tetap dari Periksa anggaran.
 */
function hitungSisa(daftar: DaftarPemetaan, isian: Record<string, Isian>, hasil: AlokasiAnggaran) {
  const pakai = { kebutuhan: 0, keinginan: 0 };
  for (const k of daftar.kategori) {
    const { kelompok, nominal } = isian[k.categoryId] ?? awal(k);
    const angka = kelompok && nominal.trim() ? parseNominal(nominal) : null;
    const sah = kelompok !== '' && angka !== null && angka > 0;
    const pos = sah ? kelompok : k.kelompok;
    if (pos) pakai[pos] += sah ? angka : (k.lama ?? 0);
  }
  return {
    kebutuhan: hasil.kebutuhan - pakai.kebutuhan,
    keinginan: hasil.keinginan - pakai.keinginan,
  };
}

function Keterangan({ kategori: k }: { kategori: KategoriPemetaan }) {
  return (
    <p className="text-meta text-text-soft">
      Terpakai {formatRupiah(k.terpakai)}
      {k.rincian > 0 ? ' · Termasuk rincian ' + formatRupiah(k.rincian) : ''}
      {k.wajib ? ' · Wajib, sisa dicadangkan di Aman dipakai' : ''}
      {k.tagihan ? ' · Ada tagihan, hindari menghitung dua kali' : ''}
    </p>
  );
}

function Kategori({
  kategori: k,
  isian,
  ubah,
}: {
  kategori: KategoriPemetaan;
  isian: Isian;
  ubah: (baru: Isian) => void;
}) {
  const { kelompok, nominal } = isian;
  const riwayat = k.riwayat;
  const angka = parseNominal(nominal);
  return (
    <li className={`${rowDivider} flex flex-col gap-1.5 py-3 [overflow-wrap:anywhere]`}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <span className="text-label font-bold">{k.nama}</span>
        <span className="text-meta font-medium text-text-soft">
          {k.lama === null ? 'Belum diatur' : 'Lama ' + formatRupiah(k.lama)}
        </span>
      </div>
      {k.wajib || k.tagihan || k.terpakai > 0 || k.rincian > 0 ? <Keterangan kategori={k} /> : null}
      <div className="grid grid-cols-2 gap-2">
        <select
          className={`${fieldBox} min-h-11 min-w-0 px-2 text-label`}
          aria-label={'Pos ' + k.nama}
          value={kelompok}
          onChange={(e) => {
            const v = e.target.value;
            ubah({ ...isian, kelompok: v === 'kebutuhan' || v === 'keinginan' ? v : '' });
          }}
        >
          <option value="">Belum dipilih</option>
          <option value="kebutuhan">Kebutuhan</option>
          <option value="keinginan">Keinginan</option>
        </select>
        {kelompok ? (
          <input
            type="text"
            aria-label={'Nominal ' + k.nama}
            autoComplete="off"
            inputMode="numeric"
            placeholder="Nominal (Rp)"
            maxLength={32}
            className={`${fieldBox} min-h-11 min-w-0 px-2 text-label placeholder:text-text-muted`}
            value={nominal}
            onChange={(e) => {
              ubah({ ...isian, nominal: e.target.value });
            }}
          />
        ) : null}
      </div>
      {kelompok && angka !== null && angka > 0 && angka !== k.lama ? (
        <p className="text-right text-meta font-bold tabular-nums">{formatRupiah(angka)}</p>
      ) : null}
      {k.lama !== null && (!kelompok || !nominal.trim()) ? (
        <p className="text-meta font-medium text-text-soft">Nominal dan pos lama tetap berlaku.</p>
      ) : null}
      {kelompok && riwayat !== null && riwayat > 0 ? (
        <Button
          variant="text"
          size="sm"
          aria-label={'Pakai riwayat ' + k.nama}
          className="self-start"
          onClick={() => {
            ubah({ ...isian, nominal: String(riwayat) });
          }}
        >
          Pakai rata-rata {formatRupiah(riwayat)}
        </Button>
      ) : null}
    </li>
  );
}

function Ringkasan({ review }: { review: ReviewPemetaan }) {
  return (
    <div className="flex flex-col gap-3 text-label [overflow-wrap:anywhere]">
      {review.konflik.length > 0 ? (
        <div
          role="alert"
          className="flex flex-col gap-1 rounded-lg bg-danger-tint p-3 font-semibold text-danger"
        >
          <p>Perbaiki pembagian sebelum menerapkan.</p>
          {review.konflik.map((pesan) => (
            <p key={pesan}>{pesan}</p>
          ))}
        </div>
      ) : null}
      {(['kebutuhan', 'keinginan'] as const).map((pos) => (
        <div key={pos}>
          <div className="flex flex-wrap items-baseline justify-between gap-x-2">
            <h3 className="flex items-center gap-2 font-bold">
              <span
                aria-hidden="true"
                className={
                  'size-2.5 rounded-full ' +
                  (pos === 'kebutuhan' ? 'bg-chart-aman' : 'bg-chart-tagihan')
                }
              />
              {namaPos[pos]}
            </h3>
            <p className="text-text-soft">Target {formatRupiah(review[pos].target)}</p>
          </div>
          <p className="mt-1 tabular-nums">
            Dialokasikan {formatRupiah(review[pos].dialokasikan)} · Sisa{' '}
            {formatRupiah(review[pos].sisa)}
          </p>
        </div>
      ))}
      <div>
        <h3 className="flex items-center gap-2 font-bold">
          <span aria-hidden="true" className="size-2.5 rounded-full bg-chart-income" />
          Target tabungan {formatRupiah(review.tabungan)}
        </h3>
        <p className="mt-1 text-text-soft">Tidak ada uang yang dipindahkan.</p>
      </div>
      <p className={rowDivider + ' pt-3'}>Di luar pembagian {formatRupiah(review.diLuar)}</p>
      {review.tagihan.total > 0 ? (
        <div>
          <p>Tagihan periode ini {formatRupiah(review.tagihan.total)}</p>
          <ul className="mt-1 text-meta text-text-soft">
            {review.tagihan.baris.map((t) => (
              <li key={t.categoryId} className="flex flex-wrap justify-between gap-x-2">
                <span>{t.nama}</span>
                <span className="tabular-nums">{formatRupiah(t.jumlah)}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <p className="font-bold">Belum dialokasikan {formatRupiah(review.sisaTotal)}</p>
      <h3 className="text-body font-extrabold">Anggaran lama → baru</h3>
      <ul>
        {review.baris.map((k) => (
          <li className={`${rowDivider} py-2`} key={k.categoryId}>
            <p className="font-bold">
              {k.nama} · {k.kelompok && k.kelompok !== k.tujuan ? namaPos[k.kelompok] + ' → ' : ''}
              {namaPos[k.tujuan]}
            </p>
            <p>
              {k.lama === null ? 'Belum diatur' : formatRupiah(k.lama)} → {formatRupiah(k.baru)}
            </p>
            <Keterangan kategori={k} />
          </li>
        ))}
      </ul>
      <p className="text-meta text-text-soft">
        Hanya kategori di atas yang akan disimpan. Rincian dan status wajib tidak berubah.
      </p>
    </div>
  );
}

export default function PemetaanAnggaran({
  form,
  ruang,
  daftar,
  hasil,
  dasar,
  review,
  siap,
  setReview,
  sibuk,
  setSibuk,
  tutup,
}: {
  form: string;
  ruang: Ruang;
  daftar: DaftarPemetaan;
  hasil: AlokasiAnggaran;
  dasar: Omit<InputPemetaan, 'pilihan'>;
  review: ReviewPemetaan | null;
  siap: boolean;
  setReview: (review: ReviewPemetaan) => void;
  sibuk: boolean;
  setSibuk: (nilai: boolean) => void;
  tutup: () => void;
}) {
  const [isian, setIsian] = useState<Record<string, Isian>>({});
  const [cari, setCari] = useState('');
  const [galat, setGalat] = useState('');
  const diperiksa = useRef<InputPemetaan | null>(null);
  const awalForm = useRef<HTMLFormElement>(null);
  const cocok = daftar.kategori.filter((k) =>
    k.nama.toLowerCase().includes(cari.trim().toLowerCase()),
  );
  const sisa = hitungSisa(daftar, isian, hasil);
  const sisaKata = `${namaPos.kebutuhan}: ${sisaTeks(sisa.kebutuhan)}. ${namaPos.keinginan}: ${sisaTeks(sisa.keinginan)}.`;
  const [dibacakan, setDibacakan] = useState(sisaKata);
  useEffect(() => {
    const t = setTimeout(() => {
      setDibacakan(sisaKata);
    }, 800);
    return () => {
      clearTimeout(t);
    };
  }, [sisaKata]);
  const adaRiwayat = daftar.kategori.some((k) => k.riwayat !== null && k.riwayat > 0);

  useEffect(() => {
    awalForm.current?.focus();
  }, [review]);

  useEffect(() => {
    if (galat) awalForm.current?.focus();
  }, [galat]);

  async function kirim(e: SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    if (sibuk || (review && !siap) || review?.konflik.length) return;
    setGalat('');
    setSibuk(true);
    try {
      if (review && diperiksa.current) {
        const res = await terapkanPemetaanAction(ruang, diperiksa.current);
        if (res.ok) {
          tutup();
          toast({
            message: 'Anggaran diterapkan · ' + (ruang === 'pribadi' ? 'Pribadi' : 'Bersama'),
          });
        } else if (res.error.code === 'conflict') {
          setReview({ ...review, konflik: [berubah] });
        } else setGalat('Anggaran belum diterapkan. Periksa kembali pilihanmu.');
        return;
      }
      const pilihan: InputPemetaan['pilihan'] = [];
      for (const k of daftar.kategori) {
        const { kelompok, nominal } = isian[k.categoryId] ?? awal(k);
        if (!kelompok || !nominal.trim()) continue;
        const angka = parseNominal(nominal);
        if (angka === null || angka <= 0 || angka > 10_000_000_000_000) {
          setGalat('Periksa nominal ' + k.nama + '. Isi lebih dari Rp 0 hingga Rp 10 triliun.');
          setCari('');
          return;
        }
        pilihan.push({ categoryId: k.categoryId, kelompok, nominal });
      }
      if (!pilihan.length) {
        setGalat('Pilih pos dan isi nominal untuk setidaknya satu kategori.');
        return;
      }
      const input = { ...dasar, pilihan };
      const res = await periksaPemetaanAction(ruang, input);
      if (!res.ok) {
        setGalat(res.error.code === 'conflict' ? berubah : 'Periksa kembali pos dan nominal.');
        return;
      }
      diperiksa.current = input;
      setReview(res.value);
    } catch {
      setGalat(
        review
          ? 'Hasil penyimpanan belum diketahui. Buka ulang Rencana untuk memeriksa.'
          : 'Pemeriksaan gagal. Coba lagi.',
      );
    } finally {
      setSibuk(false);
    }
  }

  return (
    <form
      ref={awalForm}
      tabIndex={-1}
      id={form}
      onSubmit={(e) => void kirim(e)}
      className="flex flex-col gap-3"
    >
      {galat ? (
        <div role="alert">
          <FieldError id={form + '-galat'}>{galat}</FieldError>
        </div>
      ) : null}
      {review ? (
        <Ringkasan review={review} />
      ) : daftar.kategori.length === 0 ? (
        <p>Belum ada kategori aktif yang dapat dipilih.</p>
      ) : (
        <fieldset disabled={sibuk} className="flex min-w-0 flex-col gap-3">
          <p className="text-label font-bold [overflow-wrap:anywhere]">
            Kebutuhan {formatRupiah(hasil.kebutuhan)} · Keinginan {formatRupiah(hasil.keinginan)}
          </p>
          <div className="sticky top-0 z-10 -mx-1 rounded-lg bg-surface-2 px-3 py-2 text-meta font-bold [overflow-wrap:anywhere]">
            <p className="tabular-nums" aria-hidden="true">
              {namaPos.kebutuhan} {sisaTeks(sisa.kebutuhan)} · {namaPos.keinginan}{' '}
              {sisaTeks(sisa.keinginan)}
            </p>
            <p className="font-medium text-text-soft" aria-hidden="true">
              Perkiraan. Angka pasti muncul saat Periksa anggaran.
            </p>
            <p role="status" className="sr-only">
              {dibacakan}
            </p>
          </div>
          <p className="text-meta text-text-soft">
            Pilih pos dan isi nominal per kategori induk. Pos yang disarankan bisa diubah. Kosongkan
            salah satu untuk mempertahankan anggaran dan pos lama. Tabungan hanya target.
          </p>
          {adaRiwayat ? (
            <p className="text-meta text-text-soft">
              Saran memakai rata-rata pengeluaran tiga periode penuh ({daftar.sumber}). Pilih “Pakai
              rata-rata” untuk menggunakannya.
            </p>
          ) : null}
          <TextField label="Cari kategori" value={cari} onChange={setCari} type="search" />
          {cocok.length === 0 ? <p role="status">Kategori tidak ditemukan.</p> : null}
          <ul>
            {cocok.map((k) => (
              <Kategori
                key={k.categoryId}
                kategori={k}
                isian={isian[k.categoryId] ?? awal(k)}
                ubah={(v) => {
                  setIsian({ ...isian, [k.categoryId]: v });
                  setGalat('');
                }}
              />
            ))}
          </ul>
        </fieldset>
      )}
    </form>
  );
}
