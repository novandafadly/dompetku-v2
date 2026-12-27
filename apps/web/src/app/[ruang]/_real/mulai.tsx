import Link from 'next/link';
import { MeongTile } from '@/components/ui/category-icon';
import { CaretLeftIcon } from '@/components/ui/icons/caret-left';
import { focusRing } from '@/components/ui/styles';
import type { Ruang } from '@/features/ledger/types';
import { buildHref } from '@/features/shell/hrefs';

const WIDTH = 'flex flex-col gap-4 tablet:gap-5 laptop:max-w-180 laptop:pt-6';
const CARD = 'flex items-start gap-3 rounded-2xl border border-hairline bg-surface p-4';

interface Langkah {
  art: string;
  judul: string;
  isi: string;
}

const LANGKAH: Langkah[] = [
  {
    art: 'dompet-bank',
    judul: 'Tambah dompet dulu',
    isi: 'Buka tab Dompet, lalu Tambah dompet. Isi nama, jenis (bank, tunai, e-wallet), dan saldo awal sesuai uang yang ada sekarang. Saldo awal tidak dihitung sebagai pemasukan.',
  },
  {
    art: 'meong-semangat',
    judul: 'Catat transaksi',
    isi: 'Ketuk Catat di bilah bawah. Masukkan nominal, pilih kategori dan dompet, lalu Simpan. Salah catat? Batalkan dari detail transaksi, dan Urungkan muncul sebentar di bawah layar.',
  },
  {
    art: 'fitur-whatsapp',
    judul: 'Catat lewat WhatsApp',
    isi: 'Bila nomor bot sudah diatur, hubungkan nomormu di Menu, WhatsApp. Sesudah itu cukup kirim, misalnya, 25rb makan siang. Tambahkan @nama untuk memilih dompet. Ketik batal dalam 10 menit untuk membatalkan.',
  },
  {
    art: 'meong-berdua',
    judul: 'Pribadi dan Bersama',
    isi: 'Pribadi hanya terlihat olehmu. Bersama dipakai berdua: setiap anggota mencatat, saldo dan riwayatnya sama. Ganti ruang lewat pemilih ruang di atas layar. Bila kamu memakai sendirian, pilih Sendiri di Pengaturan.',
  },
  {
    art: 'fitur-anggaran',
    judul: 'Rencanakan uangmu',
    isi: 'Tab Rencana berisi Anggaran per kategori, Tagihan rutin, dan Tujuan tabungan. Angka aman dipakai di Beranda dihitung dari saldo kas dikurangi tagihan yang akan datang.',
  },
  {
    art: 'fitur-laporan',
    judul: 'Lihat dan bawa datamu',
    isi: 'Laporan merangkum pemasukan dan pengeluaran per bulan. Dari sana kamu bisa mengunduh CSV atau PDF. Yang dihapus pindah ke Sampah dulu, jadi masih bisa dipulihkan.',
  },
  {
    art: 'fitur-pengaturan',
    judul: 'Atur sesuai gayamu',
    isi: 'Di Menu > Profil kamu bisa mengganti nama panggilan dan warna Meong (warna kucing ruang Pribadi). Di Pengaturan ada mode ruang dan kata sandi. Tema terang atau gelap ada di bagian bawah Menu.',
  },
];

/**
 * Panduan mulai (Server Component, tanpa JS klien): langkah pakai DompetKu dari nol. Dibuka dari
 * Menu; isinya statis, jadi tidak membebani anggaran JS rute lain (ADR 0002).
 */
export function MulaiReal({ ruang }: { ruang: Ruang }) {
  return (
    <section className={WIDTH}>
      <Link
        href={buildHref(ruang, 'beranda', '')}
        className={`-ml-1 inline-flex min-h-11 items-center gap-1.5 self-start rounded-md px-1 text-body font-bold text-accent-text hover-pointer:underline ${focusRing}`}
      >
        <CaretLeftIcon size={16} weight="bold" />
        Beranda
      </Link>
      <div className="flex items-center gap-3">
        <MeongTile tile="fitur-mulai" size={56} />
        <div className="flex flex-col">
          <h1 className="text-headline font-extrabold text-text laptop:text-title-lg">
            Mulai pakai DompetKu
          </h1>
          <p className="text-body text-text-soft">Tujuh langkah, sekitar tiga menit.</p>
        </div>
      </div>
      <ol className="flex flex-col gap-3">
        {LANGKAH.map((l, i) => (
          <li key={l.judul} className={CARD}>
            <span className="shrink-0">
              <MeongTile tile={l.art} size={48} />
            </span>
            <div className="flex min-w-0 flex-col gap-1">
              <h2 className="text-body font-extrabold text-text">
                <span className="text-text-soft">{i + 1}.</span> {l.judul}
              </h2>
              <p className="text-body text-text-soft">{l.isi}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
