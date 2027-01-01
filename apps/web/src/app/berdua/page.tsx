import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { Logo } from '@/components/brand/logo';
import { OG_IMAGE, TWITTER_CARD } from '@/components/brand/og';
import { formatRupiah } from '@dompetku/domain';
import { Meong } from '@/components/meong/cat';
import { ArrowDownIcon } from '@/components/ui/icons/arrow-down';
import { ArrowRightIcon } from '@/components/ui/icons/arrow-right';
import { CaretDownIcon } from '@/components/ui/icons/caret-down';
import { alamatBeta, AjakanSimulasi, PenutupBeta, TombolMenempel } from '@/features/beta/ajakan';
import { SimulasiPorsi } from '@/features/simulasi/simulasi-porsi';
import s from './page.module.css';

const title = 'Sakuvo Berdua · Gaji berbeda, tujuan tetap sama';
const description =
  'Coba bagi porsi tabungan dengan pasangan. Lihat sisa bagian masing-masing tanpa membuka gaji atau transaksi pribadi.';
const url = 'https://sakuvo.id/berdua';

export const metadata: Metadata = {
  title,
  description,
  applicationName: 'Sakuvo',
  alternates: { canonical: url },
  openGraph: { title, description, url, siteName: 'Sakuvo', locale: 'id_ID', images: [OG_IMAGE] },
  twitter: TWITTER_CARD,
};

function Merek() {
  return (
    <span className={s.merek}>
      <Logo height={44} />
    </span>
  );
}

function Dermaga() {
  return (
    <svg className={s.dermaga} viewBox="0 0 800 600" aria-hidden="true">
      <path fill="#342944" d="M245 436H591L723 584H116Z" />
      <path
        fill="#745374"
        d="M245 436H591L617 464H220ZM214 469H621L653 506H181ZM175 513H660L702 561H134Z"
      />
      <path stroke="#c7898e" strokeWidth="3" d="M245 437H591M214 470H621M175 515H660" />
      <path fill="#281e3a" d="M103 490h38v99h-38zm575-15h38v115h-38z" />
      <g fill="#a86c78">
        <ellipse cx="122" cy="490" rx="19" ry="6" />
        <ellipse cx="697" cy="475" rx="19" ry="6" />
      </g>
      <path
        stroke="#c18f77"
        strokeWidth="5"
        fill="none"
        d="m101 505 42 3m-42 6 42 3m532-25 44-3m-44 12 44-3"
      />
      <ellipse cx="420" cy="478" rx="165" ry="16" fill="#39284b" />
      <Meong x={360} y={476} scale={2.12} pose="bangun" flip />
      <Meong x={476} y={476} scale={2.01} pose="bangun" partner />
      <path
        d="M418 289C408 278 392 270 395 258C398 245 411 246 418 256C425 246 439 245 442 258C445 270 428 279 418 289Z"
        stroke="#552c4b"
        strokeWidth="4"
        fill="#ff8b9c"
      />
      <path
        d="M402 260q1-5 6-5"
        stroke="#ffd3c7"
        strokeWidth="4"
        strokeLinecap="round"
        fill="none"
      />
    </svg>
  );
}

function Simulasi() {
  return (
    <section id="simulasi" className={s.simulasi} aria-labelledby="bagi">
      <div>
        <h2 id="bagi">Berapa bagianku?</h2>
        <p>
          Isi target tabungan bersama, porsi kamu dan pasangan, dan yang sudah disetor
          masing-masing. Angka awalnya contoh: target {formatRupiah(10_000_000)} untuk liburan.
        </p>
        <p>Porsi kamu dan pasangan dijumlahkan 100 persen. Ubah satu, yang lain menyesuaikan.</p>
      </div>
      <SimulasiPorsi />
    </section>
  );
}

const pertanyaan = [
  [
    'Harus punya rekening bersama?',
    'Tidak. Kalian bisa tetap memakai rekening masing-masing dan mencatat setoran di ruang Bersama. Sakuvo tidak memindahkan uang.',
  ],
  [
    'Apakah kami perlu memasukkan gaji?',
    'Tidak. Tentukan porsi yang nyaman untuk kalian berdua. Angka di simulasi ini dihitung di perangkatmu, tidak dikirim, dan tidak disimpan.',
  ],
  [
    'Bagaimana cara menyepakati setoran bulanan?',
    'Di aplikasi, aktifkan mode Berdua di kedua akun. Buka Review berdua di ruang Bersama untuk mengusulkan setoran untuk periode berikutnya dan meminta persetujuan pasangan.',
  ],
  [
    'Apakah Sakuvo berbayar?',
    'Selama beta, semua fitur gratis. Akses lewat undangan: daftar dengan emailmu, lalu kami kabari saat giliranmu tiba. Simulasi di sini bisa dicoba tanpa mendaftar.',
  ],
];

export default function Berdua() {
  const beta = alamatBeta('berdua');
  return (
    <div data-theme="dark" className={s.halaman} id="atas">
      <header>
        <Link prefetch={false} href="/" aria-label="Sakuvo, ke halaman depan">
          <Merek />
        </Link>
        <nav aria-label="Sakuvo Berdua">
          <a href="#simulasi">Simulasi</a>
          <a href="#privasi">Privasi</a>
          <a href="#tanya">Tanya jawab</a>
          <Link prefetch={false} href="/">
            Untuk sendiri
          </Link>
        </nav>
        <Link href="/masuk" prefetch={false} className={s.masuk}>
          Masuk <ArrowRightIcon size={18} />
        </Link>
      </header>
      <main>
        <div className={s.hero}>
          <div className={s.ajakan}>
            <h1>
              Gaji berbeda,
              <br /> tujuan <span>tetap sama.</span>
            </h1>
            <p>
              Atur porsi tabungan berdua dan lihat sisa bagian masing-masing. Gaji dan transaksi
              pribadimu tetap milikmu.
            </p>
            <div className={s.aksi}>
              {beta && (
                <a className={s.tombol} href={beta}>
                  Ikut beta gratis <ArrowRightIcon size={22} weight="bold" />
                </a>
              )}
              <a href="#simulasi" className={beta ? s.tombolKedua : s.tombol}>
                Coba bagi porsi <ArrowDownIcon size={22} weight="bold" />
              </a>
            </div>
            <small>
              {beta
                ? 'Gratis selama beta · Simulasi tanpa daftar'
                : 'Tanpa daftar · Isi angkamu sendiri'}
            </small>
          </div>
          <div className={s.panorama}>
            <Dermaga />
          </div>
        </div>
        <Simulasi />
        {beta && (
          <AjakanSimulasi
            href={beta}
            teks="Cocok dengan kalian? Ikut beta gratis untuk membagi porsi dengan uang kalian sendiri."
          />
        )}
        <section className={s.privasi} id="privasi">
          <h2>Apa yang bisa pasangan lihat?</h2>
          <div className={s.ruang}>
            <div>
              <Image src="/meong/ruang-bersama.svg" width={64} height={64} alt="" loading="eager" />
              <h3>Di ruang Bersama</h3>
              <p>
                Kalian berdua bisa melihat transaksi bersama, progres tabungan, dan kesepakatan
                setoran. Catatan yang kamu tulis di sini juga bisa dibaca pasangan.
              </p>
            </div>
            <div>
              <Image src="/meong/ruang-pribadi.svg" width={64} height={64} alt="" loading="eager" />
              <h3>Di ruang Pribadi</h3>
              <p>
                Pasanganmu tidak bisa melihat saldo dompet, gaji, dan belanja pribadimu. Semuanya
                tetap terpisah saat kalian membuka Review berdua.
              </p>
            </div>
          </div>
        </section>
        <section id="tanya" className={s.tanya}>
          <h2>Tanya jawab</h2>
          <div>
            {pertanyaan.map(([judul, isi]) => (
              <details key={judul}>
                <summary>
                  {judul}
                  <CaretDownIcon />
                </summary>
                <p>{isi}</p>
              </details>
            ))}
          </div>
        </section>
        {beta && <PenutupBeta href={beta} judul="Atur uang berdua, mulai dari sini." />}
      </main>
      <footer>
        <a href="#atas" aria-label="Sakuvo, kembali ke atas">
          <Merek />
        </a>
        <Link prefetch={false} href="/">
          Untuk sendiri
        </Link>
        <Link prefetch={false} href="/privasi">
          Kebijakan privasi
        </Link>
        <Link prefetch={false} href="/syarat">
          Syarat penggunaan
        </Link>
      </footer>
      {beta && <TombolMenempel href={beta} />}
    </div>
  );
}
