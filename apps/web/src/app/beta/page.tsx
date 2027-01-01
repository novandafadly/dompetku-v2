import type { Metadata, Route } from 'next';
import Link from 'next/link';
import { Logo } from '@/components/brand/logo';
import { OG_IMAGE, TWITTER_CARD } from '@/components/brand/og';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { Meong } from '@/components/meong/cat';
import { ArrowRightIcon } from '@/components/ui/icons/arrow-right';
import { konfigurasiBeta, sumberMinat } from '@/server/beta/config';
import s from './page.module.css';

export const metadata: Metadata = {
  title: 'Daftar tunggu beta · Sakuvo',
  applicationName: 'Sakuvo',
  robots: { index: false },
  openGraph: { title: 'Daftar tunggu beta · Sakuvo', siteName: 'Sakuvo', images: [OG_IMAGE] },
  twitter: TWITTER_CARD,
};

function Surat() {
  return (
    <svg aria-hidden="true" viewBox="0 0 450 360" className={s.surat}>
      <ellipse cx="228" cy="320" rx="135" ry="12" fill="#07090a" opacity=".6" />
      <g
        fill="none"
        stroke="var(--bersama)"
        opacity=".5"
        strokeDasharray="4 9"
        strokeWidth="2.5"
        strokeLinecap="round"
      >
        <path d="M5 260Q40 244 53 215C85 142-11 204 60 222Q180 257 288 144T413 69" />
      </g>
      <path
        fill="#ffe594"
        d="M96 44a32 32 0 1 0 34 46 30 30 0 0 1-34-46M306 64q2 14 12 15-10 1-12 15-2-14-12-15 10-1 12-15M73 120q2 17 13 18-11 1-13 18-2-17-13-18 11-1 13-18M395 208q2 19 14 21-12 1-14 21-2-20-14-21 12-2 14-21"
      />
      <g fill="#fff8e0">
        <circle cx="40" cy="98" r="3" />
        <circle cx="134" cy="26" r="2" />
        <circle cx="183" cy="72" r="3" />
        <circle cx="280" cy="30" r="3" />
        <circle cx="148" cy="112" r="2" />
        <circle cx="409" cy="153" r="3" />
        <circle cx="375" cy="287" r="2" />
        <circle cx="56" cy="284" r="2" />
      </g>
      <path fill="#e3dcff" d="M351 60 429 42 391 106 382 74Z" />
      <path fill="#a690ef" d="M374 71 429 42 382 74 376 98Z" />
      <g strokeLinejoin="round" strokeLinecap="round">
        <path
          fill="#7156bb"
          stroke="#402d73"
          strokeWidth="5"
          d="M92 164 211 65Q226 51 241 65L360 164V294H92Z"
        />
        <path fill="#fff1d9" d="M115 185V110Q115 99 126 99H326Q337 99 337 110V185L229 269Z" />
        <Meong x={222} y={252} scale={2.05} pose="bangun" />
        <path
          fill="#b49bef"
          stroke="#402d73"
          strokeWidth="5"
          d="M92 164 226 244 360 164V290Q360 305 345 305H107Q92 305 92 290Z"
        />
        <path
          fill="#d3c5ff"
          stroke="#402d73"
          strokeWidth="5"
          d="M97 300 213 226Q226 217 239 226L355 300Q351 305 345 305H107Q101 305 97 300Z"
        />
        <circle cx="226" cy="236" r="25" fill="var(--accent)" stroke="#374e12" strokeWidth="4" />
        <path stroke="#27350c" fill="none" strokeWidth="5" d="m215 236 8 8 14-16" />
      </g>
    </svg>
  );
}

function peringatan(pesan: unknown) {
  switch (pesan) {
    case 'email':
      return 'Periksa kembali alamat emailmu.';
    case 'kode':
      return 'Email dan kode tidak cocok, atau kode sudah tidak berlaku.';
    case 'pilihan':
      return 'Pilih Sendiri atau Berdua.';
    case 'izin':
      return 'Centang persetujuan jika kamu ingin menerima kabar beta.';
    case 'sibuk':
      return 'Terlalu banyak permintaan. Coba lagi dalam satu menit.';
    case 'gagal':
      return 'Permintaan belum berhasil. Coba lagi sebentar lagi.';
    default:
      return null;
  }
}

type Query = Record<string, string | string[] | undefined>;
export default async function Beta({ searchParams }: { searchParams: Promise<Query> }) {
  const q = await searchParams;
  const config = konfigurasiBeta();
  const sumber = sumberMinat(q.dari);
  const keluar = q.aksi === 'keluar';
  const aksi = keluar ? 'keluar' : 'daftar';
  const kode = q.tahap === 'kode';
  const selesai =
    q.tahap === 'selesai' &&
    (await cookies()).get('sakuvo-hasil')?.value === (keluar ? 'leave' : 'join');
  const aktif = config && (!config.jeda || keluar || kode);
  const awal = `/beta?dari=${sumber}&aksi=${aksi}` as const;
  if (config && (await headers()).get('host') !== new URL(config.origin).host) {
    redirect((config.origin + awal + (kode ? '&tahap=kode' : '')) as Route);
  }
  const asal: Route = sumber === 'berdua' ? '/berdua' : '/';
  const pesan = peringatan(q.pesan);
  let judul = keluar ? 'Berhenti dari daftar tunggu' : 'Ikut beta Sakuvo';
  let ket = keluar
    ? 'Kami akan mengirim kode untuk memastikan hanya kamu yang bisa menghapus alamatmu dari daftar.'
    : 'Dapatkan undangan saat giliranmu tiba. Sakuvo gratis selama beta, untuk sendiri maupun berdua.';
  if (selesai) {
    judul = keluar ? 'Kamu sudah keluar' : 'Kamu masuk daftar tunggu';
    ket = keluar
      ? 'Alamat emailmu sudah dihapus dari daftar tunggu. Akun aplikasi tetap sama.'
      : 'Kami akan mengabarimu lewat email saat tempat tersedia. Konfirmasi ini belum membuat akun.';
  } else if (!aktif) {
    judul = keluar ? 'Layanan belum tersedia' : 'Daftar tunggu belum dibuka';
    ket = keluar
      ? 'Coba lagi nanti dari tautan di email Sakuvo.'
      : 'Kami belum menerima pendaftaran baru di halaman ini. Tidak ada email yang dikumpulkan.';
  } else if (kode) {
    judul = 'Periksa emailmu';
    ket =
      'Masukkan kembali alamat yang sama dan kode sekali pakai dari Sakuvo. Kode berlaku 30 menit.';
  }
  return (
    <div data-theme="dark" className={s.layar}>
      <header>
        <Link href={asal} prefetch={false} aria-label="Sakuvo, kembali ke halaman depan">
          <Logo height={44} />
        </Link>
        <Link href="/privasi" prefetch={false}>
          Kebijakan privasi
        </Link>
      </header>
      <main>
        <Surat />
        <div className={s.isi}>
          <h1>{judul}</h1>
          <p>{ket}</p>
          {aktif && !selesai && (
            <form method="post" action="/api/beta">
              <input type="hidden" name="aksi" value={aksi} />
              <input type="hidden" name="dari" value={sumber} />
              <input type="hidden" name="langkah" value={kode ? 'cek' : 'minta'} />
              {pesan && <div role="alert">{pesan}</div>}
              <label>
                Alamat email
                <input
                  name="email"
                  type="email"
                  required
                  maxLength={254}
                  autoComplete="email"
                  placeholder="kamu@contoh.id"
                />
              </label>
              {!kode && !keluar && (
                <fieldset className={s.pilihan}>
                  <legend>Kamu mau memakai Sakuvo</legend>
                  <label>
                    <input name="pilihan" type="radio" value="sendiri" required />
                    <span>Sendiri</span>
                  </label>
                  <label>
                    <input name="pilihan" type="radio" value="berdua" required />
                    <span>Berdua</span>
                  </label>
                </fieldset>
              )}
              {kode ? (
                <label>
                  Kode dari email
                  <input
                    name="kode"
                    type="text"
                    autoComplete="one-time-code"
                    autoCapitalize="none"
                    spellCheck={false}
                    required
                    maxLength={20}
                    pattern="[a-fA-F0-9]{20}"
                    placeholder="Tempel kode 20 karakter"
                  />
                </label>
              ) : (
                !keluar && (
                  <label className={s.izin}>
                    <input name="setuju" type="checkbox" required value="ya" />
                    <span>
                      Saya setuju menerima kabar dan undangan beta Sakuvo melalui email. Saya bisa
                      berhenti kapan saja.
                    </span>
                  </label>
                )
              )}
              <button type="submit">
                {kode ? (keluar ? 'Konfirmasi berhenti' : 'Konfirmasi pendaftaran') : 'Kirim kode'}
                <ArrowRightIcon weight="bold" />
              </button>
              {kode && (
                <small>
                  Belum menerima kode? Cek spam atau minta kode baru setelah satu menit. Maksimal
                  tiga kali per jam.
                </small>
              )}
            </form>
          )}
          {aktif && !selesai && !kode && !keluar && (
            <section aria-labelledby="judul-dapat" className={s.dapat}>
              <h2 id="judul-dapat">Yang kamu dapat</h2>
              <ul>
                <li>Sakuvo gratis selama beta, tanpa biaya dan tanpa kartu.</li>
                <li>Beta berlangsung 1 bulan.</li>
                <li>Pilih sendiri atau berdua. Akses lewat undangan email.</li>
              </ul>
              <h2 id="judul-langkah">Sesudah kamu daftar</h2>
              <ol aria-labelledby="judul-langkah">
                <li>Konfirmasi kode yang kami kirim ke emailmu.</li>
                <li>Tunggu undangan lewat email saat giliranmu tiba.</li>
                <li>Buka tautan undangan, lalu buat akunmu.</li>
              </ol>
            </section>
          )}
          <nav aria-label="Pilihan daftar tunggu">
            {(!aktif || selesai) && (
              <Link prefetch={false} href={asal}>
                Kembali ke Sakuvo
              </Link>
            )}
            {kode && aktif && (
              <Link prefetch={false} href={awal}>
                Minta kode baru
              </Link>
            )}
            {!kode && aktif && !selesai && (
              <Link prefetch={false} href={`${awal}&tahap=kode`}>
                Sudah punya kode?
              </Link>
            )}
            {config &&
              (keluar ? (
                <Link prefetch={false} href={`/beta?dari=${sumber}`}>
                  Kembali ke daftar tunggu
                </Link>
              ) : (
                <Link prefetch={false} href="/beta?aksi=keluar">
                  Berhenti
                </Link>
              ))}
          </nav>
        </div>
      </main>
    </div>
  );
}
