import type { Metadata, Route } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { Logo } from '@/components/brand/logo';
import { OG_IMAGE, TWITTER_CARD } from '@/components/brand/og';
import { formatRupiah } from '@dompetku/domain';
import { MeongScene } from '@/components/meong/scene';
import { ArrowDownIcon } from '@/components/ui/icons/arrow-down';
import { ArrowRightIcon } from '@/components/ui/icons/arrow-right';
import { CaretDownIcon } from '@/components/ui/icons/caret-down';
import { ReceiptIcon } from '@/components/ui/icons/receipt';
import { TagIcon } from '@/components/ui/icons/tag';
import { WalletIcon } from '@/components/ui/icons/wallet';
import { alamatBeta, AjakanSimulasi, PenutupBeta, TombolMenempel } from '@/features/beta/ajakan';
import { SimulasiBeli } from '@/features/simulasi/simulasi-beli';
import s from './page.module.css';

const title = 'Sakuvo · Masih aman sampai gajian?';
const description =
  'Cek sisa uang harian setelah tagihan dan anggaran wajib. Coba simulasi belanja Sakuvo tanpa perlu daftar.';

export const metadata: Metadata = {
  applicationName: 'Sakuvo',
  title,
  description,
  alternates: { canonical: 'https://sakuvo.id/' },
  openGraph: {
    title,
    description,
    siteName: 'Sakuvo',
    locale: 'id_ID',
    url: 'https://sakuvo.id/',
    images: [OG_IMAGE],
  },
  twitter: TWITTER_CARD,
};

function Merek() {
  return (
    <span className={s.merek}>
      <Logo height={44} />
    </span>
  );
}

function Pratinjau() {
  return (
    <figure className={s.ponsel} data-waktu="malam" data-ruang="pribadi">
      <figcaption>
        <Merek />
        <span>Data contoh</span>
      </figcaption>
      <div className={s.kartu}>
        <div className={s.saldo}>
          <p>Aman dipakai</p>
          <strong>{formatRupiah(2_500_000)}</strong>
          <p>
            <b>{formatRupiah(250_000)}</b> per hari · 10 hari lagi
          </p>
        </div>
        <MeongScene ruang="pribadi" pose="bangun" total={30} sisa={10} />
      </div>
      <p className={s.rincian}>Rincian Pribadi</p>
      <dl>
        <div>
          <dt>
            <WalletIcon size={18} /> Saldo dompet
          </dt>
          <dd>{formatRupiah(4_500_000)}</dd>
        </div>
        <div>
          <dt>
            <ReceiptIcon size={18} /> Tagihan
          </dt>
          <dd>{formatRupiah(-1_200_000)}</dd>
        </div>
        <div>
          <dt>
            <TagIcon size={18} /> Anggaran wajib
          </dt>
          <dd>{formatRupiah(-800_000)}</dd>
        </div>
      </dl>
    </figure>
  );
}

function Simulasi() {
  return (
    <section id="simulasi" aria-labelledby="judul-simulasi" className={s.simulasi}>
      <div>
        <h2 id="judul-simulasi">Bisa beli sekarang?</h2>
        <p>
          Isi angkamu sendiri: saldo, tagihan, anggaran wajib, dan berapa hari lagi gajian. Pilih
          satu barang di luar anggaran untuk melihat sisanya per hari. Angka awalnya contoh.
        </p>
      </div>
      <SimulasiBeli />
    </section>
  );
}

type Butir = readonly [gambar: string, judul: string, isi: string, tautan?: Route];

const fitur: readonly Butir[] = [
  [
    'fitur-kalender',
    'Ikuti tanggal gajianmu',
    'Atur awal periode sesuai tanggal gajian supaya kamu tahu berapa hari lagi uangmu perlu bertahan.',
  ],
  [
    'fitur-tagihan',
    'Sisihkan uang tagihan',
    'Lihat sisa uang setelah memperhitungkan tagihan yang belum dibayar dan sisa anggaran wajib.',
  ],
  [
    'meong-berdua',
    'Atur uang berdua',
    'Bagi porsi tabungan sesuai kesepakatan. Pasangan bisa melihat progres bersama tanpa melihat transaksi pribadimu.',
    '/berdua',
  ],
];

const pertanyaan = [
  [
    'Apakah Sakuvo gratis?',
    'Selama beta, semua fitur gratis. Akses lewat undangan: daftar dengan emailmu, lalu kami kabari saat giliranmu tiba. Simulasi di halaman ini bisa dicoba tanpa akun.',
  ],
  [
    'Apakah uang di rekening ikut dipindahkan?',
    'Tidak. Sakuvo menghitung perkiraan dari saldo, tagihan, dan anggaran yang kamu catat. Uang tetap di rekeningmu.',
  ],
  [
    'Apakah simulasi ini mencatat transaksi?',
    'Tidak. Angka yang kamu isi dihitung di perangkatmu. Tidak dikirim ke server, tidak disimpan, tidak masuk ke alamat halaman, dan tidak ditambahkan ke catatan keuanganmu.',
  ],
  [
    'Bisa dipakai sendiri?',
    'Bisa. Mulai di ruang Pribadi. Saat ingin mengatur keuangan berdua, gunakan ruang Bersama untuk catatan yang ingin kamu bagikan.',
  ],
];

export default function Sakuvo() {
  const beta = alamatBeta('sakuvo');
  return (
    <div data-theme="dark" className={s.halaman} id="atas">
      <header className={s.lebar}>
        <Merek />
        <nav aria-label="Halaman Sakuvo">
          <a href="#simulasi">Simulasi</a>
          <a href="#fitur">Fitur</a>
          <a href="#tanya">Tanya jawab</a>
          <Link prefetch={false} href="/berdua">
            Untuk berdua
          </Link>
        </nav>
        <Link prefetch={false} className={s.masuk} href="/masuk">
          Masuk <ArrowRightIcon size={18} />
        </Link>
      </header>
      <main className={s.lebar}>
        <div className={s.hero}>
          <div className={s.ajakan}>
            <h1>
              Masih aman
              <br /> sampai{' '}
              <span>
                gajian?
                <svg viewBox="0 0 240 18" aria-hidden="true">
                  <path
                    fill="currentColor"
                    d="M1 14C62 0 166 -4 234 7Q245 10 232 11C143 5 86 9 3 17Q-2 17 1 14Z"
                  />
                </svg>
              </span>
            </h1>
            <p>
              Lihat berapa uang yang bisa kamu pakai hari ini setelah tagihan dan anggaran wajib
              disisihkan.
            </p>
            <div className={s.aksi}>
              {beta && (
                <a className={s.tombol} href={beta}>
                  Ikut beta gratis <ArrowRightIcon size={22} weight="bold" />
                </a>
              )}
              <a className={beta ? s.tombolKedua : s.tombol} href="#simulasi">
                Coba simulasi <ArrowDownIcon size={22} weight="bold" />
              </a>
            </div>
            <small>
              {beta
                ? 'Gratis selama beta · Simulasi tanpa daftar'
                : 'Tanpa daftar · Isi angkamu sendiri'}
            </small>
          </div>
          <Pratinjau />
        </div>
        <Simulasi />
        {beta && (
          <AjakanSimulasi
            href={beta}
            teks="Suka hasilnya? Ikut beta gratis untuk menghitungnya dengan uangmu sendiri."
          />
        )}
        <section id="fitur" className={s.fitur}>
          <h2>Uangmu, uang kita, semua terencana.</h2>
          <div>
            {fitur.map(([gambar, judul, isi, tautan]) => (
              <div key={gambar}>
                <Image src={`/meong/${gambar}.svg`} width={68} height={68} loading="eager" alt="" />
                <h3>{judul}</h3>
                <p>{isi}</p>
                {tautan && (
                  <Link prefetch={false} href={tautan} className={s.lanjut}>
                    Lihat untuk berdua <ArrowRightIcon size={16} />
                  </Link>
                )}
              </div>
            ))}
          </div>
        </section>
        <section id="tanya" className={s.tanya}>
          <h2>Tanya jawab</h2>
          <div>
            {pertanyaan.map(([judul, isi]) => (
              <details key={judul}>
                <summary>
                  {judul} <CaretDownIcon />
                </summary>
                <p>{isi}</p>
              </details>
            ))}
          </div>
        </section>
        {beta && <PenutupBeta href={beta} judul="Coba Sakuvo dengan uangmu sendiri." />}
      </main>
      <footer className={s.lebar}>
        <a href="#atas" aria-label="Sakuvo, kembali ke atas">
          <Merek />
        </a>
        <Link href="/berdua" prefetch={false}>
          Untuk berdua
        </Link>
        <Link href="/privasi" prefetch={false}>
          Privasi
        </Link>
        <Link href="/syarat" prefetch={false}>
          Syarat penggunaan
        </Link>
      </footer>
      {beta && <TombolMenempel href={beta} />}
    </div>
  );
}
