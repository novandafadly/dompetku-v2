import { ArrowRightIcon } from '@/components/ui/icons/arrow-right';
import { konfigurasiBeta, type Sumber } from '@/server/beta/config';
import s from './ajakan.module.css';

type Asal = Exclude<Sumber, 'langsung'>;

/**
 * Alamat formulir daftar tunggu untuk halaman publik, atau null bila daftar tunggu belum dibuka
 * (env kosong, prototipe) atau dijeda. Semua ajakan memakai `konfigurasiBeta()` yang sama, jadi
 * kalau null semuanya hilang bersamaan dan "Coba simulasi" kembali menjadi tombol utama.
 */
export function alamatBeta(sumber: Asal): string | null {
  const config = konfigurasiBeta();
  if (!config || config.jeda) return null;
  return `${config.origin}/beta?dari=${sumber}`;
}

function Tombol({ href }: { href: string }) {
  return (
    <a className={s.tombol} href={href}>
      Ikut beta gratis <ArrowRightIcon size={22} weight="bold" />
    </a>
  );
}

/** Ajakan singkat sesudah simulasi: orang sudah melihat manfaatnya. */
export function AjakanSimulasi({ href, teks }: { href: string; teks: string }) {
  return (
    <aside aria-label="Undangan beta" data-theme="dark" className={s.sesudah}>
      <p>{teks}</p>
      <Tombol href={href} />
    </aside>
  );
}

/** Bagian penutup sebelum footer. Janji dibatasi pada yang benar: gratis selama beta, lewat undangan. */
export function PenutupBeta({ href, judul }: { href: string; judul: string }) {
  return (
    <section aria-labelledby="judul-penutup" data-theme="dark" className={s.penutup}>
      <h2 id="judul-penutup">{judul}</h2>
      <p>
        Gratis selama beta. Akses lewat undangan: daftar dengan emailmu, kami kabari saat giliranmu
        tiba.
      </p>
      <Tombol href={href} />
    </section>
  );
}

/**
 * Tombol daftar yang menempel di bawah layar HP. Hanya CSS: elemen terakhir di halaman dengan
 * `position: sticky`, jadi di ujung halaman ia berada di bawah footer (tidak menutupinya). Tersembunyi
 * selama tombol hero masih terlihat (skroll-timeline); peramban tanpa dukungan menampilkannya terus.
 */
export function TombolMenempel({ href }: { href: string }) {
  return (
    <div data-theme="dark" data-menempel className={s.menempel}>
      <Tombol href={href} />
    </div>
  );
}
